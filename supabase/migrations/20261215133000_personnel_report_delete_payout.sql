BEGIN;

CREATE FUNCTION public.personnel_report_delete_payout(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.employee_claim_active() OR NOT coalesce(public.app_can_access('personnel-report', 2), false)
    OR NOT coalesce(public.app_can_access('payments', 2), false) THEN
    RAISE EXCEPTION 'Нет доступа к выплатам' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.personnel_report_payouts WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Выплата не найдена';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.personnel_report_delete_payout(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_delete_payout(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
