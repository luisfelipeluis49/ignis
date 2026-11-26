-- An export file must not outlive its job's row (D-066, D-073, D-078). Closing a guest account
-- deletes the person, and their jobs with them by cascade: the stale-export sweep then no longer
-- knew of the file. Whatever deletes an export job not yet swept now leaves its ids here, with no
-- foreign key, until the workers have deleted the file. Ids only.

CREATE TABLE orphaned_exports (
  company_id uuid NOT NULL,
  job_id uuid PRIMARY KEY,
  orphaned_at timestamptz NOT NULL DEFAULT now(),
  tried_at timestamptz
);
ALTER TABLE orphaned_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE orphaned_exports FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_all ON orphaned_exports TO ignis_owner USING (true) WITH CHECK (true);

CREATE FUNCTION data_jobs_keep_orphan() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.orphaned_exports (company_id, job_id) VALUES (OLD.company_id, OLD.id)
    ON CONFLICT (job_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER keep_orphan AFTER DELETE ON data_jobs
  FOR EACH ROW WHEN (OLD.kind = 'export' AND NOT OLD.swept)
  EXECUTE FUNCTION data_jobs_keep_orphan();

-- For the workers, across companies: files to delete now, the longest untried first. One tried is
-- not given again for a minute.
CREATE FUNCTION ignis_orphaned_exports() RETURNS TABLE (company_id uuid, job_id uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.orphaned_exports o SET tried_at = now()
   WHERE o.job_id IN (
     SELECT n.job_id FROM public.orphaned_exports n
      WHERE n.tried_at IS NULL OR n.tried_at <= now() - interval '1 minute'
      ORDER BY n.tried_at NULLS FIRST LIMIT 100 FOR UPDATE SKIP LOCKED)
  RETURNING o.company_id, o.job_id
$$;

-- The file was deleted. The row stays for an hour all the same, and the file is deleted again:
-- an export that was running when its job went may still write it (a claim lasts ten minutes).
CREATE FUNCTION ignis_orphan_deleted(job uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  DELETE FROM public.orphaned_exports o
   WHERE o.job_id = job AND o.orphaned_at <= now() - interval '1 hour'
$$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['ignis_orphaned_exports()', 'ignis_orphan_deleted(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO ignis_app', name);
  END LOOP;
END $$;
