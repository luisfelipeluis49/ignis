-- M9. A deployment serves its own region's companies only (D-099): the requests that have only an
-- email address find nobody of another region, so that they answer as for an unknown address and
-- keep no token. And report and audit retention are the company's (D-096).

-- The body of 0027, for the deployment's region only.
DROP FUNCTION ignis_issue_sign_in(text, bytea);
CREATE FUNCTION ignis_issue_sign_in(address text, hash bytea, deployment text)
  RETURNS TABLE (company_id uuid, user_id uuid, display_name text, native_language text,
                 data_only boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE person public.users%ROWTYPE; closed boolean;
BEGIN
  SELECT u.* INTO person FROM public.users u
    JOIN public.companies c ON c.id = u.company_id AND c.region = deployment
   WHERE u.email = lower(address);
  IF NOT FOUND THEN RETURN; END IF;
  closed := person.status = 'deactivated';
  IF NOT closed AND (person.status <> 'active' OR public.ignis_sso_enforced(person.email))
  THEN RETURN; END IF;
  INSERT INTO public.sign_in_tokens (company_id, user_id, token_hash, expires_at, data_only)
    VALUES (person.company_id, person.id, hash, now() + interval '15 minutes', closed);
  RETURN QUERY
    SELECT person.company_id, person.id, person.display_name, person.native_language, closed;
END $$;

-- Whether the company of the address's domain is the deployment's.
CREATE FUNCTION ignis_domain_in_region(address text, deployment text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.company_domains d
      JOIN public.companies c ON c.id = d.company_id AND c.region = deployment
     WHERE d.domain = substring(lower(btrim(address)) FROM '^[^@]+@([^@]+)$'))
$$;

-- A company's months. Read as whoever asks: the application sees its own company only.
CREATE FUNCTION ignis_report_months(company uuid) RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (c.settings->>'report_retention_months')::int
                     FROM public.companies c WHERE c.id = company), 12)
$$;

CREATE FUNCTION ignis_audit_months(company uuid) RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (c.settings->>'audit_retention_months')::int
                     FROM public.companies c WHERE c.id = company), 24)
$$;

-- With 0 months no report is kept, whatever its date.
CREATE FUNCTION ignis_report_expired(company uuid, created timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m = 0 OR created <= now() - make_interval(months => m)
    FROM (SELECT public.ignis_report_months(company) AS m) months
$$;

ALTER TABLE companies ADD CONSTRAINT companies_retention CHECK (
  coalesce((settings->>'report_retention_months')::int, 12) BETWEEN 0 AND 12
  AND coalesce((settings->>'audit_retention_months')::int, 24) BETWEEN 12 AND 84);

-- The owner purges under forced row-level security: its policies say what has expired.
DROP POLICY expired_read ON conversation_reports;
DROP POLICY expired_delete ON conversation_reports;
CREATE POLICY expired_read ON conversation_reports FOR SELECT TO ignis_owner
  USING (ignis_report_expired(company_id, created_at));
CREATE POLICY expired_delete ON conversation_reports FOR DELETE TO ignis_owner
  USING (ignis_report_expired(company_id, created_at));
DROP POLICY expired_read ON audit_events;
DROP POLICY expired_delete ON audit_events;
CREATE POLICY expired_read ON audit_events FOR SELECT TO ignis_owner
  USING (at <= now() - make_interval(months => ignis_audit_months(company_id)));
CREATE POLICY expired_delete ON audit_events FOR DELETE TO ignis_owner
  USING (at <= now() - make_interval(months => ignis_audit_months(company_id)));

-- The body of 0017, with each company's report months.
CREATE OR REPLACE FUNCTION ignis_purge_expired(
  OUT utterances bigint, OUT reports bigint, OUT interventions bigint)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.utterances u WHERE u.expires_at <= now();
  GET DIAGNOSTICS utterances = ROW_COUNT;
  DELETE FROM public.interventions i WHERE i.expires_at <= now();
  GET DIAGNOSTICS interventions = ROW_COUNT;
  DELETE FROM public.conversation_reports r
   WHERE public.ignis_report_expired(r.company_id, r.created_at);
  GET DIAGNOSTICS reports = ROW_COUNT;
  DELETE FROM public.practice_scenes s WHERE s.expires_at <= now();
  DELETE FROM public.sign_in_tokens t WHERE t.expires_at <= now();
  DELETE FROM public.voiceprints v WHERE v.delete_after <= now();
  DELETE FROM public.recognised_lines r WHERE r.forgotten_at <= now() - interval '2 days';
  DELETE FROM public.shared_lines l WHERE l.expires_at <= now();
END $$;

-- The body of 0015, with each company's audit months.
CREATE OR REPLACE FUNCTION ignis_purge_audit() RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gone bigint;
BEGIN
  DELETE FROM public.audit_events a
   WHERE a.at <= now() - make_interval(months => public.ignis_audit_months(a.company_id));
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_issue_sign_in(text, bytea, text)',
    'ignis_domain_in_region(text, text)', 'ignis_report_months(uuid)',
    'ignis_audit_months(uuid)', 'ignis_report_expired(uuid, timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
