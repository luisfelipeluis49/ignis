-- Companies, people, meetings and the glossary (AGENTS.md 11.1, 11.2), sign-in links (D-036),
-- integration connections (D-024, D-039) and listener-help time (D-042). M6.
-- Reading: what 8.4 allows. Writing members, terms, settings and company integrations: admins
-- only, here as in the backend. Admins have no policy on anybody's personal data.
-- ignis_owner (nobody logs in as it) may see all of companies, users and the sign-in and
-- integration rows, so that the SECURITY DEFINER functions below, the operator script and the dev
-- seed work. The application is never a member of it.

CREATE TABLE companies (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  plan text NOT NULL CHECK (plan IN ('pilot', 'team', 'enterprise')),
  region text NOT NULL,
  -- CompanySettings; a missing key has its default (storage/company.ts).
  settings jsonb NOT NULL DEFAULT '{}'
    CHECK (settings->'retention_days' IS NULL
           OR (settings->>'retention_days')::int BETWEEN 0 AND 90),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(email)),
  display_name text NOT NULL,
  native_language text NOT NULL CHECK (native_language IN ('en', 'pt-BR', 'es-419')),
  working_languages text[] NOT NULL DEFAULT '{}',
  learning_language text NOT NULL CHECK (learning_language IN ('en', 'pt-BR', 'es-419')),
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  team text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id), -- what other tables reference: never across companies
  CONSTRAINT users_email_key UNIQUE (email) -- one email, one company (D-041)
);

-- Rows of M4 have ids and no company or person. Each gets a placeholder that cannot sign in.
-- The owner has no policy that sees the rows, so force is off for this transaction only.
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['utterances', 'interventions', 'word_moments', 'learning_events',
    'conversation_reports', 'feedback', 'practice_scenes'] LOOP
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', name);
  END LOOP;
END $$;

CREATE TEMPORARY VIEW m4_people AS
  SELECT company_id, user_id FROM utterances
  UNION SELECT company_id, target_user_id FROM interventions
  UNION SELECT company_id, user_id FROM word_moments
  UNION SELECT company_id, user_id FROM learning_events
  UNION SELECT company_id, user_id FROM conversation_reports
  UNION SELECT company_id, user_id FROM feedback
  UNION SELECT company_id, user_id FROM practice_scenes;

INSERT INTO companies (id, name, plan, region)
  SELECT DISTINCT company_id, 'Backfilled company', 'pilot', 'sa-east-1' FROM m4_people;
INSERT INTO users (company_id, id, email, display_name, native_language, learning_language, role,
    status)
  SELECT company_id, user_id, user_id::text || '@backfill.invalid', 'Backfilled user', 'pt-BR',
         'en', 'member', 'deactivated'
    FROM m4_people WHERE user_id IS NOT NULL;

DROP VIEW m4_people;

-- Sessions and meetings get no foreign key yet: nothing writes their rows until the gateway does.
ALTER TABLE word_moments ADD FOREIGN KEY (company_id) REFERENCES companies (id);
DO $$
DECLARE entry text[];
BEGIN
  FOREACH entry SLICE 1 IN ARRAY ARRAY[
    ['utterances', 'user_id'], ['interventions', 'target_user_id'], ['word_moments', 'user_id'],
    ['learning_events', 'user_id'], ['conversation_reports', 'user_id'], ['feedback', 'user_id'],
    ['practice_scenes', 'user_id']
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD FOREIGN KEY (company_id, %I) REFERENCES users (company_id, id)',
      entry[1], entry[2]);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', entry[1]);
  END LOOP;
END $$;

CREATE TABLE devices (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('desktop', 'phone', 'room')),
  owner_user_id uuid, -- null: a room's
  name text NOT NULL,
  last_seen_at timestamptz,
  public_key text,
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, owner_user_id) REFERENCES users (company_id, id)
);

CREATE TABLE meetings (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  calendar_event_id text, -- the grouping key of 9.4: iCalUID and occurrence start
  title_hash text,
  profile text NOT NULL CHECK (profile IN ('team', 'boardroom')),
  language_pair text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  UNIQUE (company_id, id),
  UNIQUE (company_id, calendar_event_id)
);

