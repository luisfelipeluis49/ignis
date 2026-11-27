-- D-090: session, meeting, attendance and listener-help records go 12 months after the session
-- ends, and devices unused for 12 months. Word cards (learning_events), their moments and states
-- have no foreign key to any of these and live as long as the account. The team view's weekly
-- counts name nobody and are not touched. recognised_lines stay: they are how withdrawing voice
-- consent finds word moments of any age (D-065).

ALTER TABLE devices ADD created_at timestamptz NOT NULL DEFAULT now();

-- The owner had no way to listener-help rows but one company at a time while forgetting (0013).
CREATE POLICY old_records ON listener_help_usage TO ignis_owner
  USING (month <= (now() - interval '12 months')::date);

CREATE FUNCTION ignis_purge_old_records() RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cutoff timestamptz := now() - interval '12 months';
  gone record;
BEGIN
  -- A session that never ended (a crash) counts from its start.
  DELETE FROM public.sessions s WHERE coalesce(s.ended_at, s.started_at) <= cutoff;
  -- With its ends (0025). Shared lines are long expired by then; one still there keeps the row.
  DELETE FROM public.meetings m
   WHERE coalesce(m.ended_at, m.started_at) <= cutoff
     AND NOT EXISTS (SELECT 1 FROM public.sessions s
                      WHERE s.company_id = m.company_id AND s.meeting_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.shared_lines l
                      WHERE l.company_id = m.company_id AND l.meeting_id = m.id);
  -- Time counted by calendar month: the month goes once its first day is 12 months back.
  DELETE FROM public.listener_help_usage u WHERE u.month <= cutoff::date;
  -- Not seen (a room device asks for a token every 12 hours at least) and in no session kept. A
  -- paired room device is unpaired first: its unit needs a new pairing code.
  FOR gone IN
    SELECT d.id FROM public.devices d
     WHERE coalesce(d.last_seen_at, d.created_at) <= cutoff
       AND NOT EXISTS (SELECT 1 FROM public.sessions s
                        WHERE s.company_id = d.company_id AND s.device_id = d.id)
  LOOP
    PERFORM public.ignis_unpair(gone.id);
    DELETE FROM public.devices d WHERE d.id = gone.id;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION ignis_purge_old_records() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_purge_old_records() TO ignis_app;
