-- The shared transcript (AGENTS.md F2, D-017, D-018, D-069 to D-072). M8.
-- A line with words is only ever the sharing person's own microphone. Anybody else is a marker: no
-- person, no session, no words. The application has no grant to write: it asks the functions below.

-- Not the voice consents of 0012: those are matched, closed and withdrawn without a kind.
CREATE TABLE transcript_consents (
  company_id uuid NOT NULL,
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  text_version text NOT NULL,
  consented_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  withdrawn_at timestamptz,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);
CREATE INDEX transcript_consents_person ON transcript_consents (company_id, user_id);

CREATE TABLE shared_lines (
  company_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  segment_id uuid NOT NULL,
  user_id uuid,
  session_id uuid,
  text text NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'pt-BR', 'es-419')),
  at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at <= at + interval '30 days'),
  PRIMARY KEY (company_id, segment_id),
  CHECK ((user_id IS NULL) = (text = '') AND (user_id IS NULL) = (session_id IS NULL)),
  FOREIGN KEY (company_id, meeting_id) REFERENCES meetings (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);
CREATE INDEX shared_lines_meeting ON shared_lines (company_id, meeting_id, at);
CREATE INDEX shared_lines_person ON shared_lines (company_id, user_id);
CREATE INDEX shared_lines_expiry ON shared_lines (expires_at);

ALTER TABLE transcript_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE transcript_consents FORCE ROW LEVEL SECURITY;
ALTER TABLE shared_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON transcript_consents TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON shared_lines TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY own_read ON transcript_consents FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND user_id = current_setting('app.user_id')::uuid);
GRANT SELECT ON transcript_consents, shared_lines TO ignis_app;

-- Who may read a meeting's lines (D-070): sharing now, with a session of their own in the meeting
-- that was open while something of it was said. The last part is because a meeting's row is found
-- by its calendar key: a session started later, by anybody holding that key, is not attendance.
CREATE FUNCTION ignis_attended(meeting uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.transcript_consents c
                  WHERE c.company_id = current_setting('app.company_id')::uuid
                    AND c.user_id = current_setting('app.user_id')::uuid
                    AND c.withdrawn_at IS NULL)
     AND EXISTS (
       SELECT 1 FROM public.sessions s
         JOIN public.shared_lines l ON l.company_id = s.company_id AND l.meeting_id = s.meeting_id
        WHERE s.company_id = current_setting('app.company_id')::uuid
          AND s.user_id = current_setting('app.user_id')::uuid
          AND s.meeting_id = meeting AND s.mode = 'meeting'
          AND l.at >= s.started_at - interval '1 minute'
          AND l.at <= coalesce(s.ended_at + interval '1 minute', 'infinity'))
$$;

-- One's own lines, and those of the meetings one attended. Nothing for an admin as such.
CREATE POLICY read_shared ON shared_lines FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid AND expires_at > now()
  AND (user_id = current_setting('app.user_id')::uuid OR ignis_attended(meeting_id)));

-- Agreeing, or withdrawing, which removes the person's lines from every transcript (D-018).
-- Returns when that happened. No guest and nobody deactivated agrees to anything.
CREATE FUNCTION ignis_transcript_consent(consent uuid, granted boolean, version text)
  RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  since timestamptz;
BEGIN
  PERFORM 1 FROM public.users u
    WHERE u.company_id = company AND u.id = person AND u.status = 'active' AND u.role <> 'guest'
    FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF granted THEN
    SELECT c.consented_at INTO since FROM public.transcript_consents c
     WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL
       AND c.text_version = version;
    IF FOUND THEN RETURN since; END IF;
  END IF;
  UPDATE public.transcript_consents c SET withdrawn_at = clock_timestamp()
   WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL;
  IF granted THEN
    INSERT INTO public.transcript_consents (company_id, id, user_id, text_version)
      VALUES (company, consent, person, version)
      RETURNING consented_at INTO since;
    RETURN since;
  END IF;
  DELETE FROM public.shared_lines l WHERE l.company_id = company AND l.user_id = person;
  RETURN clock_timestamp();
END $$;

-- A marker that somebody spoke, if anybody in the meeting shares and nothing is there already for
-- that moment: several people hear the same voice. For the functions below only.
CREATE FUNCTION ignis_mark_spoken(
  company uuid, meeting uuid, segment uuid, spoken_language text, spoken timestamptz, days integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions s
                   JOIN public.transcript_consents c
                     ON c.company_id = s.company_id AND c.user_id = s.user_id
                    AND c.withdrawn_at IS NULL
                  WHERE s.company_id = company AND s.meeting_id = meeting)
     OR EXISTS (SELECT 1 FROM public.shared_lines l
                 WHERE l.company_id = company AND l.meeting_id = meeting
                   AND l.at BETWEEN spoken - interval '2 seconds' AND spoken + interval '2 seconds')
  THEN RETURN false; END IF;
  INSERT INTO public.shared_lines (company_id, meeting_id, segment_id, text, language, at,
      expires_at)
    VALUES (company, meeting, segment, '', spoken_language, spoken,
      spoken + make_interval(days => least(days, 30)))
    ON CONFLICT DO NOTHING;
  RETURN FOUND;
