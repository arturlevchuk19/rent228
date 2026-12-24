BEGIN;
-- One request per list instead of opening the personnel and work directories for each card.
CREATE FUNCTION public.accounting_event_list(p_events uuid[]) RETURNS TABLE(id uuid, details jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.app_can_access('payments', 1), false) THEN
    RAISE EXCEPTION 'Нет доступа' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT e.id, jsonb_build_object('people', fields->'people', 'transport', fields->'transport')
    FROM public.events e
    CROSS JOIN LATERAL (SELECT public.accounting_event_fields(e.project_details) AS fields) f
    WHERE e.id = ANY(p_events);
END;
$$;
REVOKE ALL ON FUNCTION public.accounting_event_list(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_event_list(uuid[]) TO authenticated;
COMMIT;
