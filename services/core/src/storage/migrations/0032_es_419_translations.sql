-- Allow es-419 cached translations on shared transcript lines (issue #88 / D-119).

CREATE OR REPLACE FUNCTION ignis_cache_translation(
  meeting uuid, segment uuid, target text, translated text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.shared_lines l
     SET translations = l.translations || jsonb_build_object(target, translated)
   WHERE l.company_id = current_setting('app.company_id')::uuid AND l.meeting_id = meeting
     AND l.segment_id = segment AND l.user_id IS NOT NULL AND l.expires_at > now()
     AND target IN ('en', 'pt-BR', 'es-419') AND public.ignis_readable(meeting, l.at)
$$;
