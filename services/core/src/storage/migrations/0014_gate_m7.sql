-- M7 gate: a company's email domain is its alone and no public mail service (D-047, D-066); a room
-- device learns its room's name (D-060); only a current voice consent is matched (D-055).

-- Webmail anybody can have an address at: no company's domain. Exact names.
CREATE FUNCTION ignis_public_domain(domain text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(domain) = ANY (ARRAY[
    'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.com.br', 'outlook.es', 'hotmail.com',
    'hotmail.com.br', 'hotmail.co.uk', 'hotmail.es', 'hotmail.fr', 'live.com', 'msn.com',
    'yahoo.com', 'yahoo.com.br', 'yahoo.com.ar', 'yahoo.com.mx', 'yahoo.co.uk', 'yahoo.es',
    'yahoo.fr', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me',
    'protonmail.com', 'pm.me', 'tutanota.com', 'tuta.com', 'fastmail.com', 'hey.com', 'zoho.com',
    'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.com', 'mail.ru', 'yandex.com', 'yandex.ru',
    'qq.com', '163.com', '126.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br',
    'globo.com', 'globomail.com', 'zipmail.com.br', 'r7.com'])
$$;

-- What is stored already, 0007's inferred domains among it: public ones go, and one that several
-- companies hold goes from all of them, since nothing says whose it is. Each is reported.
DO $$
DECLARE
  shared text[] := ARRAY(SELECT d FROM public.companies c, unnest(c.email_domains) d
                          GROUP BY d HAVING count(DISTINCT c.id) > 1);
  gone record;
BEGIN
  FOR gone IN
    SELECT DISTINCT c.id, d AS domain FROM public.companies c, unnest(c.email_domains) d
     WHERE public.ignis_public_domain(d) OR d = ANY (shared)
     ORDER BY 2, 1
  LOOP
    RAISE NOTICE 'ignis: removed % domain % from company %',
      CASE WHEN public.ignis_public_domain(gone.domain) THEN 'public' ELSE 'shared' END,
      gone.domain, gone.id;
  END LOOP;
  UPDATE public.companies c SET email_domains = ARRAY(
      SELECT d FROM unnest(c.email_domains) d
       WHERE NOT public.ignis_public_domain(d) AND NOT d = ANY (shared) ORDER BY 1)
   WHERE EXISTS (SELECT 1 FROM unnest(c.email_domains) d
                  WHERE public.ignis_public_domain(d) OR d = ANY (shared));
END $$;

-- One row a domain, kept from companies.email_domains: the key is what makes it one company's.
CREATE TABLE company_domains (
  company_id uuid NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  domain text PRIMARY KEY CONSTRAINT public_domain CHECK (NOT ignis_public_domain(domain))
);
CREATE INDEX company_domains_company ON company_domains (company_id);
ALTER TABLE company_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_domains FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON company_domains TO ignis_owner USING (true) WITH CHECK (true);
INSERT INTO company_domains (company_id, domain)
  SELECT DISTINCT c.id, d FROM companies c, unnest(c.email_domains) d;

CREATE FUNCTION companies_keep_domains() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.company_domains d WHERE d.company_id = NEW.id;
  INSERT INTO public.company_domains (company_id, domain)
    SELECT DISTINCT NEW.id, d FROM unnest(NEW.email_domains) d;
  RETURN NULL;
END $$;
CREATE TRIGGER companies_keep_domains AFTER INSERT OR UPDATE OF email_domains ON companies
  FOR EACH ROW EXECUTE FUNCTION companies_keep_domains();

-- D-066, as 0013 but only for a domain that is this company's alone and not public, and says how
-- many guest accounts went, for the log.
DROP FUNCTION ignis_release_guest_here(text);
DROP FUNCTION ignis_release_guest(uuid, text);
CREATE FUNCTION ignis_release_guest(company uuid, address text) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE guest record; wanted text := lower(btrim(address)); released integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.company_domains d WHERE d.company_id = company
                   AND d.domain = substring(wanted FROM '^[^@]+@([^@]+)$')
                   AND NOT public.ignis_public_domain(d.domain))
  THEN RETURN 0; END IF;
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
    released := released + 1;
  END LOOP;
  RETURN released;
END $$;

CREATE FUNCTION ignis_release_guest_here(address text) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ignis_is_admin() THEN
    RAISE EXCEPTION 'admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.ignis_release_guest(current_setting('app.company_id')::uuid, address);
END $$;

-- As 0010, and the room's name: only a calendar event that names it says who was invited.
DROP FUNCTION ignis_start_room_session(bytea, uuid, uuid, text);
CREATE FUNCTION ignis_start_room_session(token bytea, session uuid, meeting uuid, pair text)
  RETURNS TABLE (name text, profile text, interpreter_allowed boolean, greeting_on boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE who record; room record;
BEGIN
  SELECT * INTO who FROM public.ignis_device(token);
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.name, r.profile, r.interpreter_allowed, r.greeting_on INTO room
    FROM public.rooms r WHERE r.id = who.room_id;
  INSERT INTO public.meetings (company_id, id, profile, language_pair)
    VALUES (who.company_id, meeting, room.profile, pair);
  INSERT INTO public.sessions (company_id, id, meeting_id, device_id, mode)
    VALUES (who.company_id, session, meeting, who.device_id, 'meeting');
  RETURN QUERY SELECT room.name, room.profile, room.interpreter_allowed, room.greeting_on;
END $$;

-- As 0012, and the consent is to the text in force: `version`.
DROP FUNCTION ignis_voice_candidates(uuid[], text[]);
CREATE FUNCTION ignis_voice_candidates(ids uuid[], addresses text[], version text)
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
                    AND c.withdrawn_at IS NULL AND c.text_version = version)
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_release_guest(uuid, text)', 'ignis_release_guest_here(text)',
    'ignis_start_room_session(bytea, uuid, uuid, text)',
    'ignis_voice_candidates(uuid[], text[], text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
  END LOOP;
  FOREACH name IN ARRAY ARRAY['ignis_release_guest_here(text)',
    'ignis_start_room_session(bytea, uuid, uuid, text)',
    'ignis_voice_candidates(uuid[], text[], text)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
