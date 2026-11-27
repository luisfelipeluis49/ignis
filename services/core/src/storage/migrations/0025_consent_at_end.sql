-- D-084: a person reads a meeting's shared transcript only if they had shared-transcript consent on
-- when the meeting ended. Opting in later applies to later meetings.

-- Every time a meeting ended. A meeting found again by its calendar key is reopened and ends again:
-- each line is judged by the first end after it was said, so that consenting before a later end
-- opens nothing of an earlier one.
CREATE TABLE meeting_ends (
  company_id uuid NOT NULL,
  meeting_id uuid NOT NULL,
  ended_at timestamptz NOT NULL,
  PRIMARY KEY (company_id, meeting_id, ended_at),
  FOREIGN KEY (company_id, meeting_id) REFERENCES meetings (company_id, id) ON DELETE CASCADE
);
ALTER TABLE meeting_ends ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting_ends FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON meeting_ends TO ignis_owner USING (true) WITH CHECK (true);
INSERT INTO meeting_ends (company_id, meeting_id, ended_at)
  SELECT company_id, id, ended_at FROM meetings WHERE ended_at IS NOT NULL;

CREATE FUNCTION meetings_keep_end() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.meeting_ends (company_id, meeting_id, ended_at)
    VALUES (NEW.company_id, NEW.id, NEW.ended_at) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER meetings_keep_end AFTER INSERT OR UPDATE OF ended_at ON meetings
  FOR EACH ROW WHEN (NEW.ended_at IS NOT NULL) EXECUTE FUNCTION meetings_keep_end();

-- Whether that person's consent was on when the sitting in which `spoken` was said ended. False
-- while it has not ended. A consent withdrawn later still counts here: reading also needs one now.
CREATE FUNCTION ignis_consented_at_end(
  company uuid, person uuid, meeting uuid, spoken timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.transcript_consents c,
      (SELECT min(e.ended_at) AS ended FROM public.meeting_ends e
        WHERE e.company_id = company AND e.meeting_id = meeting
          AND e.ended_at >= spoken - interval '5 seconds') s
     WHERE c.company_id = company AND c.user_id = person AND c.consented_at <= s.ended
       AND (c.withdrawn_at IS NULL OR c.withdrawn_at > s.ended))
$$;

-- Whether the scope's person may read what was said at that moment of that meeting: sharing now and
-- there (ignis_attended, 0017), and sharing when it ended.
CREATE FUNCTION ignis_readable(meeting uuid, spoken timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.ignis_attended(meeting) AND public.ignis_consented_at_end(
    current_setting('app.company_id')::uuid, current_setting('app.user_id')::uuid, meeting, spoken)
$$;

DROP POLICY read_shared ON shared_lines;
CREATE POLICY read_shared ON shared_lines FOR SELECT TO ignis_app USING (
  company_id = current_setting('app.company_id')::uuid AND expires_at > now()
  AND (user_id = current_setting('app.user_id')::uuid OR ignis_readable(meeting_id, at)));

-- The body of 0020, with only what may be read. Participants named are those who may read it too.
CREATE OR REPLACE FUNCTION ignis_my_meetings()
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
                       AND l.at <= coalesce(s.ended_at + interval '1 minute', 'infinity'))
        AND EXISTS (SELECT 1 FROM public.shared_lines l
                     WHERE l.company_id = u.company_id AND l.meeting_id = m.id
                       AND l.expires_at > now()
                       AND public.ignis_consented_at_end(u.company_id, u.id, m.id, l.at)))
  FROM public.meetings m
  WHERE m.company_id = current_setting('app.company_id')::uuid AND m.ended_at IS NOT NULL
    AND m.id IN (SELECT s.meeting_id FROM public.sessions s
                  WHERE s.company_id = current_setting('app.company_id')::uuid
                    AND s.user_id = current_setting('app.user_id')::uuid)
    AND EXISTS (SELECT 1 FROM public.shared_lines l
                 WHERE l.company_id = m.company_id AND l.meeting_id = m.id AND l.expires_at > now()
                   AND public.ignis_readable(m.id, l.at))
  ORDER BY m.started_at DESC, m.id DESC
$$;

-- The body of 0020, line by line.
CREATE OR REPLACE FUNCTION ignis_transcript(meeting uuid)
  RETURNS TABLE (segment_id uuid, user_id uuid, display_name text, body text, language text,
                 at timestamptz, expires_at timestamptz, spans jsonb, translations jsonb)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT l.segment_id, l.user_id, u.display_name, l.text, l.language, l.at, l.expires_at, l.spans,
    l.translations
  FROM public.shared_lines l
  JOIN public.meetings m ON m.company_id = l.company_id AND m.id = l.meeting_id
  LEFT JOIN public.users u ON u.company_id = l.company_id AND u.id = l.user_id
  WHERE l.company_id = current_setting('app.company_id')::uuid AND l.meeting_id = meeting
    AND l.expires_at > now() AND m.ended_at IS NOT NULL AND public.ignis_readable(meeting, l.at)
  ORDER BY l.at, l.segment_id
$$;

CREATE OR REPLACE FUNCTION ignis_cache_translation(
  meeting uuid, segment uuid, target text, translated text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.shared_lines l
     SET translations = l.translations || jsonb_build_object(target, translated)
   WHERE l.company_id = current_setting('app.company_id')::uuid AND l.meeting_id = meeting
     AND l.segment_id = segment AND l.user_id IS NOT NULL AND l.expires_at > now()
     AND target IN ('en', 'pt-BR') AND public.ignis_readable(meeting, l.at)
$$;

REVOKE ALL ON FUNCTION meetings_keep_end() FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_consented_at_end(uuid, uuid, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_readable(uuid, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_readable(uuid, timestamptz) TO ignis_app;
