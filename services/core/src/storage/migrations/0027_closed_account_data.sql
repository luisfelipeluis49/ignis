-- D-089: a deactivated member may sign in by email link, only to export and delete their own data.
-- A link made for that says so: its session opens nothing else, also if the account is active again.

ALTER TABLE sign_in_tokens ADD data_only boolean NOT NULL DEFAULT false;

-- The body of 0022, and a data link for a deactivated person, whether or not SSO is required: they
-- are no longer in the company's directory. Still no row for an unknown address, so the backend's
-- answer says nothing about it.
DROP FUNCTION ignis_issue_sign_in(text, bytea);
CREATE FUNCTION ignis_issue_sign_in(address text, hash bytea)
  RETURNS TABLE (company_id uuid, user_id uuid, display_name text, native_language text,
                 data_only boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE person public.users%ROWTYPE; closed boolean;
BEGIN
  SELECT * INTO person FROM public.users u WHERE u.email = lower(address);
  IF NOT FOUND THEN RETURN; END IF;
  closed := person.status = 'deactivated';
  IF NOT closed AND (person.status <> 'active' OR public.ignis_sso_enforced(person.email))
  THEN RETURN; END IF;
  INSERT INTO public.sign_in_tokens (company_id, user_id, token_hash, expires_at, data_only)
    VALUES (person.company_id, person.id, hash, now() + interval '15 minutes', closed);
  RETURN QUERY
    SELECT person.company_id, person.id, person.display_name, person.native_language, closed;
END $$;

-- Single use. An ordinary link works for an active person only; a data link for a deactivated one
-- only.
DROP FUNCTION ignis_exchange_sign_in(bytea);
CREATE FUNCTION ignis_exchange_sign_in(hash bytea)
  RETURNS TABLE (company_id uuid, user_id uuid, role text, data_only boolean)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.sign_in_tokens t SET used_at = now()
    FROM public.users u
   WHERE t.token_hash = hash AND t.used_at IS NULL AND t.expires_at > now()
     AND u.company_id = t.company_id AND u.id = t.user_id
     AND CASE WHEN t.data_only THEN u.status = 'deactivated'
              ELSE u.status = 'active' AND NOT public.ignis_sso_enforced(u.email) END
  RETURNING u.company_id, u.id, u.role, t.data_only
$$;

-- The body of 0019, also for a deactivated person's own data. Somebody else's still needs an admin,
-- who is active by definition.
CREATE OR REPLACE FUNCTION ignis_request_data_job(job uuid, subject uuid, wanted text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  waiting uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.company_id = company AND u.id = person)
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

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_issue_sign_in(text, bytea)',
    'ignis_exchange_sign_in(bytea)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
