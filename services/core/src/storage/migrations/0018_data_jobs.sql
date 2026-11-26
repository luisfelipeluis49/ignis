-- Export and deletion of a person's data (AGENTS.md F16, D-018, D-065, D-073, D-078). M8.
-- A job is read by whoever asked for it and by nobody else: an admin who asks for a member's data
-- to be deleted sees that job, never an export and never the data.

CREATE TABLE data_jobs (
  company_id uuid NOT NULL,
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL, -- whose data
  requested_by uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('export', 'delete')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claimed_at timestamptz,
  finished_at timestamptz,
  download_expires_at timestamptz,
  swept boolean NOT NULL DEFAULT false, -- an export's file is gone
  CHECK (kind = 'delete' OR requested_by = user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);
CREATE INDEX data_jobs_person ON data_jobs (company_id, user_id);

-- Sessions whose data a person deleted: ids only, kept two days, so that nothing still queued,
-- buffered or being written brings it back.
CREATE TABLE erased_sessions (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  erased_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id, session_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

ALTER TABLE data_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE erased_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE erased_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON data_jobs TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON erased_sessions TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY own_read ON data_jobs FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid
  AND requested_by = current_setting('app.user_id')::uuid
  AND created_at > now() - interval '7 days');
GRANT SELECT ON data_jobs TO ignis_app;

-- One person's own data of both kinds; an admin, only the deletion of somebody of their company.
-- A job still waiting is handed back rather than doubled. Null: no such person.
CREATE FUNCTION ignis_request_data_job(job uuid, subject uuid, wanted text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  waiting uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = company AND u.id = person AND u.status = 'active'
                    AND u.role <> 'guest')
     OR (subject <> person AND (wanted <> 'delete' OR NOT public.ignis_is_admin()))
  THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Held, so that two requests do not both find nothing waiting.
  PERFORM 1 FROM public.users u WHERE u.company_id = company AND u.id = subject FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT j.id INTO waiting FROM public.data_jobs j
   WHERE j.company_id = company AND j.user_id = subject AND j.requested_by = person
     AND j.kind = wanted AND j.status = 'queued';
  IF FOUND THEN RETURN waiting; END IF;
  INSERT INTO public.data_jobs (company_id, id, user_id, requested_by, kind)
    VALUES (company, job, subject, person, wanted);
  RETURN job;
END $$;

-- For the workers, across companies: ids only. One job of a person at a time, so that no export
-- runs beside a deletion. A job left running for ten minutes was left behind; five tries and it
-- has failed.
CREATE FUNCTION ignis_claim_data_job()
  RETURNS TABLE (company_id uuid, job_id uuid, user_id uuid, kind text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE next_job public.data_jobs;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ignis.data_jobs', 0));
  UPDATE public.data_jobs j SET status = 'failed', finished_at = now()
   WHERE j.status = 'running' AND j.claimed_at <= now() - interval '10 minutes'
     AND j.attempts >= 5;
  SELECT j.* INTO next_job FROM public.data_jobs j
   WHERE ((j.status = 'queued'
             AND (j.claimed_at IS NULL OR j.claimed_at <= now() - interval '1 minute'))
          OR (j.status = 'running' AND j.claimed_at <= now() - interval '10 minutes'))
     AND NOT EXISTS (SELECT 1 FROM public.data_jobs o
                      WHERE o.company_id = j.company_id AND o.user_id = j.user_id AND o.id <> j.id
                        AND o.status = 'running'
                        AND o.claimed_at > now() - interval '10 minutes')
   ORDER BY j.created_at LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.data_jobs j
     SET status = 'running', claimed_at = now(), attempts = j.attempts + 1
   WHERE j.id = next_job.id;
  RETURN QUERY SELECT next_job.company_id, next_job.id, next_job.user_id, next_job.kind;
END $$;

-- 'done' or 'failed', or 'queued' to be tried again unless it has been tried five times. In the
-- scope of the person whose data it is. A finished export may be fetched for 24 hours (D-078).
CREATE FUNCTION ignis_finish_data_job(job uuid, outcome text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.data_jobs j
     SET status = CASE WHEN outcome = 'queued' AND j.attempts >= 5 THEN 'failed' ELSE outcome END,
         finished_at = CASE WHEN outcome <> 'queued' OR j.attempts >= 5 THEN now() END,
         download_expires_at =
           CASE WHEN outcome = 'done' AND j.kind = 'export' THEN now() + interval '24 hours' END
   WHERE j.company_id = current_setting('app.company_id')::uuid
     AND j.user_id = current_setting('app.user_id')::uuid AND j.id = job AND j.status = 'running'
$$;

-- Whether the scope's person deleted this session's data. Waits for a deletion under way, and one
-- that starts waits for this transaction.
CREATE FUNCTION ignis_erased_for(company uuid, person uuid, session uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(
    hashtextextended('ignis.erase:' || company || ':' || person, 0));
  RETURN EXISTS (SELECT 1 FROM public.erased_sessions e
                  WHERE e.company_id = company AND e.user_id = person AND e.session_id = session);
END $$;

CREATE FUNCTION ignis_erased(session uuid) RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.ignis_erased_for(current_setting('app.company_id')::uuid,
    current_setting('app.user_id')::uuid, session)
$$;

CREATE FUNCTION skip_erased() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE person uuid;
BEGIN
  IF TG_TABLE_NAME = 'interventions' THEN person := NEW.target_user_id;
  ELSE person := NEW.user_id; END IF;
  IF person IS NOT NULL AND public.ignis_erased_for(NEW.company_id, person, NEW.session_id)
  THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['utterances', 'interventions', 'word_moments',
    'conversation_reports', 'practice_scenes', 'shared_lines'] LOOP
    EXECUTE format(
      'CREATE TRIGGER skip_erased BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION skip_erased()',
      name);
  END LOOP;
END $$;

-- Deletes the personal data of the scope's person, for a delete job of theirs that is running.
-- The account stays, and so do anonymous counts, the audit log and calendar connections (the
-- backend revokes those, which only it can). `queued` are sessions with something still on its
-- way. Returns the sessions whose caches go, and the export jobs whose files go. Safe to repeat.
CREATE FUNCTION ignis_erase_person(job uuid, queued uuid[]) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  segments uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.data_jobs j
                  WHERE j.company_id = company AND j.user_id = person AND j.id = job
                    AND j.kind = 'delete' AND j.status = 'running')
  THEN
    RAISE EXCEPTION 'no such job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('ignis.erase:' || company || ':' || person, 0));
  -- What recognising the voice produced first (D-065): it reaches colleagues' cards too.
  PERFORM public.ignis_forget_recognised(company, person);
  PERFORM set_config('ignis.forget', company::text, true);

  INSERT INTO public.erased_sessions (company_id, user_id, session_id)
    SELECT company, person, s.id FROM (
      SELECT t.id FROM public.sessions t WHERE t.company_id = company AND t.user_id = person
      UNION SELECT t.session_id FROM public.utterances t
             WHERE t.company_id = company AND t.user_id = person
      UNION SELECT t.session_id FROM public.interventions t
             WHERE t.company_id = company AND t.target_user_id = person
      UNION SELECT t.session_id FROM public.word_moments t
             WHERE t.company_id = company AND t.user_id = person
      UNION SELECT t.session_id FROM public.conversation_reports t
             WHERE t.company_id = company AND t.user_id = person
      UNION SELECT t.session_id FROM public.practice_scenes t
             WHERE t.company_id = company AND t.user_id = person
      UNION SELECT t.session_id FROM public.recognised_lines t
             WHERE t.company_id = company AND t.user_id = person
      UNION SELECT t.session_id FROM public.shared_lines t
             WHERE t.company_id = company AND t.user_id = person
      UNION SELECT unnest(queued)) s
    ON CONFLICT (company_id, user_id, session_id) DO UPDATE SET erased_at = now();

  -- A colleague's card about a sentence of this person's came of it (as D-065).
  SELECT coalesce(array_agg(s.id), '{}') INTO segments FROM (
    SELECT t.id FROM public.utterances t WHERE t.company_id = company AND t.user_id = person
    UNION SELECT t.segment_id FROM public.shared_lines t
           WHERE t.company_id = company AND t.user_id = person) s;

  DELETE FROM public.feedback t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.interventions t
   WHERE t.company_id = company
     AND (t.target_user_id = person OR t.segment_id = ANY (segments));
  DELETE FROM public.utterances t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.shared_lines t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.word_moments t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.learning_events t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.conversation_reports t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.practice_scenes t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.listener_help_usage t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.sessions t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.devices t WHERE t.company_id = company AND t.owner_user_id = person;
  DELETE FROM public.sign_in_tokens t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.voiceprints t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.consents t WHERE t.company_id = company AND t.user_id = person;
  DELETE FROM public.transcript_consents t WHERE t.company_id = company AND t.user_id = person;
  PERFORM set_config('ignis.forget', '', true);

  RETURN jsonb_build_object(
    'sessions', (SELECT coalesce(jsonb_agg(e.session_id), '[]') FROM public.erased_sessions e
                  WHERE e.company_id = company AND e.user_id = person),
    'exports', (SELECT coalesce(jsonb_agg(j.id), '[]') FROM public.data_jobs j
                 WHERE j.company_id = company AND j.user_id = person AND j.kind = 'export'));
END $$;

-- An export job whose file has been deleted with the person's data goes with it.
CREATE FUNCTION ignis_drop_exports(jobs uuid[]) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.data_jobs j
   WHERE j.company_id = current_setting('app.company_id')::uuid
     AND j.user_id = current_setting('app.user_id')::uuid AND j.kind = 'export' AND j.id = ANY (jobs)
$$;

-- For the workers, across companies: export files nobody may fetch any more. Ids only.
CREATE FUNCTION ignis_stale_exports() RETURNS TABLE (company_id uuid, job_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT j.company_id, j.id FROM public.data_jobs j
   WHERE j.kind = 'export' AND NOT j.swept
     AND (j.status = 'failed' OR j.download_expires_at <= now())
   LIMIT 100
$$;

CREATE FUNCTION ignis_export_swept(job uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.data_jobs j SET swept = true
   WHERE j.id = job AND j.kind = 'export'
     AND (j.status = 'failed' OR j.download_expires_at <= now())
$$;

-- Jobs are kept 7 days (D-078); the exports bucket drops any file left by then.
CREATE FUNCTION ignis_purge_data_jobs() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.data_jobs j WHERE j.created_at <= now() - interval '7 days';
  DELETE FROM public.erased_sessions e WHERE e.erased_at <= now() - interval '2 days';
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_request_data_job(uuid, uuid, text)',
    'ignis_claim_data_job()', 'ignis_finish_data_job(uuid, text)',
    'ignis_erased_for(uuid, uuid, uuid)', 'ignis_erased(uuid)', 'ignis_erase_person(uuid, uuid[])',
    'ignis_drop_exports(uuid[])', 'ignis_stale_exports()', 'ignis_export_swept(uuid)',
    'ignis_purge_data_jobs()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
  END LOOP;
  FOREACH name IN ARRAY ARRAY['ignis_request_data_job(uuid, uuid, text)',
    'ignis_claim_data_job()', 'ignis_finish_data_job(uuid, text)', 'ignis_erased(uuid)',
    'ignis_erase_person(uuid, uuid[])', 'ignis_drop_exports(uuid[])', 'ignis_stale_exports()',
    'ignis_export_swept(uuid)', 'ignis_purge_data_jobs()'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
