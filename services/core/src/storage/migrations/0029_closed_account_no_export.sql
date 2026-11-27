-- D-092: a deactivated person's data link deletes only. They ask for no export, see no export job
-- (so get no download link), and an export asked for before is neither finished nor kept.

CREATE FUNCTION ignis_is_active() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = current_setting('app.company_id')::uuid
                    AND u.id = current_setting('app.user_id')::uuid AND u.status = 'active')
$$;
REVOKE ALL ON FUNCTION ignis_is_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_is_active() TO ignis_app;

-- 0018's, and for a deactivated person the deletion of their own data is all there is to read.
DROP POLICY own_read ON data_jobs;
CREATE POLICY own_read ON data_jobs FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid
  AND requested_by = current_setting('app.user_id')::uuid
  AND created_at > now() - interval '7 days'
  AND (ignis_is_active() OR (kind = 'delete' AND user_id = requested_by)));

-- The body of 0027. A deactivated person may only have their own data deleted. The row is locked
-- before their status is read, so that no export is queued beside a deactivation.
CREATE OR REPLACE FUNCTION ignis_request_data_job(job uuid, subject uuid, wanted text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  known boolean;
  waiting uuid;
BEGIN
  -- Held, so that two requests do not both find nothing waiting.
  PERFORM 1 FROM public.users u WHERE u.company_id = company AND u.id = subject FOR NO KEY UPDATE;
  known := FOUND;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.company_id = company AND u.id = person)
     OR (subject <> person AND (wanted <> 'delete' OR NOT public.ignis_is_admin()))
     OR (wanted <> 'delete' AND NOT public.ignis_is_active())
  THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT known THEN RETURN NULL; END IF;
  SELECT j.id INTO waiting FROM public.data_jobs j
   WHERE j.company_id = company AND j.user_id = subject AND j.requested_by = person
     AND j.kind = wanted AND j.status = 'queued';
  IF FOUND THEN RETURN waiting; END IF;
  INSERT INTO public.data_jobs (company_id, id, user_id, requested_by, kind)
    VALUES (company, job, subject, person, wanted);
  RETURN job;
END $$;

-- The body of 0018. An export of a person since deactivated has failed, however it went, and the
-- sweep of stale exports deletes any file it wrote.
CREATE OR REPLACE FUNCTION ignis_finish_data_job(job uuid, outcome text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.data_jobs j
     SET status = CASE WHEN j.kind = 'export' AND NOT public.ignis_is_active() THEN 'failed'
                       WHEN outcome = 'queued' AND j.attempts >= 5 THEN 'failed'
                       ELSE outcome END,
         finished_at = CASE WHEN outcome <> 'queued' OR j.attempts >= 5
                              OR (j.kind = 'export' AND NOT public.ignis_is_active())
                            THEN now() END,
         download_expires_at =
           CASE WHEN outcome = 'done' AND j.kind = 'export' AND public.ignis_is_active()
                THEN now() + interval '24 hours' END
   WHERE j.company_id = current_setting('app.company_id')::uuid
     AND j.user_id = current_setting('app.user_id')::uuid AND j.id = job AND j.status = 'running'
$$;

-- Deactivation: an export still waiting is never run, and a finished one's file goes at the next
-- sweep, which also ends any link already given out. One that is running stays so, which keeps a
-- deletion from running beside it; it ends as failed (above).
CREATE FUNCTION users_end_exports() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.data_jobs j SET status = 'failed', finished_at = now()
   WHERE j.company_id = NEW.company_id AND j.user_id = NEW.id AND j.kind = 'export'
     AND j.status = 'queued';
  UPDATE public.data_jobs j SET download_expires_at = now()
   WHERE j.company_id = NEW.company_id AND j.user_id = NEW.id AND j.kind = 'export'
     AND j.download_expires_at > now();
  RETURN NULL;
END $$;
CREATE TRIGGER users_end_exports AFTER UPDATE OF status ON users
  FOR EACH ROW WHEN (NEW.status = 'deactivated') EXECUTE FUNCTION users_end_exports();

-- People deactivated before this.
UPDATE data_jobs j SET status = 'failed', finished_at = now()
  FROM users u
 WHERE u.company_id = j.company_id AND u.id = j.user_id AND u.status = 'deactivated'
   AND j.kind = 'export' AND j.status = 'queued';
UPDATE data_jobs j SET download_expires_at = now()
  FROM users u
 WHERE u.company_id = j.company_id AND u.id = j.user_id AND u.status = 'deactivated'
   AND j.kind = 'export' AND j.download_expires_at > now();
