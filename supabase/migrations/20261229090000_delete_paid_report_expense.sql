CREATE OR REPLACE FUNCTION public.personnel_report_delete_paid_expense(p_claim uuid, p_revision integer, p_line integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  original public.employee_claims%ROWTYPE;
  saved public.employee_claims%ROWTYPE;
  remaining jsonb;
  expenses numeric;
  cutoff date;
  source_date date;
BEGIN
  IF auth.uid() IS NULL OR public.employee_claim_active() IS NOT TRUE
    OR public.app_can_access('personnel-report', 3) IS NOT TRUE
    OR public.app_can_access('payments', 3) IS NOT TRUE THEN
    RAISE EXCEPTION 'Нет доступа к удалению расходов' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(681237912);
  SELECT max(through_month) INTO cutoff FROM public.personnel_closings;
  SELECT * INTO original FROM public.employee_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND OR p_revision IS NULL OR original.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Заявка изменилась. Обновите отчёт.';
  END IF;
  IF original.state IS DISTINCT FROM 'paid' OR p_line IS NULL OR p_line < 0
    OR (original.lines->p_line->>'kind') IS DISTINCT FROM 'allowance' THEN
    RAISE EXCEPTION 'Выплаченный расход не найден.';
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
  remaining := original.lines - p_line;
  SELECT coalesce(sum((entry->>'amount')::numeric), 0) INTO expenses
  FROM jsonb_array_elements(remaining) AS item(entry) WHERE entry->>'kind' IN ('expense','allowance');
  UPDATE public.employee_claims
  SET lines = remaining, expense_amount = expenses, total = work_amount + expenses,
      revision = revision + 1, updated_at = clock_timestamp()
  WHERE id = p_claim RETURNING * INTO saved;
  INSERT INTO public.employee_claim_history(claim_id, actor_id, action, before_value, after_value)
  VALUES (p_claim, auth.uid(), 'delete_paid_expense', to_jsonb(original), to_jsonb(saved));
  RETURN saved.revision;
END;
$$;
REVOKE ALL ON FUNCTION public.personnel_report_delete_paid_expense(uuid,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_delete_paid_expense(uuid,integer,integer) TO authenticated;
