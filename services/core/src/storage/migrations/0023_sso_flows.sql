-- D-081: an SSO sign-in is bound to the browser that started it. Hashes only, for ten minutes,
-- and gone at the first use.

CREATE TABLE sso_flows (
  state_hash bytea PRIMARY KEY,
  secret_hash bytea NOT NULL,
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  organization_id text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sso_flows_expiry ON sso_flows (expires_at);

-- No grant for the application: it goes through the two functions below only.
ALTER TABLE sso_flows ENABLE ROW LEVEL SECURITY;
ALTER TABLE sso_flows FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON sso_flows TO ignis_owner USING (true) WITH CHECK (true);

-- Also removes whatever has expired, of any company.
CREATE FUNCTION ignis_sso_flow_begin(organization text, state bytea, secret bytea) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.sso_flows f WHERE f.expires_at <= now();
  INSERT INTO public.sso_flows (state_hash, secret_hash, company_id, organization_id, expires_at)
    SELECT state, secret, s.company_id, s.organization_id, now() + interval '10 minutes'
      FROM public.company_sso s WHERE s.organization_id = organization;
END $$;

-- Once: the organization of the unexpired flow with both, which is deleted; else null. A wrong
-- secret deletes nothing, so that whoever saw a state in an address cannot end that sign-in.
CREATE FUNCTION ignis_sso_flow_take(state bytea, secret bytea) RETURNS text
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.sso_flows f
   WHERE f.state_hash = state AND f.secret_hash = secret AND f.expires_at > now()
  RETURNING f.organization_id
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_sso_flow_begin(text, bytea, bytea)',
    'ignis_sso_flow_take(bytea, bytea)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
