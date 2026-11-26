-- Verified company domains (D-047). The operator records them; the application has no grant to
-- change them. A company without any has no address its admins may add.

ALTER TABLE companies ADD COLUMN email_domains text[] NOT NULL DEFAULT '{}'
  CHECK (email_domains::text = lower(email_domains::text));

-- The application adds only addresses on the company's domains; the operator (the owner, who is no
-- member of ignis_app) adds any, such as a contractor's. Before the insert, so that an address
-- outside them never says whether it has an account elsewhere. A superuser counts as every role,
-- and is not the application.
CREATE FUNCTION users_guard_email_domain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_has_role(current_user, 'ignis_app', 'USAGE')
     AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     -- Another company's row is left to the policies.
     AND NEW.company_id::text = current_setting('app.company_id', true)
     AND NOT EXISTS (SELECT 1 FROM public.companies c
                      WHERE c.id = NEW.company_id
                        AND substring(NEW.email FROM '^[^@]+@([^@]+)$') = ANY (c.email_domains))
  THEN
    RAISE EXCEPTION 'domain not allowed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'domain_not_allowed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_guard_email_domain BEFORE INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION users_guard_email_domain();
