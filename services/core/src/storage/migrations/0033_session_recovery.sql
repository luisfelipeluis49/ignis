-- Orphaned meeting session recovery (Issue #25): ids and start time only, never user text.
-- Allows the workers (running as ignis_app under FORCE row-level security) to discover crashed
-- meeting sessions and close meetings that have no remaining open sessions.

CREATE FUNCTION ignis_orphaned_sessions(stale_before timestamptz)
  RETURNS TABLE (
    company_id uuid,
    user_id uuid,
    session_id uuid,
    meeting_id uuid,
    started_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT s.company_id, s.user_id, s.id AS session_id, s.meeting_id, s.started_at
    FROM public.sessions s
   WHERE s.mode = 'meeting'
     AND s.ended_at IS NULL
     AND s.user_id IS NOT NULL
     AND s.started_at <= stale_before
   ORDER BY s.started_at, s.id
   LIMIT 500
$$;

-- Ends a meeting only when the caller's scope had a session in it and no open sessions remain.
CREATE FUNCTION ignis_close_orphaned_meeting(meeting uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.meetings m
     SET ended_at = now()
   WHERE m.company_id = current_setting('app.company_id')::uuid
     AND m.id = meeting
     AND m.ended_at IS NULL
     AND EXISTS (
       SELECT 1 FROM public.sessions s
        WHERE s.company_id = m.company_id
          AND s.meeting_id = m.id
          AND s.user_id = current_setting('app.user_id')::uuid
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.sessions s
        WHERE s.company_id = m.company_id
          AND s.meeting_id = m.id
          AND s.ended_at IS NULL
     )
$$;

REVOKE ALL ON FUNCTION ignis_orphaned_sessions(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION ignis_close_orphaned_meeting(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_orphaned_sessions(timestamptz) TO ignis_app;
GRANT EXECUTE ON FUNCTION ignis_close_orphaned_meeting(uuid) TO ignis_app;
