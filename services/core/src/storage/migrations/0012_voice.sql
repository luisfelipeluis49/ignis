-- Voice recognition (AGENTS.md 8.1, 8.4, 11.3, D-014, D-055). Only an embedding is kept, sealed by
-- the backend under a key of its own (so `embedding` is bytes, not vector(192) as in 11.3). Never
-- audio. The application has no grant on `voiceprints`: only the functions below reach it.

-- A sentence attributed by voice, not by a microphone or a seat: what a withdrawal can later find
-- (D-018).
ALTER TABLE utterances ADD COLUMN recognised boolean NOT NULL DEFAULT false;

CREATE TABLE consents (
  company_id uuid NOT NULL,
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind = 'voiceprint'),
  text_version text NOT NULL,
  consented_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id)
);
CREATE INDEX consents_person ON consents (company_id, user_id);

CREATE TABLE voiceprints (
  company_id uuid NOT NULL,
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  embedding bytea NOT NULL,
  model text NOT NULL,
  consent_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  delete_after timestamptz NOT NULL,
  UNIQUE (company_id, user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id)
);

ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE consents FORCE ROW LEVEL SECURITY;
ALTER TABLE voiceprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE voiceprints FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON consents TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON voiceprints TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY own_read ON consents FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND user_id = current_setting('app.user_id')::uuid);
GRANT SELECT ON consents TO ignis_app;

-- The person agrees to a version of the text. An earlier open consent is closed.
CREATE FUNCTION ignis_voice_consent(consent uuid, version text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.consents SET withdrawn_at = now()
   WHERE company_id = current_setting('app.company_id')::uuid
     AND user_id = current_setting('app.user_id')::uuid AND withdrawn_at IS NULL;
  INSERT INTO public.consents (company_id, id, user_id, kind, text_version)
    SELECT u.company_id, consent, u.id, 'voiceprint', version FROM public.users u
     WHERE u.company_id = current_setting('app.company_id')::uuid
       AND u.id = current_setting('app.user_id')::uuid AND u.status = 'active';
$$;

-- False without an open consent to that version: withdrawn while the person was speaking.
CREATE FUNCTION ignis_voice_enrol(print uuid, sealed bytea, made_by text, version text)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  agreed timestamptz;
BEGIN
  SELECT c.consented_at INTO agreed FROM public.consents c
   WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL
     AND c.text_version = version
     FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  DELETE FROM public.voiceprints v WHERE v.company_id = company AND v.user_id = person;
  INSERT INTO public.voiceprints (company_id, id, user_id, embedding, model, consent_at,
      delete_after)
    VALUES (company, print, person, sealed, made_by, agreed, now() + interval '3 years');
  RETURN true;
END $$;

-- The person's own: nothing but dates.
CREATE FUNCTION ignis_voice_status()
  RETURNS TABLE (consent_at timestamptz, delete_after timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.consent_at, v.delete_after FROM public.voiceprints v
   WHERE v.company_id = current_setting('app.company_id')::uuid
     AND v.user_id = current_setting('app.user_id')::uuid AND v.delete_after > now()
$$;

-- On request, or consent withdrawn: the two are one here.
CREATE FUNCTION ignis_voice_delete() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.voiceprints
   WHERE company_id = current_setting('app.company_id')::uuid
     AND user_id = current_setting('app.user_id')::uuid;
  UPDATE public.consents SET withdrawn_at = now()
   WHERE company_id = current_setting('app.company_id')::uuid
     AND user_id = current_setting('app.user_id')::uuid AND withdrawn_at IS NULL;
$$;

-- Who may be recognised among these people and addresses (the joined and the invited): active,
-- consenting, not expired. Sealed: only the backend's key opens them.
CREATE FUNCTION ignis_voice_candidates(ids uuid[], addresses text[])
  RETURNS TABLE (user_id uuid, embedding bytea, model text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.user_id, v.embedding, v.model
    FROM public.voiceprints v
    JOIN public.users u ON u.company_id = v.company_id AND u.id = v.user_id
   WHERE v.company_id = current_setting('app.company_id')::uuid
     AND (u.id = ANY (ids) OR u.email = ANY (addresses))
     AND u.status = 'active' AND v.delete_after > now()
     AND EXISTS (SELECT 1 FROM public.consents c
                  WHERE c.company_id = v.company_id AND c.user_id = v.user_id
                    AND c.withdrawn_at IS NULL)
$$;

-- Three years without use (8.1) are counted from the last recognition.
CREATE FUNCTION ignis_voice_used(person uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.voiceprints SET last_used_at = now(), delete_after = now() + interval '3 years'
   WHERE company_id = current_setting('app.company_id')::uuid AND user_id = person
     AND delete_after > now()
$$;

-- Whoever leaves the company (deactivation, by anybody) loses the voiceprint at once.
CREATE FUNCTION users_forget_voice() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.voiceprints v WHERE v.company_id = NEW.company_id AND v.user_id = NEW.id;
  UPDATE public.consents c SET withdrawn_at = now()
   WHERE c.company_id = NEW.company_id AND c.user_id = NEW.id AND c.withdrawn_at IS NULL;
  RETURN NULL;
END $$;
CREATE TRIGGER users_forget_voice AFTER UPDATE OF status ON users
  FOR EACH ROW WHEN (NEW.status = 'deactivated') EXECUTE FUNCTION users_forget_voice();

-- The body of 0004, and expired voiceprints.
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
END $$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_voice_consent(uuid, text)',
    'ignis_voice_enrol(uuid, bytea, text, text)', 'ignis_voice_status()', 'ignis_voice_delete()',
    'ignis_voice_candidates(uuid[], text[])', 'ignis_voice_used(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
