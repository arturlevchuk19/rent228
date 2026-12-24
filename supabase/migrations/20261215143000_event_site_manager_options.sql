-- Event viewers may lack access to the full personnel directory.
CREATE OR REPLACE FUNCTION public.event_site_manager_options()
RETURNS TABLE(id uuid, label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, coalesce(nullif(btrim(p.full_name), ''), u.email)::text AS label
  FROM public.users u
  LEFT JOIN public.personnel p ON p.account_user_id = u.id
  WHERE u.status = 'active' AND public.app_can_access('events', 1)
  ORDER BY label, u.id
$$;

REVOKE ALL ON FUNCTION public.event_site_manager_options() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_site_manager_options() TO authenticated;
