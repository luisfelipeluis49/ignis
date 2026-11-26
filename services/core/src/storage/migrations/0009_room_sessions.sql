-- Room meetings (AGENTS.md F15, D-061). M7. A device has no person, so the row policies of
-- meetings and sessions let it write nothing: these functions write its meeting and its session,
-- which name no person.

CREATE POLICY owner_all ON meetings TO ignis_owner USING (true) WITH CHECK (true);
CREATE POLICY owner_all ON sessions TO ignis_owner USING (true) WITH CHECK (true);

-- The meeting a device starts, under its room's profile. No row for a token that is no device's.
CREATE FUNCTION ignis_start_room_session(token bytea, session uuid, meeting uuid, pair text)
  RETURNS TABLE (profile text)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE who record; found_profile text;
BEGIN
  SELECT * INTO who FROM public.ignis_device(token);
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.profile INTO found_profile FROM public.rooms r WHERE r.id = who.room_id;
  INSERT INTO public.meetings (company_id, id, profile, language_pair)
    VALUES (who.company_id, meeting, found_profile, pair);
  INSERT INTO public.sessions (company_id, id, meeting_id, device_id, mode)
    VALUES (who.company_id, session, meeting, who.device_id, 'meeting');
  RETURN QUERY SELECT found_profile;
END $$;

-- Ends a device's session and its meeting. Only a device's: no person's session matches. Not by
-- token, because a revoked device's meeting must end too.
CREATE FUNCTION ignis_end_room_session(company uuid, session uuid, reason text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH gone AS (
    UPDATE public.sessions s SET ended_at = now(), stop_reason = reason
     WHERE s.company_id = company AND s.id = session AND s.user_id IS NULL
       AND s.device_id IS NOT NULL AND s.ended_at IS NULL
     RETURNING s.company_id, s.meeting_id
  )
  UPDATE public.meetings m SET ended_at = now()
    FROM gone WHERE m.company_id = gone.company_id AND m.id = gone.meeting_id
$$;

-- Whether a room device may still be connected: not revoked and still its room's.
CREATE FUNCTION ignis_room_device_active(device uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.devices d JOIN public.rooms r ON r.device_id = d.id
                  WHERE d.id = device AND d.revoked_at IS NULL)
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_start_room_session(bytea, uuid, uuid, text)',
    'ignis_end_room_session(uuid, uuid, text)', 'ignis_room_device_active(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