END $$;

-- A sentence of the scope's person's own microphone: their line when they share, a marker without
-- words when they do not. 'none' keeps nothing: a retention of 0 days (D-072), a session that is
-- not theirs in that meeting, or nobody there sharing.
CREATE FUNCTION ignis_share_line(
  meeting uuid, session uuid, segment uuid, spoken_language text, spoken timestamptz, body text,
  days integer, version text) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
BEGIN
  IF days <= 0 OR NOT EXISTS (SELECT 1 FROM public.sessions s
       WHERE s.company_id = company AND s.id = session AND s.meeting_id = meeting
         AND s.user_id = person AND s.mode = 'meeting')
  THEN RETURN 'none'; END IF;
  -- Held, so that a withdrawal waits and then finds this line. Nothing said before consenting.
  PERFORM 1 FROM public.transcript_consents c
    WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL
      AND c.text_version = version AND spoken >= c.consented_at - interval '5 seconds'
    FOR SHARE;
  IF FOUND AND body <> '' THEN
    INSERT INTO public.shared_lines (company_id, meeting_id, segment_id, user_id, session_id,
        text, language, at, expires_at)
      VALUES (company, meeting, segment, person, session, body, spoken_language, spoken,
        spoken + make_interval(days => least(days, 30)))
      ON CONFLICT DO NOTHING;
    RETURN 'line';
  END IF;
  IF public.ignis_mark_spoken(company, meeting, segment, spoken_language, spoken, days)
  THEN RETURN 'marker'; END IF;
  RETURN 'none';
END $$;

-- Somebody in the scope's person's call audio spoke. No words are taken.
CREATE FUNCTION ignis_share_marker(
  meeting uuid, session uuid, segment uuid, spoken_language text, spoken timestamptz, days integer)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE company uuid := current_setting('app.company_id')::uuid;
BEGIN
  IF days <= 0 OR NOT EXISTS (SELECT 1 FROM public.sessions s
       WHERE s.company_id = company AND s.id = session AND s.meeting_id = meeting
         AND s.user_id = current_setting('app.user_id')::uuid AND s.mode = 'meeting')
  THEN RETURN false; END IF;
  RETURN public.ignis_mark_spoken(company, meeting, segment, spoken_language, spoken, days);
END $$;

-- Whatever was still on its way when its sentence was forgotten is not written (0013).
CREATE FUNCTION skip_forgotten_line() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.recognised_lines r WHERE r.company_id = NEW.company_id
               AND r.segment_id = NEW.segment_id AND r.forgotten_at IS NOT NULL)
  THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER skip_forgotten BEFORE INSERT ON shared_lines
  FOR EACH ROW EXECUTE FUNCTION skip_forgotten_line();

