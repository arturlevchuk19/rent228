BEGIN;

CREATE OR REPLACE FUNCTION public.personnel_payments_report(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE next_month date;
BEGIN
  IF NOT coalesce(public.app_can_access('personnel-report', 1), false) THEN
    RAISE EXCEPTION 'Нет доступа к отчёту по выплатам' USING ERRCODE = '42501';
  END IF;
  IF p_month IS NULL OR extract(day FROM p_month) <> 1 THEN
    RAISE EXCEPTION 'Выберите месяц' USING ERRCODE = '22023';
  END IF;
  next_month := (p_month + interval '1 month')::date;
  RETURN (
    WITH selected_events AS (
      SELECT e.id, coalesce(nullif(e.name, ''), e.event_type) AS name, e.event_date,
        nullif(btrim(v.name), '') AS venue,
        public.accounting_event_fields(e.project_details) AS details,
        coalesce((
          SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(e))
          WHERE key IN ('budget_payment_mode', 'budget_exchange_rate', 'budget_days', 'budget_totals_mode',
            'discount_enabled', 'discount_percent', 'discount2_enabled', 'discount2_percent',
            'budget_dynamic_coefficients', 'budget_coefficient_groups')
        ), '{}'::jsonb) AS settings
      FROM public.events e
      LEFT JOIN public.venues v ON v.id = e.venue_id
      WHERE e.event_date >= p_month::text AND e.event_date < next_month::text
        AND e.event_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
        AND e.status = 'Выполнено'
    )
    SELECT jsonb_build_object(
      'driver_rate', coalesce((SELECT s.driver_rate FROM public.employee_claim_settings s WHERE s.id), 0.25),
      'events', coalesce((
        SELECT jsonb_agg(to_jsonb(e) || jsonb_build_object(
          'budgets', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', b.id, 'is_primary', b.is_primary, 'settings', b.settings - ARRAY['budget_note','sticky_notes'],
              'budget_personnel_delivery_markup', b.budget_personnel_delivery_markup)
              ORDER BY b.is_primary DESC, b.sort_order, b.created_at, b.id)
            FROM public.event_budgets b WHERE b.event_id = e.id
          ), '[]'::jsonb),
          'items', coalesce((
            SELECT jsonb_agg(jsonb_build_object(
              'id', i.id, 'budget_id', i.budget_id, 'price', i.price, 'quantity', i.quantity,
              'item_type', i.item_type, 'name', i.name, 'work_item_id', i.work_item_id,
              'work_item', jsonb_build_object('name', w.name),
              'equipment', jsonb_build_object('category', eq.category),
              'multi_day_rate_override', i.multi_day_rate_override,
              'is_extra', coalesce(i.is_extra, false) OR coalesce(c.description = '__extra_service__', false)
            ) ORDER BY i.sort_order, i.id)
            FROM public.budget_items i
            LEFT JOIN public.work_items w ON w.id = i.work_item_id
            LEFT JOIN public.equipment_items eq ON eq.id = i.equipment_id
            LEFT JOIN public.categories c ON c.id = i.category_id
            WHERE i.event_id = e.id AND i.parent_budget_item_id IS NULL
          ), '[]'::jsonb)
        ) ORDER BY e.event_date, e.id) FROM selected_events e
      ), '[]'::jsonb),
      'claims', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', a.id, 'personnel_id', a.personnel_id, 'employee_name', a.employee_name,
          'event_id', a.event_id, 'state', a.state, 'revision', a.revision,
          'date', (coalesce(a.approved_at, a.submitted_at, a.created_at) AT TIME ZONE 'Europe/Minsk')::date,
          'lines', coalesce((
            SELECT jsonb_agg((line - ARRAY['receipt_path', 'description']) || CASE
              WHEN line->>'kind' IN ('expense','allowance') THEN jsonb_build_object('description', line->>'description')
              ELSE '{}'::jsonb END ORDER BY ord)
            FROM jsonb_array_elements(a.lines) WITH ORDINALITY l(line, ord)
          ), '[]'::jsonb)
        ) ORDER BY a.id)
        FROM public.employee_claims a
        WHERE a.state IN ('approved', 'paid') AND (
          a.event_id IN (SELECT id FROM selected_events)
          OR (a.event_id IS NULL AND (
            (coalesce(a.approved_at, a.submitted_at, a.created_at) AT TIME ZONE 'Europe/Minsk')::date >= p_month
            AND (coalesce(a.approved_at, a.submitted_at, a.created_at) AT TIME ZONE 'Europe/Minsk')::date < next_month
            OR EXISTS (
              SELECT 1 FROM jsonb_array_elements(a.lines) AS l(line)
              WHERE line->>'kind' = 'warehouse'
                AND left(line->>'starts_at', 10) >= (p_month - 1)::text
                AND left(line->>'starts_at', 10) <= next_month::text
            )
          ))
        )
      ), '[]'::jsonb)
    )
  );
END;
$$;

CREATE FUNCTION public.personnel_report_update_expense(p_claim uuid, p_revision integer, p_line integer, p_amount numeric, p_description text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  original public.employee_claims%ROWTYPE;
  saved public.employee_claims%ROWTYPE;
  expense_line jsonb;
  updated_lines jsonb;
  expense_total numeric;
BEGIN
  IF NOT public.employee_claim_active()
    OR NOT coalesce(public.app_can_access('personnel-report', 2), false)
    OR NOT coalesce(public.app_can_access('payments', 2), false) THEN
    RAISE EXCEPTION 'Нет доступа к изменению расходов' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO original FROM public.employee_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND OR original.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Заявка изменилась. Обновите отчёт.';
  END IF;
  IF original.state <> 'approved' THEN
    RAISE EXCEPTION 'Изменить можно только утверждённый и ещё не выплаченный расход.';
  END IF;
  expense_line := original.lines->p_line;
  IF p_line IS NULL OR p_line < 0 OR coalesce(expense_line->>'kind', '') NOT IN ('expense', 'allowance') THEN
    RAISE EXCEPTION 'Расход не найден.';
  END IF;
  IF p_amount IS NULL OR NOT (p_amount > 0 AND p_amount <= 10000000) OR p_amount <> round(p_amount,2)
    OR nullif(btrim(p_description), '') IS NULL OR length(btrim(p_description)) > 2000 THEN
    RAISE EXCEPTION 'Проверьте назначение и сумму расхода.';
  END IF;

  updated_lines := jsonb_set(original.lines, ARRAY[p_line::text],
    expense_line || jsonb_build_object('amount', p_amount, 'description', btrim(p_description)));
  SELECT coalesce(sum((entry->>'amount')::numeric), 0) INTO expense_total
  FROM jsonb_array_elements(updated_lines) AS item(entry) WHERE entry->>'kind' IN ('expense', 'allowance');
  UPDATE public.employee_claims
  SET lines = updated_lines, expense_amount = expense_total, total = work_amount + expense_total,
      revision = revision + 1, updated_at = clock_timestamp()
  WHERE id = p_claim RETURNING * INTO saved;
  INSERT INTO public.employee_claim_history(claim_id, actor_id, action, before_value, after_value)
  VALUES (p_claim, auth.uid(), 'report_expense', to_jsonb(original), to_jsonb(saved));
  RETURN saved.revision;
END;
$$;

REVOKE ALL ON FUNCTION public.personnel_report_update_expense(uuid,integer,integer,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_update_expense(uuid,integer,integer,numeric,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
