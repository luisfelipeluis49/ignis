-- M6 gate fixes.

-- The webhook now binds the connection to the company and the person its signed tags name. A
-- company's connection has no owner: there the person must be one of the company's. Not
-- necessarily still an admin, so that a later failed refresh is still recorded.
DROP FUNCTION ignis_integration_event(uuid, text, text);
CREATE FUNCTION ignis_integration_event(
  connection uuid, company uuid, person uuid, new_external_id text, new_status text)
  RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.integration_connections c
     SET status = new_status, external_id = coalesce(new_external_id, c.external_id),
         updated_at = now()
   WHERE c.id = connection AND c.company_id = company
     AND (c.owner_user_id = person
          OR (c.owner_user_id IS NULL
              AND EXISTS (SELECT 1 FROM public.users u
                           WHERE u.company_id = company AND u.id = person)));
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION ignis_integration_event(uuid, uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ignis_integration_event(uuid, uuid, uuid, text, text) TO ignis_app;

-- Only a person with a session in a meeting ends or reopens it.
DROP POLICY company_update ON meetings;
CREATE POLICY participant_update ON meetings FOR UPDATE TO ignis_app
  USING (company_id = current_setting('app.company_id')::uuid
         AND EXISTS (SELECT 1 FROM sessions s
                      WHERE s.company_id = meetings.company_id AND s.meeting_id = meetings.id
                        AND s.user_id = current_setting('app.user_id')::uuid))
  WITH CHECK (company_id = current_setting('app.company_id')::uuid);
