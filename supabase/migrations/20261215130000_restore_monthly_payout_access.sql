BEGIN;
-- Keep active-account and personnel-report checks inside the existing RPC.
REVOKE EXECUTE ON FUNCTION public.personnel_report_payouts_for_month(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_payouts_for_month(date) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
