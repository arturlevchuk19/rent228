CREATE OR REPLACE FUNCTION public.employee_claim_cancel_expense_payment(p_claim uuid, p_revision integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  original public.employee_claims%ROWTYPE;
  saved public.employee_claims%ROWTYPE;
  previous_note text;
  cutoff date;
  source_date date;
BEGIN
  IF auth.uid() IS NULL OR public.employee_claim_active() IS NOT TRUE
    OR public.app_can_access('payments', 3) IS NOT TRUE THEN
    RAISE EXCEPTION 'Нет доступа к отмене выплаты' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(681237912);
  SELECT max(through_month) INTO cutoff FROM public.personnel_closings;
  SELECT * INTO original FROM public.employee_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND OR p_revision IS NULL OR original.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Заявка изменилась. Обновите отчёт.';
  END IF;
  IF original.state IS DISTINCT FROM 'paid' OR original.total <= 0
    OR jsonb_array_length(original.lines) = 0 OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(original.lines) AS item(entry)
      WHERE coalesce(entry->>'kind','') NOT IN ('allowance','expense')
    ) THEN
    RAISE EXCEPTION 'Отменить выплату можно только по заявке на расходы.';
  END IF;
  IF (original.paid_at AT TIME ZONE 'Europe/Minsk')::date < cutoff + interval '1 month' THEN
    RAISE EXCEPTION 'Период выплаты закрыт';
  END IF;
  IF original.event_id IS NOT NULL THEN
    SELECT event_date::date INTO source_date FROM public.events
    WHERE id = original.event_id AND status = 'Выполнено' FOR SHARE;
  ELSE
    source_date := (coalesce(original.approved_at, original.submitted_at, original.created_at) AT TIME ZONE 'Europe/Minsk')::date;
  END IF;
  IF source_date IS NULL OR source_date < cutoff + interval '1 month' THEN
    RAISE EXCEPTION 'Период закрыт или мероприятие недоступно';
  END IF;
  SELECT before_value->>'review_note' INTO previous_note
  FROM public.employee_claim_history WHERE claim_id = p_claim AND action = 'pay'
  ORDER BY created_at DESC LIMIT 1;
  UPDATE public.employee_claims
  SET state = 'approved', paid_at = NULL, review_note = coalesce(previous_note, ''),
      revision = revision + 1, updated_at = clock_timestamp()
  WHERE id = p_claim RETURNING * INTO saved;
  INSERT INTO public.employee_claim_history(claim_id, actor_id, action, before_value, after_value)
  VALUES (p_claim, auth.uid(), 'cancel_expense_payment', to_jsonb(original), to_jsonb(saved));
  RETURN saved.revision;
END;
$$;
REVOKE ALL ON FUNCTION public.employee_claim_cancel_expense_payment(uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.employee_claim_cancel_expense_payment(uuid,integer) TO authenticated;