CREATE TABLE sessions (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  meeting_id uuid,
  device_id uuid, -- null until clients register devices
  user_id uuid, -- null: a room
  mode text NOT NULL CHECK (mode IN ('meeting', 'practice')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  stop_reason text,
  FOREIGN KEY (company_id, meeting_id) REFERENCES meetings (company_id, id),
  FOREIGN KEY (company_id, device_id) REFERENCES devices (company_id, id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id)
);

CREATE TABLE terms (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  surface text NOT NULL,
  normalized text NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'pt-BR', 'es-419')),
  kind text NOT NULL CHECK (kind IN
    ('acronym', 'product', 'client', 'jargon', 'idiom', 'used_as_is')),
  source text NOT NULL CHECK (source IN ('admin', 'csv', 'slack')),
  status text NOT NULL CHECK (status IN ('proposed', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  CONSTRAINT terms_surface_key UNIQUE (company_id, language, normalized)
);

CREATE TABLE term_senses (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  term_id uuid NOT NULL,
  team text,
  meaning text NOT NULL,
  meaning_language text NOT NULL CHECK (meaning_language IN ('en', 'pt-BR', 'es-419')),
  plain text,
  valid_from timestamptz NOT NULL DEFAULT now(),
  valid_to timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('admin', 'csv', 'slack')),
  FOREIGN KEY (company_id, term_id) REFERENCES terms (company_id, id) ON DELETE CASCADE
);
CREATE INDEX term_senses_term ON term_senses (company_id, term_id);

-- Tokens live with the integration service (D-024): none here.
CREATE TABLE integration_connections (
  company_id uuid NOT NULL REFERENCES companies (id),
  id uuid PRIMARY KEY,
  owner_user_id uuid, -- null: the company's (admins)
  provider text NOT NULL CHECK (provider IN ('google', 'microsoft', 'slack')),
  status text NOT NULL CHECK (status IN ('connected', 'pending', 'error')),
  external_id text, -- the integration service's id of the connection
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (owner_user_id IS NULL OR provider <> 'slack'),
  UNIQUE NULLS NOT DISTINCT (company_id, owner_user_id, provider),
  FOREIGN KEY (company_id, owner_user_id) REFERENCES users (company_id, id)
);

CREATE TABLE sign_in_tokens (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32), -- SHA-256; never the token
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at <= created_at + interval '15 minutes'),
  used_at timestamptz,
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id) ON DELETE CASCADE
);

-- Listener-help time (D-042): each person's share of a meeting, by UTC calendar month.
CREATE TABLE listener_help_usage (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  month date NOT NULL CHECK (month = date_trunc('month', month)::date),
  meeting_id uuid NOT NULL,
  seconds double precision NOT NULL CHECK (seconds >= 0),
  PRIMARY KEY (company_id, user_id, month, meeting_id),
  FOREIGN KEY (company_id, user_id) REFERENCES users (company_id, id)
);

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['companies', 'users', 'devices', 'meetings', 'sessions', 'terms',
    'term_senses', 'integration_connections', 'sign_in_tokens', 'listener_help_usage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', name);
  END LOOP;
  FOREACH name IN ARRAY ARRAY['companies', 'users', 'integration_connections', 'sign_in_tokens']
  LOOP
    EXECUTE format(
      'CREATE POLICY owner_all ON %I TO ignis_owner USING (true) WITH CHECK (true)', name);
  END LOOP;
END $$;

-- Whether the scope's person is an active admin of the scope's company. SECURITY DEFINER: a policy
-- on users that read users as the application would recurse.
CREATE FUNCTION ignis_is_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = current_setting('app.company_id')::uuid
                    AND u.id = current_setting('app.user_id')::uuid
                    AND u.role = 'admin' AND u.status = 'active')
$$;

-- companies: members read their own (settings, plan); admins change the settings.
CREATE POLICY member_read ON companies FOR SELECT TO ignis_app
  USING (id = current_setting('app.company_id')::uuid);
