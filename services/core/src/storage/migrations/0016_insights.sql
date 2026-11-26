-- The team view (AGENTS.md F14, D-074, D-078): anonymous counts per company and ISO week (UTC).
-- A week is counted once, a day after it ends, and never again; every figure in it comes from at
-- least three people of that week, or is left out. Admins read these rows and nothing else, so no
-- choice of period, and no later deletion or expiry, lets one answer be subtracted from another to
-- find one person. Nothing here reads a sentence: not utterances, and not word_moments.heard.

CREATE TABLE insight_weeks (
  company_id uuid NOT NULL REFERENCES companies (id),
  week_start date NOT NULL, -- a Monday
  -- {} for a week with fewer than three active people.
  figures jsonb NOT NULL,
  PRIMARY KEY (company_id, week_start)
);
ALTER TABLE insight_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE insight_weeks FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_read ON insight_weeks FOR SELECT TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid AND ignis_is_admin());
GRANT SELECT ON insight_weeks TO ignis_app;
CREATE POLICY owner_all ON insight_weeks TO ignis_owner USING (true) WITH CHECK (true);

-- The owner sees personal rows only when expired or being forgotten. The function below opens one
-- company to it, for reading, by naming it here. These policies are the owner's only.
DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['word_moments', 'conversation_reports', 'interventions',
    'learning_events'] LOOP
    EXECUTE format(
      'CREATE POLICY insights ON %I FOR SELECT TO ignis_owner
         USING (company_id = nullif(current_setting(''ignis.insights'', true), '''')::uuid)',
      name);
  END LOOP;
END $$;

-- The figures of one company's week. Guests are no seats and are in no figure.
CREATE FUNCTION ignis_insight_week(company uuid, week_start date) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  since timestamptz := week_start::timestamp AT TIME ZONE 'UTC';
  until timestamptz := (week_start + 7)::timestamp AT TIME ZONE 'UTC';
  seats integer;
  held integer;
BEGIN
  SELECT count(DISTINCT s.user_id), count(DISTINCT s.meeting_id) INTO seats, held
    FROM public.sessions s
    JOIN public.users u ON u.company_id = s.company_id AND u.id = s.user_id AND u.role <> 'guest'
   WHERE s.company_id = company AND s.mode = 'meeting'
     AND s.started_at >= since AND s.started_at < until;
  IF seats < 3 THEN RETURN '{}'; END IF;
  PERFORM set_config('ignis.insights', company::text, true);

  RETURN jsonb_build_object(
    'active_seats', seats,
    'meetings', held,
    'needed_expressions', (
      WITH mine AS (
        SELECT m.user_id, m.language, m.expression_key, lower(btrim(m.meaning)) AS meaning
          FROM public.word_moments m
          JOIN public.users u
            ON u.company_id = m.company_id AND u.id = m.user_id AND u.role <> 'guest'
         WHERE m.company_id = company AND m.at >= since AND m.at < until),
      needed AS (
        SELECT language, expression_key, count(DISTINCT user_id) AS people, count(*) AS times
          FROM mine GROUP BY language, expression_key HAVING count(DISTINCT user_id) >= 3)
      SELECT coalesce(jsonb_agg(jsonb_build_object(
               'expression', n.expression_key,
               -- A meaning is given only when three people were given it.
               'meaning', coalesce((
                 SELECT c.meaning FROM mine c
                  WHERE c.language = n.language AND c.expression_key = n.expression_key
                    AND c.meaning <> ''
                  GROUP BY c.meaning HAVING count(DISTINCT c.user_id) >= 3
                  ORDER BY count(DISTINCT c.user_id) DESC, c.meaning LIMIT 1), ''),
               'language', n.language, 'people', n.people, 'times', n.times)), '[]')
        FROM needed n),
    'mistakes', (
      SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]') FROM (
        SELECT e.value->>'kind' AS kind, e.value->>'topic' AS topic,
               count(DISTINCT r.user_id) AS people, sum((e.value->>'count')::int) AS times
          FROM public.conversation_reports r
          JOIN public.users u
            ON u.company_id = r.company_id AND u.id = r.user_id AND u.role <> 'guest'
          CROSS JOIN LATERAL jsonb_array_elements(r.body->'mistakes') e
         WHERE r.company_id = company AND r.created_at >= since AND r.created_at < until
         GROUP BY 1, 2 HAVING count(DISTINCT r.user_id) >= 3) g),
    'terms_explained', (
      SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]') FROM (
        SELECT lower(btrim(i.expression)) AS expression,
               count(DISTINCT i.target_user_id) AS people, count(*) AS times
          FROM public.interventions i
          JOIN public.users u
            ON u.company_id = i.company_id AND u.id = i.target_user_id AND u.role <> 'guest'
         WHERE i.company_id = company AND i.kind = 'listener_explain' AND i.shown
           AND i.expression IS NOT NULL AND i.created_at >= since AND i.created_at < until
         GROUP BY 1 HAVING count(DISTINCT i.target_user_id) >= 3) g),
    -- How often a saved word reached each state this week.
    'learning_states', (
      SELECT coalesce(jsonb_object_agg(g.state, g.reached), '{}') FROM (
        SELECT h.value->>'learning_state' AS state, count(*) AS reached
          FROM public.learning_events l
          JOIN public.users u
            ON u.company_id = l.company_id AND u.id = l.user_id AND u.role <> 'guest'
          CROSS JOIN LATERAL jsonb_array_elements(l.state_history) h
         WHERE l.company_id = company
           AND (h.value->>'at')::timestamptz >= since AND (h.value->>'at')::timestamptz < until
         GROUP BY 1 HAVING count(DISTINCT l.user_id) >= 3) g));
END $$;

-- Counts the weeks of the last 13 that have ended (a day ago or more, so that late reports are in)
-- and were not counted yet, for one company or, with NULL, all. Returns how many. It gives out
-- nothing, takes no time from the caller and cannot count a week twice.
CREATE FUNCTION ignis_freeze_insights(only_company uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
  AS $$
DECLARE
  this_week date := date_trunc('week', (now() - interval '1 day') AT TIME ZONE 'UTC')::date;
  due record;
  added integer;
  total integer := 0;
BEGIN
  -- One company only in the scope of that company; all of them, with NULL, for the worker.
  IF only_company IS NOT NULL
     AND only_company IS DISTINCT FROM nullif(current_setting('app.company_id', true), '')::uuid
  THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR due IN
    SELECT c.id AS company, this_week - 7 * n AS week_start
      FROM public.companies c, generate_series(1, 13) n
     WHERE (only_company IS NULL OR c.id = only_company)
       AND NOT EXISTS (SELECT 1 FROM public.insight_weeks w
                        WHERE w.company_id = c.id AND w.week_start = this_week - 7 * n)
  LOOP
    INSERT INTO public.insight_weeks (company_id, week_start, figures)
      VALUES (due.company, due.week_start,
              public.ignis_insight_week(due.company, due.week_start))
      ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS added = ROW_COUNT;
    total := total + added;
  END LOOP;
  PERFORM set_config('ignis.insights', '', true);
  DELETE FROM public.insight_weeks w WHERE w.week_start < this_week - 7 * 26;
  RETURN total;
END $$;

REVOKE ALL ON FUNCTION ignis_insight_week(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_freeze_insights(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_freeze_insights(uuid) TO ignis_app;
