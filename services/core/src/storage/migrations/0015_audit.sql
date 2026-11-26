-- The audit log (AGENTS.md F16, 11.3, D-075): what admins, the operator scripts and, later, SCIM
-- did. Never a person's own export, deletion, consent or reads, and no personal text: ids, enum
-- values and numbers only. An admin reads their own company's entries. Nothing updates an entry,
-- and only the purge removes one, after 24 months (D-078). The application has no grant to write:
-- it asks ignis_audit(), which takes the company and the person from the scope.

-- Every value of `details` is a short token: no spaces, no "@", so no name, address or sentence.
CREATE FUNCTION ignis_audit_details_ok(details jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(details) = 'object' AND NOT EXISTS (
    SELECT 1 FROM jsonb_each(details) d
     WHERE jsonb_typeof(d.value) <> 'string' OR (d.value #>> '{}') !~ '^[A-Za-z0-9_.-]{0,64}$')
$$;

CREATE TABLE audit_events (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_kind text NOT NULL CHECK (actor_kind IN ('user', 'operator', 'scim', 'system')),
  -- No foreign key: an entry outlives whatever happens to the person.
  actor_user_id uuid,
  action text NOT NULL CHECK (action IN (
    'member.added', 'member.updated', 'member.deactivated', 'member.data_deleted', 'guest.added',
    'term.added', 'term.approved', 'term.rejected', 'term.imported', 'settings.updated',
    'integration.connected', 'integration.disconnected', 'room.created', 'room.updated',
    'device.paired', 'device.revoked', 'sso.updated')),
  target_type text NOT NULL CHECK (target_type ~ '^[a-z_]{1,32}$'),
  target_id text NOT NULL CHECK (target_id ~ '^[A-Za-z0-9-]{1,64}$'),
  details jsonb NOT NULL DEFAULT '{}' CHECK (ignis_audit_details_ok(details))
);
CREATE INDEX audit_events_company ON audit_events (company_id, at DESC, id DESC);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_read ON audit_events FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
GRANT SELECT ON audit_events TO ignis_app;
CREATE POLICY owner_insert ON audit_events FOR INSERT TO ignis_owner WITH CHECK (true);
CREATE POLICY expired_read ON audit_events FOR SELECT TO ignis_owner
  USING (at <= now() - interval '24 months');
CREATE POLICY expired_delete ON audit_events FOR DELETE TO ignis_owner
  USING (at <= now() - interval '24 months');

-- For the owner only: the operator scripts, the functions below and, later, SCIM.
CREATE FUNCTION ignis_audit_write(
  company uuid, kind text, actor uuid, action text, target_type text, target_id text,
  details jsonb) RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO public.audit_events
      (company_id, id, actor_kind, actor_user_id, action, target_type, target_id, details)
    VALUES (company, gen_random_uuid(), kind, actor, action, target_type, target_id, details)
$$;

-- The application's only way in, called in the transaction of the action. An admin's actions need
-- an active admin; adding a guest needs an active person who is not a guest (D-054). With
-- `automatic` the entry is the system's, such as terms proposed from Slack.
CREATE FUNCTION ignis_audit(
  action text, target_type text, target_id text, details jsonb, automatic boolean DEFAULT false)
  RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = company AND u.id = person AND u.status = 'active'
                    AND (u.role = 'admin' OR (action = 'guest.added' AND u.role = 'member')))
  THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ignis_audit_write(company, CASE WHEN automatic THEN 'system' ELSE 'user' END,
    CASE WHEN automatic THEN NULL ELSE person END, action, target_type, target_id, details);
END $$;

CREATE FUNCTION ignis_purge_audit() RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gone bigint;
BEGIN
  DELETE FROM public.audit_events a WHERE a.at <= now() - interval '24 months';
  GET DIAGNOSTICS gone = ROW_COUNT;
  RETURN gone;
END $$;

-- The body of 0006, and the entry for a company connection that has just been made: by the admin
-- who asked for it. A person's own calendar is no admin action.
CREATE OR REPLACE FUNCTION ignis_integration_event(
  connection uuid, company uuid, person uuid, new_external_id text, new_status text)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before public.integration_connections;
BEGIN
  SELECT c.* INTO before FROM public.integration_connections c
   WHERE c.id = connection AND c.company_id = company
     AND (c.owner_user_id = person
          OR (c.owner_user_id IS NULL
              AND EXISTS (SELECT 1 FROM public.users u
                           WHERE u.company_id = company AND u.id = person)))
     FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.integration_connections c
     SET status = new_status, external_id = coalesce(new_external_id, c.external_id),
         updated_at = now()
   WHERE c.id = connection;
  IF before.owner_user_id IS NULL AND new_status = 'connected' AND before.status <> 'connected'
  THEN
    PERFORM public.ignis_audit_write(company, 'user', person, 'integration.connected',
      'integration', before.provider, '{}');
  END IF;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION ignis_audit_write(uuid, text, uuid, text, text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_audit(text, text, text, jsonb, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_purge_audit() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_audit(text, text, text, jsonb, boolean) TO ignis_app;
GRANT EXECUTE ON FUNCTION ignis_purge_audit() TO ignis_app;
