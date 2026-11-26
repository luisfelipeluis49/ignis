-- Context packs and meeting grouping (AGENTS.md 9.1, 9.4). M6.

-- How often each term was said, for the order of the recogniser's keyterms: a count per term of
-- the company, never a person or a sentence.
CREATE TABLE term_usage (
  company_id uuid NOT NULL,
  term_id uuid NOT NULL,
  uses bigint NOT NULL DEFAULT 0 CHECK (uses >= 0),
  PRIMARY KEY (company_id, term_id),
  FOREIGN KEY (company_id, term_id) REFERENCES terms (company_id, id) ON DELETE CASCADE
);
ALTER TABLE term_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE term_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY company ON term_usage TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid)
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
GRANT SELECT, INSERT, UPDATE (uses) ON term_usage TO ignis_app;

-- Which of a calendar event's addresses are active people of the scope's company. The caller
-- already has the addresses; nothing of anybody else is returned.
CREATE FUNCTION ignis_colleagues_by_email(addresses text[])
  RETURNS TABLE (user_id uuid, email text, display_name text, native_language text,
                 learning_language text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.id, u.email, u.display_name, u.native_language, u.learning_language
    FROM public.users u
   WHERE u.company_id = current_setting('app.company_id')::uuid AND u.email = ANY (addresses)
     AND u.status = 'active'
$$;
REVOKE ALL ON FUNCTION ignis_colleagues_by_email(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_colleagues_by_email(text[]) TO ignis_app;
