CREATE OR REPLACE FUNCTION public.app_can_edit_main_specification(p_event uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.app_can_access('specifications', 2) AND EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.status = 'active'
      AND (u.role IN ('superuser', 'admin', 'clerk') OR (u.role = 'foreman' AND EXISTS (
        SELECT 1 FROM public.events e WHERE e.id = p_event AND e.site_manager_id = u.id))));
$$;

CREATE OR REPLACE FUNCTION public.app_can_view_specification_logs(p_event uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.app_can_access('specifications', 1) AND EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.status = 'active'
      AND (u.role IN ('superuser', 'admin', 'clerk') OR (u.role = 'foreman' AND EXISTS (
        SELECT 1 FROM public.events e WHERE e.id = p_event AND e.site_manager_id = u.id))));
$$;

UPDATE public.app_roles SET permissions = permissions || '{"specifications":3}'::jsonb, updated_at = now()
WHERE key = 'clerk' AND permissions->>'specifications' IS DISTINCT FROM '3';
