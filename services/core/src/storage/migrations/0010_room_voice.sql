-- Boardroom and interpreter mode in rooms (AGENTS.md 6.2, 7.9, D-058, D-059). M7.

-- A person's own sentence that named Ignis and was not understood. It is that sentence's row, so
-- the same person alone reads it and it expires and is deleted with it.
ALTER TABLE utterances ADD COLUMN unrecognised_command boolean NOT NULL DEFAULT false;

-- A device has no person, so it reads its room's settings with the meeting it starts.
DROP FUNCTION ignis_start_room_session(bytea, uuid, uuid, text);
CREATE FUNCTION ignis_start_room_session(token bytea, session uuid, meeting uuid, pair text)
  RETURNS TABLE (profile text, interpreter_allowed boolean, greeting_on boolean)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE who record; room record;
BEGIN
  SELECT * INTO who FROM public.ignis_device(token);
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.profile, r.interpreter_allowed, r.greeting_on INTO room
    FROM public.rooms r WHERE r.id = who.room_id;
  INSERT INTO public.meetings (company_id, id, profile, language_pair)
    VALUES (who.company_id, meeting, room.profile, pair);
  INSERT INTO public.sessions (company_id, id, meeting_id, device_id, mode)
    VALUES (who.company_id, session, meeting, who.device_id, 'meeting');
  RETURN QUERY SELECT room.profile, room.interpreter_allowed, room.greeting_on;
END $$;
REVOKE ALL ON FUNCTION ignis_start_room_session(bytea, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_start_room_session(bytea, uuid, uuid, text) TO ignis_app;
