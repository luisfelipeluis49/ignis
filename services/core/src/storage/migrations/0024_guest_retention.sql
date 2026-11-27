-- A guest's sentences, and any card for them, are kept at most 30 days (D-015): what was written
-- under a longer company setting is cut. A shorter expiry stays. New rows are capped when written.
DO $$
DECLARE company uuid;
BEGIN
  FOR company IN SELECT DISTINCT u.company_id FROM public.users u WHERE u.role = 'guest' LOOP
    -- Without this the owner sees expired rows only, and the updates would silently do nothing.
    PERFORM set_config('ignis.forget', company::text, true);
    UPDATE public.utterances t SET expires_at = t.ended_at + interval '30 days'
      FROM public.users u
     WHERE t.company_id = company AND u.company_id = company AND u.id = t.user_id
       AND u.role = 'guest' AND t.expires_at > t.ended_at + interval '30 days';
    UPDATE public.interventions t SET expires_at = t.created_at + interval '30 days'
      FROM public.users u
     WHERE t.company_id = company AND u.company_id = company AND u.id = t.target_user_id
       AND u.role = 'guest' AND t.expires_at > t.created_at + interval '30 days';
    PERFORM set_config('ignis.forget', '', true);
  END LOOP;
END $$;
