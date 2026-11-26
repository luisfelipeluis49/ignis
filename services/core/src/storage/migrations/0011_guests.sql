-- Guests (D-054): an outside person, added by any member, with any email domain. A guest reads
-- only their own lines (utterances: own rows already) and manages their own voice consent.
-- Everything else is refused by the backend; the policies below refuse it here too.

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'member', 'guest'));

-- The only way the application makes a guest: always with that role, by an active person of the
-- company who is not a guest. As the owner it is outside users_guard_email_domain (D-047).
CREATE FUNCTION ignis_add_guest(
  guest uuid, address text, name text, native text, learning text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = current_setting('app.company_id')::uuid
                    AND u.id = current_setting('app.user_id')::uuid
                    AND u.role IN ('admin', 'member') AND u.status = 'active')
  THEN
    RAISE EXCEPTION 'members only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.users (company_id, id, email, display_name, native_language,
      learning_language, role)
    VALUES (current_setting('app.company_id')::uuid, guest, lower(address), name, native,
      learning, 'guest');
END $$;

-- A guest on an outside address does not become a member through the application.
CREATE FUNCTION users_guard_guest_role() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role = 'guest' AND NEW.role <> 'guest'
     AND pg_has_role(current_user, 'ignis_app', 'USAGE')
     AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     AND NOT EXISTS (SELECT 1 FROM public.companies c
                      WHERE c.id = NEW.company_id
                        AND substring(NEW.email FROM '^[^@]+@([^@]+)$') = ANY (c.email_domains))
  THEN
    RAISE EXCEPTION 'domain not allowed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'domain_not_allowed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_guard_guest_role BEFORE UPDATE OF role ON users
  FOR EACH ROW EXECUTE FUNCTION users_guard_guest_role();

CREATE FUNCTION ignis_is_guest() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = current_setting('app.company_id')::uuid
                    AND u.id = current_setting('app.user_id')::uuid AND u.role = 'guest')
$$;
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['rooms', 'terms', 'term_usage', 'meetings', 'sessions',
    'integration_connections'] LOOP
    EXECUTE format(
      'CREATE POLICY no_guest ON %I AS RESTRICTIVE TO ignis_app USING (NOT ignis_is_guest())',
      name);
  END LOOP;
END $$;

-- Guests are no colleagues: they are in no context pack and get no cards.
CREATE OR REPLACE FUNCTION ignis_colleagues(ids uuid[])
  RETURNS TABLE (user_id uuid, display_name text, native_language text, learning_language text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.display_name, u.native_language, u.learning_language FROM public.users u
   WHERE u.company_id = current_setting('app.company_id')::uuid AND u.id = ANY (ids)
     AND u.status = 'active' AND u.role <> 'guest'
$$;
CREATE OR REPLACE FUNCTION ignis_colleagues_by_email(addresses text[])
  RETURNS TABLE (user_id uuid, email text, display_name text, native_language text,
                 learning_language text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.email, u.display_name, u.native_language, u.learning_language
    FROM public.users u
   WHERE u.company_id = current_setting('app.company_id')::uuid AND u.email = ANY (addresses)
     AND u.status = 'active' AND u.role <> 'guest'
$$;

REVOKE ALL ON FUNCTION ignis_add_guest(uuid, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_is_guest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_add_guest(uuid, text, text, text, text) TO ignis_app;
GRANT EXECUTE ON FUNCTION ignis_is_guest() TO ignis_app;
