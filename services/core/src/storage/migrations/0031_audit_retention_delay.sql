-- Shortening a company's audit retention takes effect 30 days after the change (D-102): the log is
-- kept for the longest value in force at any time in the last 30 days. Lengthening is at once.

-- What each change replaced, and when: until then that value was in force.
CREATE TABLE audit_retention_changes (
  company_id uuid NOT NULL REFERENCES companies (id),
  months integer NOT NULL,
  replaced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_retention_changes_company
  ON audit_retention_changes (company_id, replaced_at);

-- Written by the trigger below and cleared by the purge only: the application may read its own.
ALTER TABLE audit_retention_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_retention_changes FORCE ROW LEVEL SECURITY;
CREATE POLICY own_company ON audit_retention_changes FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT ON audit_retention_changes TO ignis_app;
CREATE POLICY owner_insert ON audit_retention_changes FOR INSERT TO ignis_owner WITH CHECK (true);
CREATE POLICY owner_read ON audit_retention_changes FOR SELECT TO ignis_owner USING (true);
CREATE POLICY expired_delete ON audit_retention_changes FOR DELETE TO ignis_owner
  USING (replaced_at <= now() - interval '30 days');

-- A trigger, so that whatever writes the settings is covered.
CREATE FUNCTION ignis_audit_retention_changed() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.audit_retention_changes (company_id, months)
    VALUES (OLD.id, coalesce((OLD.settings->>'audit_retention_months')::int, 24));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION ignis_audit_retention_changed() FROM PUBLIC;

CREATE TRIGGER audit_retention_changed AFTER UPDATE OF settings ON companies FOR EACH ROW
  WHEN (coalesce((OLD.settings->>'audit_retention_months')::int, 24)
        IS DISTINCT FROM coalesce((NEW.settings->>'audit_retention_months')::int, 24))
  EXECUTE FUNCTION ignis_audit_retention_changed();

-- The months the purge and its policies keep (0030). The settings still show the chosen value.
CREATE OR REPLACE FUNCTION ignis_audit_months(company uuid) RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT greatest(
    coalesce((SELECT (c.settings->>'audit_retention_months')::int
                FROM public.companies c WHERE c.id = company), 24),
    (SELECT max(h.months) FROM public.audit_retention_changes h
      WHERE h.company_id = company AND h.replaced_at > now() - interval '30 days'))
$$;

-- The body of 0030, and the changes too old to count.
CREATE OR REPLACE FUNCTION ignis_purge_audit() RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gone bigint;
BEGIN
  DELETE FROM public.audit_events a
   WHERE a.at <= now() - make_interval(months => public.ignis_audit_months(a.company_id));
  GET DIAGNOSTICS gone = ROW_COUNT;
  DELETE FROM public.audit_retention_changes h WHERE h.replaced_at <= now() - interval '30 days';
  RETURN gone;
END $$;
