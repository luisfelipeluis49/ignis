-- Past practice scenes (AGENTS.md 7.5, F11): who played, which situation and which target words,
-- so that a new scene repeats none of them. The person only, for 30 days. No line anybody said:
-- neither Ignis's nor the person's.
CREATE TABLE practice_scenes (
  company_id uuid NOT NULL,
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'pt-BR', 'es-419')),
  person_name text NOT NULL,
  person_role text NOT NULL,
  topic_id text NOT NULL,
  targets jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at <= created_at + interval '30 days'),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, user_id, session_id)
);
CREATE INDEX practice_scenes_expiry ON practice_scenes (expires_at);

ALTER TABLE practice_scenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE practice_scenes FORCE ROW LEVEL SECURITY;
CREATE POLICY own_read ON practice_scenes FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid
  AND user_id = current_setting('app.user_id')::uuid);
CREATE POLICY own_insert ON practice_scenes FOR INSERT TO ignis_app WITH CHECK (
  company_id = current_setting('app.company_id')::uuid
  AND user_id = current_setting('app.user_id')::uuid);
GRANT SELECT, INSERT ON practice_scenes TO ignis_app;

CREATE POLICY expired_read ON practice_scenes FOR SELECT TO ignis_owner
  USING (expires_at <= now());
CREATE POLICY expired_delete ON practice_scenes FOR DELETE TO ignis_owner
  USING (expires_at <= now());

-- The same retention job, now with scenes too. Their count is not returned.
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
END $$;