CREATE POLICY admin_update ON companies FOR UPDATE TO ignis_app
  USING (id = current_setting('app.company_id')::uuid AND ignis_is_admin())
  WITH CHECK (id = current_setting('app.company_id')::uuid);
GRANT SELECT, UPDATE (settings) ON companies TO ignis_app;

-- users: a person reads and edits their own row; admins read and edit their company's. Nobody
-- changes an email, an id or a company, and nobody is deleted.
CREATE POLICY own_or_admin_read ON users FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid
  AND (id = current_setting('app.user_id')::uuid OR ignis_is_admin()));
CREATE POLICY admin_insert ON users FOR INSERT TO ignis_app WITH CHECK (
  company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
CREATE POLICY own_or_admin_update ON users FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND (id = current_setting('app.user_id')::uuid OR ignis_is_admin()))
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT, INSERT ON users TO ignis_app;
GRANT UPDATE (display_name, native_language, learning_language, working_languages, role, status,
  team) ON users TO ignis_app;

-- Policies cannot tell columns apart: a member editing their own row must not promote themselves.
CREATE FUNCTION users_guard_admin_columns() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Without a person in the scope this is the operator; the application is refused by policies.
  IF coalesce(current_setting('app.user_id', true), '') <> ''
     AND (NEW.role, NEW.status, NEW.team) IS DISTINCT FROM (OLD.role, OLD.status, OLD.team)
     AND NOT public.ignis_is_admin()
  THEN
    RAISE EXCEPTION 'admins only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_guard_admin_columns BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION users_guard_admin_columns();

-- A company never loses its last active admin (D-043). The lock on the company makes two admins
-- demoting each other wait for one another.
CREATE FUNCTION users_keep_an_admin() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.role = 'admin' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'admin' OR NEW.status <> 'active')
  THEN
    PERFORM 1 FROM public.companies c WHERE c.id = OLD.company_id FOR NO KEY UPDATE;
    IF NOT EXISTS (SELECT 1 FROM public.users u
                    WHERE u.company_id = OLD.company_id AND u.id <> OLD.id
                      AND u.role = 'admin' AND u.status = 'active')
    THEN
      RAISE EXCEPTION 'a company keeps one admin'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'last_admin';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_keep_an_admin BEFORE UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION users_keep_an_admin();

-- devices: the owner's own; rooms are the admins'.
CREATE POLICY own_or_room ON devices TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND (owner_user_id = current_setting('app.user_id')::uuid
              OR (owner_user_id IS NULL AND ignis_is_admin())))
  WITH CHECK (company_id = current_setting('app.company_id')::uuid
              AND (owner_user_id = current_setting('app.user_id')::uuid
                   OR (owner_user_id IS NULL AND ignis_is_admin())));
GRANT SELECT, INSERT, UPDATE (name, last_seen_at) ON devices TO ignis_app;

-- meetings: ids and a key, shared by the people of the company who group into them.
CREATE POLICY company_read ON meetings FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid);
CREATE POLICY company_insert ON meetings FOR INSERT TO ignis_app
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
CREATE POLICY company_update ON meetings FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid)
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT, INSERT, UPDATE (ended_at) ON meetings TO ignis_app;

CREATE POLICY own ON sessions TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND user_id = current_setting('app.user_id')::uuid)
  WITH CHECK (company_id = current_setting('app.company_id')::uuid
              AND user_id = current_setting('app.user_id')::uuid);
GRANT SELECT, INSERT, UPDATE (meeting_id, ended_at, stop_reason) ON sessions TO ignis_app;

CREATE POLICY own ON listener_help_usage TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND user_id = current_setting('app.user_id')::uuid)
  WITH CHECK (company_id = current_setting('app.company_id')::uuid
              AND user_id = current_setting('app.user_id')::uuid);
GRANT SELECT, INSERT, UPDATE (seconds) ON listener_help_usage TO ignis_app;

-- Glossary (8.4: admins and the system). The system works in a member's scope, and gets the
-- approved terms only.
CREATE POLICY approved_or_admin_read ON terms FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid
  AND (status = 'approved' OR ignis_is_admin()));
