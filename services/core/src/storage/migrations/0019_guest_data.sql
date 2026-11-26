-- D-080: a guest may export and delete their own data. The body of 0018 without its refusal of
-- guests: somebody else's data still needs an admin, which a guest never is.
CREATE OR REPLACE FUNCTION ignis_request_data_job(job uuid, subject uuid, wanted text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  company uuid := current_setting('app.company_id')::uuid;
  person uuid := current_setting('app.user_id')::uuid;
  waiting uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.company_id = company AND u.id = person AND u.status = 'active')
     OR (subject <> person AND (wanted <> 'delete' OR NOT public.ignis_is_admin()))
  THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Held, so that two requests do not both find nothing waiting.
  PERFORM 1 FROM public.users u WHERE u.company_id = company AND u.id = subject FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT j.id INTO waiting FROM public.data_jobs j
   WHERE j.company_id = company AND j.user_id = subject AND j.requested_by = person
     AND j.kind = wanted AND j.status = 'queued';
  IF FOUND THEN RETURN waiting; END IF;
  INSERT INTO public.data_jobs (company_id, id, user_id, requested_by, kind)
    VALUES (company, job, subject, person, wanted);
  RETURN job;
END $$;
