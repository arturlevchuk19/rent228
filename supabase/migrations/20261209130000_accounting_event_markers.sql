BEGIN;

CREATE TABLE public.accounting_event_markers (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  color text NOT NULL CHECK (color IN ('#fef08a', '#fdba74', '#ef4444', '#86efac', '#7dd3fc', '#c4b5fd'))
);
ALTER TABLE public.accounting_event_markers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.accounting_event_markers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.accounting_event_markers TO authenticated;

CREATE POLICY accounting_event_markers_read ON public.accounting_event_markers
  FOR SELECT TO authenticated USING (public.app_can_access('payments', 1));
CREATE POLICY accounting_event_markers_insert ON public.accounting_event_markers
  FOR INSERT TO authenticated WITH CHECK (public.app_can_access('payments', 2));
CREATE POLICY accounting_event_markers_update ON public.accounting_event_markers
  FOR UPDATE TO authenticated USING (public.app_can_access('payments', 2))
  WITH CHECK (public.app_can_access('payments', 2));
CREATE POLICY accounting_event_markers_delete ON public.accounting_event_markers
  FOR DELETE TO authenticated USING (public.app_can_access('payments', 2));

CREATE OR REPLACE FUNCTION public.employee_claim_bootstrap() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE own public.personnel; result jsonb;
BEGIN
 IF NOT public.employee_claim_active() THEN RAISE EXCEPTION 'Нет доступа' USING ERRCODE='42501'; END IF;
 SELECT * INTO own FROM public.personnel WHERE account_user_id=auth.uid();
 SELECT jsonb_build_object('personnel',CASE WHEN own.id IS NULL THEN NULL ELSE jsonb_build_object('id',own.id,'full_name',own.full_name,'installation_rate',own.installation_rate,'warehouse_rate',own.warehouse_rate,'warehouse_work_rate',own.warehouse_work_rate) END,
 'settings',(SELECT to_jsonb(s) FROM public.employee_claim_settings s),
 'people',CASE WHEN public.app_can_access('payments',2) THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'full_name',p.full_name,'account_user_id',p.account_user_id,'employment_type',p.employment_type,'installation_rate',p.installation_rate,'warehouse_rate',p.warehouse_rate,'warehouse_work_rate',p.warehouse_work_rate) ORDER BY p.full_name),'[]') FROM public.personnel p) ELSE '[]' END,
 'events',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',coalesce(nullif(e.name,''),e.event_type),'status',e.status,'venue',v.name,'accounting_marker_color',CASE WHEN public.app_can_access('payments',1) THEN m.color END,'event_date',e.event_date,'event_end_date',e.event_end_date,'deadline',public.employee_claim_deadline(e.event_date,e.event_end_date)) ORDER BY e.event_date DESC),'[]') FROM public.events e LEFT JOIN public.venues v ON v.id=e.venue_id LEFT JOIN public.accounting_event_markers m ON m.event_id=e.id),
 'assignments',public.event_work_assignments(false),
 'today',(clock_timestamp() AT TIME ZONE 'Europe/Minsk')::date) INTO result;
 RETURN result;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
