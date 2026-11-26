-- Reading the shared transcript on the web (D-016, D-070, D-071, D-078). M8.
-- Hover spans and cached translations live on the line's own row, so that withdrawing, deleting,
-- forgetting and expiry take them with it (D-018). A marker has neither.

ALTER TABLE shared_lines
  ADD spans jsonb NOT NULL DEFAULT '[]',
  ADD translations jsonb NOT NULL DEFAULT '{}',
  ADD CHECK (user_id IS NOT NULL OR (spans = '[]' AND translations = '{}'));

-- The body of 0017, and the line's spans.
DROP FUNCTION ignis_share_line(uuid, uuid, uuid, text, timestamptz, text, integer, text);
CREATE FUNCTION ignis_share_line(
  meeting uuid, session uuid, segment uuid, spoken_language text, spoken timestamptz, body text,
  days integer, version text, line_spans jsonb DEFAULT '[]') RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
BEGIN
  IF days <= 0 OR NOT EXISTS (SELECT 1 FROM public.sessions s
       WHERE s.company_id = company AND s.id = session AND s.meeting_id = meeting
         AND s.user_id = person AND s.mode = 'meeting')
  THEN RETURN 'none'; END IF;
  -- Held, so that a withdrawal waits and then finds this line. Nothing said before consenting.
  PERFORM 1 FROM public.transcript_consents c
    WHERE c.company_id = company AND c.user_id = person AND c.withdrawn_at IS NULL
      AND c.text_version = version AND spoken >= c.consented_at - interval '5 seconds'
    FOR SHARE;
  IF FOUND AND body <> '' THEN
    INSERT INTO public.shared_lines (company_id, meeting_id, segment_id, user_id, session_id,
        text, language, at, expires_at, spans)
      VALUES (company, meeting, segment, person, session, body, spoken_language, spoken,
        spoken + make_interval(days => least(days, 30)), line_spans)
      ON CONFLICT DO NOTHING;
    RETURN 'line';
  END IF;
  IF public.ignis_mark_spoken(company, meeting, segment, spoken_language, spoken, days)
  THEN RETURN 'marker'; END IF;
  RETURN 'none';
END $$;

-- The meetings the scope's person may read, once over (D-070, D-071). The participants named are
-- those who share now and attended: the rule of ignis_attended, asked of each of them.
CREATE FUNCTION ignis_my_meetings()
  RETURNS TABLE (meeting_id uuid, started_at timestamptz, ended_at timestamptz, participants jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id, m.started_at, m.ended_at,
    (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'display_name', u.display_name)
                               ORDER BY u.display_name, u.id), '[]')
       FROM public.users u
      WHERE u.company_id = m.company_id AND u.status = 'active'
        AND EXISTS (SELECT 1 FROM public.transcript_consents c
                     WHERE c.company_id = u.company_id AND c.user_id = u.id
                       AND c.withdrawn_at IS NULL)
        AND EXISTS (SELECT 1 FROM public.sessions s
                      JOIN public.shared_lines l
                        ON l.company_id = s.company_id AND l.meeting_id = s.meeting_id
                     WHERE s.company_id = u.company_id AND s.user_id = u.id
                       AND s.meeting_id = m.id AND s.mode = 'meeting' AND l.expires_at > now()
                       AND l.at >= s.started_at - interval '1 minute'
                       AND l.at <= coalesce(s.ended_at + interval '1 minute', 'infinity')))
  FROM public.meetings m
  WHERE m.company_id = current_setting('app.company_id')::uuid AND m.ended_at IS NOT NULL
    AND m.id IN (SELECT s.meeting_id FROM public.sessions s
                  WHERE s.company_id = current_setting('app.company_id')::uuid
                    AND s.user_id = current_setting('app.user_id')::uuid)
    AND EXISTS (SELECT 1 FROM public.shared_lines l
                 WHERE l.company_id = m.company_id AND l.meeting_id = m.id AND l.expires_at > now())
    AND public.ignis_attended(m.id)
  ORDER BY m.started_at DESC, m.id DESC
$$;

-- A finished meeting's lines, for somebody who may read it; no row otherwise.
CREATE FUNCTION ignis_transcript(meeting uuid)
  RETURNS TABLE (segment_id uuid, user_id uuid, display_name text, body text, language text,
                 at timestamptz, expires_at timestamptz, spans jsonb, translations jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.segment_id, l.user_id, u.display_name, l.text, l.language, l.at, l.expires_at, l.spans,
    l.translations
  FROM public.shared_lines l
  JOIN public.meetings m ON m.company_id = l.company_id AND m.id = l.meeting_id
  LEFT JOIN public.users u ON u.company_id = l.company_id AND u.id = l.user_id
  WHERE l.company_id = current_setting('app.company_id')::uuid AND l.meeting_id = meeting
    AND l.expires_at > now() AND m.ended_at IS NOT NULL AND public.ignis_attended(meeting)
  ORDER BY l.at, l.segment_id
$$;

-- Keeps a translation with its line, for as long as the line. Nothing when the line has gone.
CREATE FUNCTION ignis_cache_translation(meeting uuid, segment uuid, target text, translated text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.shared_lines l
     SET translations = l.translations || jsonb_build_object(target, translated)
   WHERE l.company_id = current_setting('app.company_id')::uuid AND l.meeting_id = meeting
     AND l.segment_id = segment AND l.user_id IS NOT NULL AND l.expires_at > now()
     AND target IN ('en', 'pt-BR') AND public.ignis_attended(meeting)
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY[
    'ignis_share_line(uuid, uuid, uuid, text, timestamptz, text, integer, text, jsonb)',
    'ignis_my_meetings()', 'ignis_transcript(uuid)',
    'ignis_cache_translation(uuid, uuid, text, text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
