-- Taking data back: withdrawing voice consent removes what recognising the voice produced (D-065),
-- and a guest account gives way to the company that owns its address (D-066).

-- Which sentences were attributed to a person by their voice. Ids and times only, never text: it is
-- how a withdrawal finds what came of them, also after the sentence itself has expired. A forgotten
-- row stays two days, so that nothing still queued brings the sentence back.
CREATE TABLE recognised_lines (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  segment_id uuid NOT NULL,
  session_id uuid NOT NULL,
  ended_at timestamptz NOT NULL,
  forgotten_at timestamptz,
  PRIMARY KEY (company_id, segment_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id)
);
CREATE INDEX recognised_lines_person ON recognised_lines (company_id, user_id);
ALTER TABLE recognised_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE recognised_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON recognised_lines TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY own_read ON recognised_lines FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND user_id = current_setting('app.user_id')::uuid);
GRANT SELECT ON recognised_lines TO ignis_app;

-- The owner sees personal rows only when expired. The functions below open one company to it, for
-- their own transaction, by naming it here. These policies are the owner's only.
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['utterances', 'interventions', 'word_moments', 'learning_events',
    'conversation_reports', 'feedback', 'practice_scenes', 'sessions', 'devices',
    'listener_help_usage'] LOOP
    EXECUTE format(
      'CREATE POLICY forgetting ON %I TO ignis_owner
         USING (company_id = nullif(current_setting(''ignis.forget'', true), '''')::uuid)
         WITH CHECK (company_id = nullif(current_setting(''ignis.forget'', true), '''')::uuid)',
      name);
  END LOOP;
END $$;

-- False without an open consent: withdrawn since the voice was heard, and then the sentence is
-- nobody's. The consent row is held, so a withdrawal waits and then finds this line.
CREATE FUNCTION ignis_voice_mark(person uuid, segment uuid, session uuid, spoken timestamptz)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE company uuid := current_setting('app.company_id')::uuid;
BEGIN
  PERFORM 1 FROM public.consents c
    WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.recognised_lines (company_id, user_id, segment_id, session_id, ended_at)
    VALUES (company, person, segment, session, spoken) ON CONFLICT DO NOTHING;
  RETURN true;
END $$;

-- Whatever was still on its way when its sentence was forgotten is not written.
CREATE FUNCTION skip_forgotten() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE segment uuid;
BEGIN
  IF TG_TABLE_NAME = 'utterances' THEN segment := NEW.id; ELSE segment := NEW.segment_id; END IF;
  IF EXISTS (SELECT 1 FROM public.recognised_lines r WHERE r.company_id = NEW.company_id
               AND r.segment_id = segment AND r.forgotten_at IS NOT NULL)
  THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER skip_forgotten BEFORE INSERT ON utterances
  FOR EACH ROW EXECUTE FUNCTION skip_forgotten();
CREATE TRIGGER skip_forgotten BEFORE INSERT ON interventions
  FOR EACH ROW EXECUTE FUNCTION skip_forgotten();
CREATE TRIGGER skip_forgotten BEFORE INSERT ON word_moments
  FOR EACH ROW EXECUTE FUNCTION skip_forgotten();

-- Everything that came of the sentences recognised as this person's (D-065): the sentences, the
-- cards about them, the reports of the sessions they were in, the word moments, the learning they
-- moved and the practice scenes built on a word card that goes.
CREATE FUNCTION ignis_forget_recognised(company uuid, person uuid) RETURNS void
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
  PERFORM set_config('ignis.forget', '', true);
END $$;

-- The body of 0012, and what recognising the voice produced.
CREATE OR REPLACE FUNCTION ignis_voice_delete() RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
BEGIN
  DELETE FROM public.voiceprints v WHERE v.company_id = company AND v.user_id = person;
  UPDATE public.consents c SET withdrawn_at = now()
   WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL;
  PERFORM public.ignis_forget_recognised(company, person);
END $$;

-- The body of 0012, and what recognising the voice produced: leaving the company withdraws the
-- consent too (D-065).
CREATE OR REPLACE FUNCTION users_forget_voice() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.voiceprints v WHERE v.company_id = NEW.company_id AND v.user_id = NEW.id;
  UPDATE public.consents c SET withdrawn_at = now()
   WHERE c.company_id = NEW.company_id AND c.user_id = NEW.id AND c.withdrawn_at IS NULL;
  PERFORM public.ignis_forget_recognised(NEW.company_id, NEW.id);
  RETURN NULL;
END $$;

-- The body of 0012, and the forgotten lines' tombstones.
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
END $$;

-- A guest on an address of one of this company's domains, held by another company, is closed and
-- everything of theirs deleted (D-066). Says nothing about whether there was one. For the owner;
-- the application reaches it through the function below.
CREATE FUNCTION ignis_release_guest(company uuid, address text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE guest record; wanted text := lower(btrim(address));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company
                   AND substring(wanted FROM '^[^@]+@([^@]+)$') = ANY (c.email_domains))
  THEN RETURN; END IF;
  FOR guest IN
    SELECT u.company_id, u.id FROM public.users u
     WHERE lower(u.email) = wanted AND u.role = 'guest' AND u.company_id <> company
     FOR UPDATE
  LOOP
    PERFORM public.ignis_forget_recognised(guest.company_id, guest.id);
    PERFORM set_config('ignis.forget', guest.company_id::text, true);
    DELETE FROM public.feedback t WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.interventions t
     WHERE t.company_id = guest.company_id AND t.target_user_id = guest.id;
    DELETE FROM public.utterances t WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.word_moments t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.learning_events t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.conversation_reports t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.practice_scenes t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.listener_help_usage t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.sessions t WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.devices t
     WHERE t.company_id = guest.company_id AND t.owner_user_id = guest.id;
    DELETE FROM public.integration_connections t
     WHERE t.company_id = guest.company_id AND t.owner_user_id = guest.id;
    DELETE FROM public.recognised_lines t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.voiceprints t
     WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.consents t WHERE t.company_id = guest.company_id AND t.user_id = guest.id;
    DELETE FROM public.users u WHERE u.company_id = guest.company_id AND u.id = guest.id;
    PERFORM set_config('ignis.forget', '', true);
  END LOOP;
END $$;

-- For an active admin adding that address to their own company; anyone else is refused.
CREATE FUNCTION ignis_release_guest_here(address text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ignis_is_admin() THEN
    RAISE EXCEPTION 'admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ignis_release_guest(current_setting('app.company_id')::uuid, address);
END $$;

REVOKE ALL ON FUNCTION ignis_voice_mark(uuid, uuid, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_forget_recognised(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_release_guest(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_release_guest_here(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_voice_mark(uuid, uuid, uuid, timestamptz) TO ignis_app;
GRANT EXECUTE ON FUNCTION ignis_release_guest_here(text) TO ignis_app;