-- The body of 0013, and shared lines attributed by recognising the voice (D-065).
CREATE OR REPLACE FUNCTION ignis_forget_recognised(company uuid, person uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  segments uuid[];
  times timestamptz[];
  card public.learning_events;
  history jsonb;
  gone text[] := '{}';
BEGIN
  PERFORM set_config('ignis.forget', company::text, true);
  UPDATE public.recognised_lines r SET forgotten_at = now()
   WHERE r.company_id = company AND r.user_id = person AND r.forgotten_at IS NULL;
  SELECT coalesce(array_agg(r.segment_id), '{}'), coalesce(array_agg(r.ended_at), '{}')
    INTO segments, times FROM public.recognised_lines r
   WHERE r.company_id = company AND r.user_id = person;

  DELETE FROM public.conversation_reports c
   WHERE c.company_id = company AND c.user_id = person AND c.session_id IN
     (SELECT r.session_id FROM public.recognised_lines r
       WHERE r.company_id = company AND r.user_id = person);

  FOR card IN
    SELECT e.* FROM public.learning_events e
     WHERE e.company_id = company AND e.user_id = person
       AND (EXISTS (SELECT 1 FROM public.word_moments m
                     WHERE m.company_id = company AND m.user_id = person
                       AND m.language = e.language AND m.expression_key = e.expression_key
                       AND m.segment_id = ANY (segments))
         OR EXISTS (SELECT 1 FROM jsonb_array_elements(e.state_history) h, unnest(times) t
                     WHERE abs(extract(epoch FROM (h->>'at')::timestamptz - t)) < 0.5))
     FOR UPDATE
  LOOP
    IF NOT EXISTS (SELECT 1 FROM public.word_moments m
                    WHERE m.company_id = company AND m.user_id = person
                      AND m.language = card.language AND m.expression_key = card.expression_key
                      AND NOT m.segment_id = ANY (segments))
    THEN
      gone := gone || card.expression;
      DELETE FROM public.learning_events e WHERE e.company_id = company AND e.id = card.id;
      CONTINUE;
    END IF;
    -- The first entry stays: the card exists because of its other moments.
    SELECT jsonb_agg(h.value ORDER BY h.ordinality) INTO history
      FROM jsonb_array_elements(card.state_history) WITH ORDINALITY h
     WHERE h.ordinality = 1
        OR NOT EXISTS (SELECT 1 FROM unnest(times) t
                        WHERE abs(extract(epoch FROM (h.value->>'at')::timestamptz - t)) < 0.5);
    -- Written again rather than updated: a state otherwise never goes down (7.4).
    DELETE FROM public.learning_events e WHERE e.company_id = company AND e.id = card.id;
    card.state_history := history;
    card.learning_state := history->-1->>'learning_state';
    card.updated_at := now();
    SELECT max(m.at) INTO card.last_moment_at FROM public.word_moments m
     WHERE m.company_id = company AND m.user_id = person AND m.language = card.language
       AND m.expression_key = card.expression_key AND NOT m.segment_id = ANY (segments);
    INSERT INTO public.learning_events SELECT (card).*;
  END LOOP;

  DELETE FROM public.practice_scenes s
   WHERE s.company_id = company AND s.user_id = person AND s.targets ?| gone;
  DELETE FROM public.word_moments m
   WHERE m.company_id = company AND m.user_id = person AND m.segment_id = ANY (segments);
  -- Anybody's: a colleague's card about the sentence came of it too. Feedback goes with it.
  DELETE FROM public.interventions i
   WHERE i.company_id = company AND i.segment_id = ANY (segments);
  DELETE FROM public.utterances u
   WHERE u.company_id = company AND u.user_id = person
     AND (u.recognised OR u.id = ANY (segments));
  DELETE FROM public.shared_lines l
   WHERE l.company_id = company AND l.segment_id = ANY (segments);
  PERFORM set_config('ignis.forget', '', true);
END $$;

-- The body of 0013, and the shared transcript: leaving the company withdraws it too (D-018).
CREATE OR REPLACE FUNCTION users_forget_voice() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.voiceprints v WHERE v.company_id = NEW.company_id AND v.user_id = NEW.id;
  UPDATE public.consents c SET withdrawn_at = now()
   WHERE c.company_id = NEW.company_id AND c.user_id = NEW.id AND c.withdrawn_at IS NULL;
  PERFORM public.ignis_forget_recognised(NEW.company_id, NEW.id);
  UPDATE public.transcript_consents c SET withdrawn_at = clock_timestamp()
   WHERE c.company_id = NEW.company_id AND c.user_id = NEW.id AND c.withdrawn_at IS NULL;
  DELETE FROM public.shared_lines l WHERE l.company_id = NEW.company_id AND l.user_id = NEW.id;
  RETURN NULL;
END $$;

-- The body of 0013, and expired shared lines.
CREATE OR REPLACE FUNCTION ignis_purge_expired(
  OUT utterances bigint, OUT reports bigint, OUT interventions bigint)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.utterances u WHERE u.expires_at <= now();
  GET DIAGNOSTICS utterances = ROW_COUNT;
  DELETE FROM public.interventions i WHERE i.expires_at <= now();
  GET DIAGNOSTICS interventions = ROW_COUNT;
  DELETE FROM public.conversation_reports r WHERE r.created_at <= now() - interval '12 months';
  GET DIAGNOSTICS reports = ROW_COUNT;
  DELETE FROM public.practice_scenes s WHERE s.expires_at <= now();
  DELETE FROM public.sign_in_tokens t WHERE t.expires_at <= now();
  DELETE FROM public.voiceprints v WHERE v.delete_after <= now();
  DELETE FROM public.recognised_lines r WHERE r.forgotten_at <= now() - interval '2 days';
  DELETE FROM public.shared_lines l WHERE l.expires_at <= now();
END $$;

REVOKE ALL ON FUNCTION ignis_mark_spoken(uuid, uuid, uuid, text, timestamptz, integer) FROM PUBLIC;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_attended(uuid)',
    'ignis_transcript_consent(uuid, boolean, text)',
    'ignis_share_line(uuid, uuid, uuid, text, timestamptz, text, integer, text)',
    'ignis_share_marker(uuid, uuid, uuid, text, timestamptz, integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