CREATE POLICY admin_insert ON terms FOR INSERT TO ignis_app WITH CHECK (
  company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
CREATE POLICY admin_update ON terms FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin())
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT, INSERT, UPDATE (status) ON terms TO ignis_app;

-- A sense is readable when its term is (the subquery is under the policies above).
CREATE POLICY term_read ON term_senses FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid
  AND EXISTS (SELECT 1 FROM terms t WHERE t.id = term_senses.term_id));
CREATE POLICY admin_insert ON term_senses FOR INSERT TO ignis_app WITH CHECK (
  company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
CREATE POLICY admin_update ON term_senses FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin())
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT, INSERT, UPDATE (valid_to) ON term_senses TO ignis_app;

-- A personal connection is its owner's alone; the company's are the admins'.
CREATE POLICY own_or_company ON integration_connections TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND (owner_user_id = current_setting('app.user_id')::uuid
              OR (owner_user_id IS NULL AND ignis_is_admin())))
  WITH CHECK (company_id = current_setting('app.company_id')::uuid
              AND (owner_user_id = current_setting('app.user_id')::uuid
                   OR (owner_user_id IS NULL AND ignis_is_admin())));
GRANT SELECT, INSERT, UPDATE (status, external_id, updated_at), DELETE
  ON integration_connections TO ignis_app;

-- Who else is in a meeting: names and languages of active people of the company, no email. The
-- policy on users shows a member their own row only.
CREATE FUNCTION ignis_colleagues(ids uuid[])
  RETURNS TABLE (user_id uuid, display_name text, native_language text, learning_language text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.display_name, u.native_language, u.learning_language FROM public.users u
   WHERE u.company_id = current_setting('app.company_id')::uuid AND u.id = ANY (ids)
     AND u.status = 'active'
$$;

-- The team's shared calendars (D-039), which the system reads for any member of the company.
CREATE FUNCTION ignis_team_calendars() RETURNS TABLE (id uuid, provider text, external_id text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.id, c.provider, c.external_id FROM public.integration_connections c
   WHERE c.company_id = current_setting('app.company_id')::uuid AND c.owner_user_id IS NULL
     AND c.provider IN ('google', 'microsoft') AND c.status = 'connected'
$$;

-- For the integration service's webhook, which has no person. The backend checks its signature.
CREATE FUNCTION ignis_integration_event(connection uuid, new_external_id text, new_status text)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.integration_connections c
     SET status = new_status, external_id = coalesce(new_external_id, c.external_id),
         updated_at = now()
   WHERE c.id = connection;
  RETURN FOUND;
END $$;

-- Sign-in (D-036), before there is a scope. sign_in_tokens has no grant: these two only.
-- Returns no row for an unknown or deactivated email.
CREATE FUNCTION ignis_issue_sign_in(address text, hash bytea)
  RETURNS TABLE (company_id uuid, user_id uuid, display_name text, native_language text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE person public.users%ROWTYPE;
BEGIN
  SELECT * INTO person FROM public.users u WHERE u.email = lower(address) AND u.status = 'active';
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO public.sign_in_tokens (company_id, user_id, token_hash, expires_at)
    VALUES (person.company_id, person.id, hash, now() + interval '15 minutes');
  RETURN QUERY SELECT person.company_id, person.id, person.display_name, person.native_language;
END $$;

-- Single use: the update takes the row, so a second exchange of the same token finds nothing.
CREATE FUNCTION ignis_exchange_sign_in(hash bytea)
  RETURNS TABLE (company_id uuid, user_id uuid, role text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.sign_in_tokens t SET used_at = now()
    FROM public.users u
   WHERE t.token_hash = hash AND t.used_at IS NULL AND t.expires_at > now()
     AND u.company_id = t.company_id AND u.id = t.user_id AND u.status = 'active'
  RETURNING u.company_id, u.id, u.role
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_is_admin()', 'ignis_colleagues(uuid[])', 'ignis_team_calendars()',
    'ignis_integration_event(uuid, text, text)', 'ignis_issue_sign_in(text, bytea)',
    'ignis_exchange_sign_in(bytea)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;

-- The same retention job, now with expired sign-in links too. Their count is not returned.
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
END $$;
