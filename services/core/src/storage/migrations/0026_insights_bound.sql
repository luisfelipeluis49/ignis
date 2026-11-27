-- D-086: the team view also hides any figure that covers all, or all but one, of the people active
-- in that week: it needs at least 3 people and at most the active people less 2. So under 5 active
-- people a week has its totals (active seats, meetings) and no figure. Longer periods only add
-- weekly cells that each pass, so no choice of period and no difference of two answers opens it.

-- The body of 0016, with the upper bound. Guests are no seats and are in no figure.
CREATE OR REPLACE FUNCTION ignis_insight_week(company uuid, week_start date) RETURNS jsonb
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
          FROM mine GROUP BY language, expression_key HAVING count(DISTINCT user_id) BETWEEN 3 AND seats - 2)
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
         GROUP BY 1, 2 HAVING count(DISTINCT r.user_id) BETWEEN 3 AND seats - 2) g),
    'terms_explained', (
      SELECT coalesce(jsonb_agg(to_jsonb(g)), '[]') FROM (
        SELECT lower(btrim(i.expression)) AS expression,
               count(DISTINCT i.target_user_id) AS people, count(*) AS times
          FROM public.interventions i
          JOIN public.users u
            ON u.company_id = i.company_id AND u.id = i.target_user_id AND u.role <> 'guest'
         WHERE i.company_id = company AND i.kind = 'listener_explain' AND i.shown
           AND i.expression IS NOT NULL AND i.created_at >= since AND i.created_at < until
         GROUP BY 1 HAVING count(DISTINCT i.target_user_id) BETWEEN 3 AND seats - 2) g),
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
         GROUP BY 1 HAVING count(DISTINCT l.user_id) BETWEEN 3 AND seats - 2) g));
END $$;

-- Weeks counted before are held to the same rule. The learning states were stored without the
-- number of people behind them, so they go.
UPDATE insight_weeks w SET figures = w.figures || jsonb_build_object(
  'needed_expressions', (
    SELECT coalesce(jsonb_agg(e), '[]') FROM jsonb_array_elements(w.figures->'needed_expressions') e
     WHERE (e->>'people')::int <= (w.figures->>'active_seats')::int - 2),
  'mistakes', (
    SELECT coalesce(jsonb_agg(e), '[]') FROM jsonb_array_elements(w.figures->'mistakes') e
     WHERE (e->>'people')::int <= (w.figures->>'active_seats')::int - 2),
  'terms_explained', (
    SELECT coalesce(jsonb_agg(e), '[]') FROM jsonb_array_elements(w.figures->'terms_explained') e
     WHERE (e->>'people')::int <= (w.figures->>'active_seats')::int - 2),
  'learning_states', '{}'::jsonb)
 WHERE w.figures ? 'active_seats';
