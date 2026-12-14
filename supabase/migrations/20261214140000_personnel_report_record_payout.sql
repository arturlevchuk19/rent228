BEGIN;

CREATE FUNCTION public.personnel_report_record_payout(
  p_id uuid, p_personnel uuid, p_date date, p_channel text, p_amount numeric
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM public.personnel_report_schedule_payout(p_id, p_personnel, p_date, p_channel, p_amount);
  PERFORM public.personnel_report_mark_payout_paid(p_id);
END;
$$;

REVOKE ALL ON FUNCTION public.personnel_report_record_payout(uuid,uuid,date,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_record_payout(uuid,uuid,date,text,numeric) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
