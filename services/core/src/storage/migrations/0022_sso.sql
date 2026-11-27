-- SSO and SCIM (D-029, D-077). Enterprise companies only. A company is tied to the identity
-- service's organization by an id we asked for ourselves; everything the service later says is
-- matched to a company by that id alone, never by a name, an address or a domain it names.
-- Ids and times only: no name, address or token is kept here.

CREATE TABLE company_sso (
  company_id uuid PRIMARY KEY REFERENCES companies (id) ON DELETE CASCADE,
  organization_id text NOT NULL CONSTRAINT company_sso_organization UNIQUE
    CHECK (organization_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  -- Magic links are off for the company's domains while a connection is active.
  required boolean NOT NULL DEFAULT false
);

CREATE TABLE sso_connections (
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  connection_id text NOT NULL,
  active boolean NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL, -- the service's time: an older event changes nothing
  PRIMARY KEY (company_id, connection_id)
);

-- Webhook events already handled, kept a week (the service retries for three days).
CREATE TABLE sso_events (
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  event_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- Which person each directory user is. A row without a person remembers a user that is gone, so
-- that a late event does not bring it back.
CREATE TABLE scim_users (
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  directory_user_id text NOT NULL,
  user_id uuid,
  updated_at timestamptz NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  -- A newer directory user took over the person: this one says nothing about them any more.
  superseded boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id, directory_user_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);
CREATE INDEX scim_users_person ON scim_users (company_id, user_id);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['company_sso', 'sso_connections', 'sso_events', 'scim_users'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
    EXECUTE format(
      'CREATE POLICY owner_all ON %I TO ignis_owner USING (true) WITH CHECK (true)', name);
  END LOOP;
END $$;

-- Admins read their company's state and change `required`. Everything else goes through the
-- functions below.
CREATE POLICY admin_read ON company_sso FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
CREATE POLICY admin_update ON company_sso FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin())
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT, UPDATE (required) ON company_sso TO ignis_app;
CREATE POLICY admin_read ON sso_connections FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
GRANT SELECT ON sso_connections TO ignis_app;

-- The organization the backend made for the scope's company. Admin, Enterprise.
CREATE FUNCTION ignis_set_sso_organization(organization text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE company uuid := current_setting('app.company_id')::uuid;
BEGIN
  IF NOT public.ignis_is_admin()
     OR NOT EXISTS (SELECT 1 FROM public.companies c
                     WHERE c.id = company AND c.plan = 'enterprise')
  THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.company_sso AS s (company_id, organization_id) VALUES (company, organization)
    ON CONFLICT (company_id) DO UPDATE SET organization_id = excluded.organization_id;
END $$;

-- Whether this address may only sign in through SSO. By its domain alone, so that the answer says
-- nothing about who has an account. Without an active connection nobody is locked out.
CREATE FUNCTION ignis_sso_enforced(address text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.company_domains d
      JOIN public.companies c ON c.id = d.company_id AND c.plan = 'enterprise'
      JOIN public.company_sso s ON s.company_id = c.id AND s.required
     WHERE d.domain = substring(lower(btrim(address)) FROM '^[^@]+@([^@]+)$')
       AND EXISTS (SELECT 1 FROM public.sso_connections x
                    WHERE x.company_id = c.id AND x.active))
$$;

-- Where a person with this address signs in: by the domain alone.
CREATE FUNCTION ignis_sso_organization(address text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.organization_id FROM public.company_domains d
    JOIN public.companies c ON c.id = d.company_id AND c.plan = 'enterprise'
    JOIN public.company_sso s ON s.company_id = c.id
   WHERE d.domain = substring(lower(btrim(address)) FROM '^[^@]+@([^@]+)$')
     AND EXISTS (SELECT 1 FROM public.sso_connections x WHERE x.company_id = c.id AND x.active)
$$;

-- Who an SSO sign-in is. The service does not verify the address the identity provider reports, so
-- it counts only within the organization's own company and on that company's own domains: no
-- provider can sign in as a person of another company. Never a guest.
CREATE FUNCTION ignis_sso_person(organization text, address text)
  RETURNS TABLE (company_id uuid, user_id uuid, role text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.company_id, u.id, u.role FROM public.company_sso s
    JOIN public.companies c ON c.id = s.company_id AND c.plan = 'enterprise'
    JOIN public.company_domains d ON d.company_id = c.id
     AND d.domain = substring(lower(address) FROM '^[^@]+@([^@]+)$')
    JOIN public.users u ON u.company_id = c.id AND u.email = lower(address)
     AND u.status = 'active' AND u.role IN ('admin', 'member')
   WHERE s.organization_id = organization
     AND EXISTS (SELECT 1 FROM public.sso_connections x WHERE x.company_id = c.id AND x.active)
$$;

-- A connection was activated, deactivated or deleted. From the signature-checked webhook only.
CREATE FUNCTION ignis_sso_connection(
  organization text, event text, connection text, is_active boolean, is_deleted boolean,
  happened timestamptz, OUT outcome text, OUT company uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before boolean; after boolean; known public.sso_connections;
BEGIN
  -- Held: the events of one company are handled one at a time.
  SELECT s.company_id INTO company FROM public.company_sso s
   WHERE s.organization_id = organization FOR UPDATE;
  IF NOT FOUND THEN outcome := 'unknown_organization'; RETURN; END IF;
  INSERT INTO public.sso_events (company_id, event_id) VALUES (company, event)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN outcome := 'duplicate'; RETURN; END IF;
  DELETE FROM public.sso_events e
   WHERE e.company_id = company AND e.received_at < now() - interval '7 days';
  SELECT * INTO known FROM public.sso_connections x
   WHERE x.company_id = company AND x.connection_id = connection;
  -- A deletion is final; otherwise an older event changes nothing.
  IF FOUND AND (known.deleted OR (NOT is_deleted AND known.updated_at > happened))
  THEN outcome := 'stale'; RETURN; END IF;
  before := EXISTS (SELECT 1 FROM public.sso_connections x
                     WHERE x.company_id = company AND x.active);
  INSERT INTO public.sso_connections AS x
      (company_id, connection_id, active, deleted, updated_at)
    VALUES (company, connection, is_active AND NOT is_deleted, is_deleted, happened)
    ON CONFLICT (company_id, connection_id) DO UPDATE
      SET active = excluded.active, deleted = excluded.deleted, updated_at = excluded.updated_at;
  after := EXISTS (SELECT 1 FROM public.sso_connections x
                    WHERE x.company_id = company AND x.active);
  IF before <> after THEN
    PERFORM public.ignis_audit_write(company, 'system', NULL, 'sso.updated', 'company',
      company::text, jsonb_build_object('status', CASE WHEN after THEN 'active' ELSE 'pending' END));
  END IF;
  outcome := 'applied';
END $$;

-- A directory user was created, changed or deleted (SCIM). From the signature-checked webhook
-- only. Creates members and deactivates; never changes a role, an address or a name, and never
-- reactivates. `person` is set whenever that person must not (or no longer) be signed in.
CREATE FUNCTION ignis_scim_user(
  organization text, event text, directory_user text, is_active boolean, is_deleted boolean,
  address text, name text, happened timestamptz, new_id uuid,
  OUT outcome text, OUT company uuid, OUT person uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  plan text;
  known public.scim_users;
  mapped boolean;
  found_user public.users;
  wanted text := lower(btrim(address));
BEGIN
  SELECT s.company_id INTO company FROM public.company_sso s
   WHERE s.organization_id = organization FOR UPDATE;
  IF NOT FOUND THEN outcome := 'unknown_organization'; RETURN; END IF;
  SELECT c.plan INTO plan FROM public.companies c WHERE c.id = company;
  INSERT INTO public.sso_events (company_id, event_id) VALUES (company, event)
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN outcome := 'duplicate'; RETURN; END IF;
  DELETE FROM public.sso_events e
   WHERE e.company_id = company AND e.received_at < now() - interval '7 days';

  SELECT * INTO known FROM public.scim_users m
   WHERE m.company_id = company AND m.directory_user_id = directory_user;
  mapped := FOUND;
  IF mapped AND (known.deleted OR (NOT is_deleted AND known.updated_at > happened))
  THEN outcome := 'stale'; RETURN; END IF;

  -- The person: the one this directory user already is, else the one of this company (never
  -- another's) with the address. A superseded directory user is nobody.
  IF mapped AND known.user_id IS NOT NULL THEN
    SELECT * INTO found_user FROM public.users u
     WHERE u.company_id = company AND u.id = known.user_id FOR UPDATE;
  ELSIF NOT (mapped AND known.superseded) AND wanted IS NOT NULL THEN
    SELECT * INTO found_user FROM public.users u
     WHERE u.company_id = company AND u.email = wanted
       -- Not for a deactivation when another directory user is this person.
       AND ((is_active AND NOT is_deleted) OR NOT EXISTS (
             SELECT 1 FROM public.scim_users o
              WHERE o.company_id = company AND o.user_id = u.id AND NOT o.deleted
                AND o.directory_user_id <> directory_user))
     FOR UPDATE;
  END IF;
  person := found_user.id;

  IF is_deleted OR NOT is_active THEN
    INSERT INTO public.scim_users AS m
        (company_id, directory_user_id, user_id, updated_at, deleted)
      VALUES (company, directory_user, person, happened, is_deleted)
      ON CONFLICT (company_id, directory_user_id) DO UPDATE
        SET user_id = coalesce(excluded.user_id, m.user_id), updated_at = excluded.updated_at,
            deleted = excluded.deleted;
    IF person IS NULL THEN outcome := 'unknown_user'; RETURN; END IF;
    IF found_user.status = 'deactivated' THEN outcome := 'already_deactivated'; RETURN; END IF;
    BEGIN
      UPDATE public.users u SET status = 'deactivated'
       WHERE u.company_id = company AND u.id = person;
      PERFORM public.ignis_audit_write(company, 'scim', NULL, 'member.deactivated', 'member',
        person::text, '{"status": "deactivated"}');
      outcome := 'deactivated';
    EXCEPTION WHEN check_violation THEN
      -- The company's last active admin stays (D-043); the event is still handled.
      outcome := 'last_admin';
      person := NULL;
    END;
    RETURN;
  END IF;

  -- Creating and linking are for Enterprise only; deactivating, above, always works.
  IF plan <> 'enterprise' THEN outcome := 'not_enterprise'; person := NULL; RETURN; END IF;
  IF person IS NOT NULL THEN
    outcome := CASE WHEN found_user.role = 'guest' THEN 'guest'
                    WHEN found_user.status = 'deactivated' THEN 'stays_deactivated'
                    ELSE 'unchanged' END;
    IF found_user.role = 'guest' THEN person := NULL; RETURN; END IF;
  ELSE
    IF wanted IS NULL THEN outcome := 'no_email'; RETURN; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.company_domains d WHERE d.company_id = company
                     AND d.domain = substring(wanted FROM '^[^@]+@([^@]+)$'))
    THEN outcome := 'foreign_domain'; RETURN; END IF;
    -- A guest account elsewhere gives way to the company that owns the domain (D-066).
    PERFORM public.ignis_release_guest(company, wanted);
    BEGIN
      INSERT INTO public.users (company_id, id, email, display_name, native_language,
          learning_language, role)
        VALUES (company, new_id, wanted, name, 'pt-BR', 'en', 'member');
    EXCEPTION WHEN unique_violation THEN
      outcome := 'email_taken'; RETURN;
    END;
    person := new_id;
    PERFORM public.ignis_audit_write(company, 'scim', NULL, 'member.added', 'member',
      person::text, '{"role": "member"}');
    outcome := 'created';
  END IF;
  UPDATE public.scim_users m SET user_id = NULL, superseded = true
   WHERE m.company_id = company AND m.user_id = person
     AND m.directory_user_id <> directory_user;
  INSERT INTO public.scim_users AS m (company_id, directory_user_id, user_id, updated_at)
    VALUES (company, directory_user, person, happened)
    ON CONFLICT (company_id, directory_user_id) DO UPDATE
      SET user_id = excluded.user_id, updated_at = excluded.updated_at, superseded = false;
  -- Signed in or not, nothing to end.
  IF outcome <> 'created' AND outcome <> 'unchanged' THEN person := NULL; END IF;
END $$;

-- As 0004, and no link where SSO is required: this also stops a link made before it was.
CREATE OR REPLACE FUNCTION ignis_issue_sign_in(address text, hash bytea)
  RETURNS TABLE (company_id uuid, user_id uuid, display_name text, native_language text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE person public.users%ROWTYPE;
BEGIN
  SELECT * INTO person FROM public.users u WHERE u.email = lower(address) AND u.status = 'active';
  IF NOT FOUND OR public.ignis_sso_enforced(person.email) THEN RETURN; END IF;
  INSERT INTO public.sign_in_tokens (company_id, user_id, token_hash, expires_at)
    VALUES (person.company_id, person.id, hash, now() + interval '15 minutes');
  RETURN QUERY SELECT person.company_id, person.id, person.display_name, person.native_language;
END $$;

CREATE OR REPLACE FUNCTION ignis_exchange_sign_in(hash bytea)
  RETURNS TABLE (company_id uuid, user_id uuid, role text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.sign_in_tokens t SET used_at = now()
    FROM public.users u
   WHERE t.token_hash = hash AND t.used_at IS NULL AND t.expires_at > now()
     AND u.company_id = t.company_id AND u.id = t.user_id AND u.status = 'active'
     AND NOT public.ignis_sso_enforced(u.email)
  RETURNING u.company_id, u.id, u.role
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_set_sso_organization(text)', 'ignis_sso_enforced(text)',
    'ignis_sso_organization(text)', 'ignis_sso_person(text, text)',
    'ignis_sso_connection(text, text, text, boolean, boolean, timestamptz)',
    'ignis_scim_user(text, text, text, boolean, boolean, text, text, timestamptz, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
