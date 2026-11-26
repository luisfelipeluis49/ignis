-- Rooms and room devices (AGENTS.md F15, D-026, D-053, D-058, D-061). M7.
-- A room unit is registered by the operator at assembly with the SHA-256 of a secret and of a
-- single-use pairing code; an admin pairs it to a room; the device then trades its serial and
-- secret for an opaque token, stored as its SHA-256. Secrets, codes and tokens are 80 random bits
-- or more. The application reaches units and tokens only through the functions below.

ALTER TABLE devices ADD COLUMN revoked_at timestamptz;

CREATE TABLE rooms (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  name text NOT NULL,
  profile text NOT NULL DEFAULT 'team' CHECK (profile IN ('team', 'boardroom')),
  interpreter_allowed boolean NOT NULL DEFAULT true,
  greeting_on boolean NOT NULL DEFAULT false,
  join_code text NOT NULL CONSTRAINT rooms_join_code_key UNIQUE, -- printed (D-053)
  device_id uuid CONSTRAINT rooms_device_key UNIQUE, -- null until paired
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, device_id) REFERENCES devices (company_id, id)
);

-- Not a company's until it is paired: company_id and device_id are null before.
CREATE TABLE room_units (
  serial text PRIMARY KEY,
  secret_hash bytea NOT NULL CHECK (octet_length(secret_hash) = 32),
  pairing_hash bytea UNIQUE CHECK (octet_length(pairing_hash) = 32), -- null: used
  company_id uuid,
  device_id uuid,
  registered_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, device_id) REFERENCES devices (company_id, id)
);

CREATE TABLE device_tokens (
  company_id uuid NOT NULL,
  device_id uuid NOT NULL,
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (company_id, device_id) REFERENCES devices (company_id, id) ON DELETE CASCADE
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['rooms', 'room_units', 'device_tokens'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
  END LOOP;
  -- For the SECURITY DEFINER functions and the operator script.
  FOREACH name IN ARRAY ARRAY['rooms', 'devices', 'room_units', 'device_tokens'] LOOP
    EXECUTE format(
      'CREATE POLICY owner_all ON %I TO ignis_owner USING (true) WITH CHECK (true)', name);
  END LOOP;
END $$;

-- rooms: the company reads (a join resolves its code), admins write. Only pairing sets device_id.
CREATE POLICY company_read ON rooms FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid);
CREATE POLICY admin_insert ON rooms FOR INSERT TO ignis_app WITH CHECK (
  company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
CREATE POLICY admin_update ON rooms FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin())
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT ON rooms TO ignis_app;
GRANT INSERT (company_id, id, name, profile, interpreter_allowed, greeting_on, join_code)
  ON rooms TO ignis_app;
GRANT UPDATE (name, profile, interpreter_allowed, greeting_on) ON rooms TO ignis_app;

-- Pairs the unit that has this code to a room of the admin's company, once. Null for an unknown
-- room or code; a room that has a device keeps it, and the code stays good.
CREATE FUNCTION ignis_pair_room(room uuid, code_hash bytea, device uuid) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  target public.rooms%ROWTYPE;
  unit text;
BEGIN
  IF NOT public.ignis_is_admin() THEN
    RAISE EXCEPTION 'admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO target FROM public.rooms r
   WHERE r.company_id = company AND r.id = room FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT u.serial INTO unit FROM public.room_units u
   WHERE u.pairing_hash = code_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF target.device_id IS NOT NULL THEN
    RAISE EXCEPTION 'room paired' USING ERRCODE = 'unique_violation', CONSTRAINT = 'room_paired';
  END IF;
  INSERT INTO public.devices (company_id, id, kind, name)
    VALUES (company, device, 'room', target.name);
  UPDATE public.rooms SET device_id = device WHERE id = room;
  UPDATE public.room_units SET pairing_hash = NULL, company_id = company, device_id = device
   WHERE serial = unit;
  RETURN device;
END $$;

-- Ends a device's pairing and its tokens, at once. For the function below and the operator only.
CREATE FUNCTION ignis_unpair(device uuid) RETURNS void
  LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.devices SET revoked_at = now() WHERE id = device;
  UPDATE public.rooms SET device_id = NULL WHERE device_id = device;
  UPDATE public.room_units SET company_id = NULL, device_id = NULL WHERE device_id = device;
  DELETE FROM public.device_tokens WHERE device_id = device;
$$;

-- False when the admin's company has no such room device.
CREATE FUNCTION ignis_revoke_device(device uuid) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ignis_is_admin() THEN
    RAISE EXCEPTION 'admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.devices d
   WHERE d.company_id = current_setting('app.company_id')::uuid AND d.id = device
     AND d.kind = 'room' AND d.revoked_at IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.ignis_unpair(device);
  RETURN true;
END $$;

-- No row for an unknown serial, a wrong secret or an unpaired unit. One token per device: the one
-- before ends. The lock makes this and a revocation wait for one another.
CREATE FUNCTION ignis_issue_device_token(unit text, secret bytea, token bytea)
  RETURNS TABLE (room_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE found_company uuid; found_device uuid; found_room uuid;
BEGIN
  SELECT d.company_id, d.id INTO found_company, found_device
    FROM public.room_units u JOIN public.devices d ON d.id = u.device_id
   WHERE u.serial = unit AND u.secret_hash = secret AND d.revoked_at IS NULL
     FOR UPDATE OF d;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.id INTO found_room FROM public.rooms r WHERE r.device_id = found_device;
  IF NOT FOUND THEN RETURN; END IF;
  DELETE FROM public.device_tokens t WHERE t.device_id = found_device;
  INSERT INTO public.device_tokens (company_id, device_id, token_hash, expires_at)
    VALUES (found_company, found_device, token, now() + interval '12 hours');
  UPDATE public.devices SET last_seen_at = now() WHERE id = found_device;
  RETURN QUERY SELECT found_room;
END $$;

-- Who a device token is: its company, device and own room, and nothing else.
CREATE FUNCTION ignis_device(token bytea)
  RETURNS TABLE (company_id uuid, device_id uuid, room_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT d.company_id, d.id, r.id
    FROM public.device_tokens t
    JOIN public.devices d ON d.id = t.device_id AND d.revoked_at IS NULL
    JOIN public.rooms r ON r.device_id = d.id
   WHERE t.token_hash = token AND t.expires_at > now()
$$;

REVOKE ALL ON FUNCTION ignis_unpair(uuid) FROM PUBLIC;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_pair_room(uuid, bytea, uuid)', 'ignis_revoke_device(uuid)',
    'ignis_issue_device_token(text, bytea, bytea)', 'ignis_device(bytea)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
