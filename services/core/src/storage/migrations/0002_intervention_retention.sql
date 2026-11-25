-- Interventions (AGENTS.md 8.4, 11.3): a card with no target may hold other people's words, so it
-- is never stored, and the rest expire like the person's own sentences.
-- The owner has no policy that sees these rows, so with row security forced the DELETE and UPDATE
-- below would silently match nothing: force is off for this transaction only.
ALTER TABLE interventions NO FORCE ROW LEVEL SECURITY;

DELETE FROM interventions WHERE target_user_id IS NULL;
ALTER TABLE interventions ALTER COLUMN target_user_id SET NOT NULL;

ALTER TABLE interventions ADD COLUMN expires_at timestamptz;
-- The retention setting is not known here: rows from before get its default, 30 days.
UPDATE interventions SET expires_at = created_at + interval '30 days';
ALTER TABLE interventions ALTER COLUMN expires_at SET NOT NULL;
ALTER TABLE interventions ADD CONSTRAINT interventions_expires_at_check
  CHECK (expires_at <= created_at + interval '90 days');
CREATE INDEX interventions_expiry ON interventions (expires_at);

ALTER TABLE interventions FORCE ROW LEVEL SECURITY;

DROP POLICY own_insert ON interventions;
CREATE POLICY own_insert ON interventions FOR INSERT TO ignis_app WITH CHECK (
  company_id = current_setting('app.company_id')::uuid
  AND target_user_id = current_setting('app.user_id')::uuid);

CREATE POLICY expired_read ON interventions FOR SELECT TO ignis_owner USING (expires_at <= now());
CREATE POLICY expired_delete ON interventions FOR DELETE TO ignis_owner USING (expires_at <= now());

-- The same retention job, now with interventions too (their feedback goes with them).
DROP FUNCTION ignis_purge_expired();
CREATE FUNCTION ignis_purge_expired(
  OUT utterances bigint, OUT reports bigint, OUT interventions bigint)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.utterances u WHERE u.expires_at <= now();
  GET DIAGNOSTICS utterances = ROW_COUNT;
  DELETE FROM public.interventions i WHERE i.expires_at <= now();
  GET DIAGNOSTICS interventions = ROW_COUNT;
  DELETE FROM public.conversation_reports r WHERE r.created_at <= now() - interval '12 months';
  GET DIAGNOSTICS reports = ROW_COUNT;
END $$;
REVOKE ALL ON FUNCTION ignis_purge_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_purge_expired() TO ignis_app;
