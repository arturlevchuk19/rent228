BEGIN;

CREATE TABLE public.personnel_report_payouts (
  id uuid PRIMARY KEY,
  personnel_id uuid NOT NULL REFERENCES public.personnel(id),
  period_date date NOT NULL,
  channel text NOT NULL CHECK (channel IN ('cash', 'card')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  paid_by uuid REFERENCES public.users(id)
);
CREATE INDEX personnel_report_payouts_period ON public.personnel_report_payouts(period_date);
ALTER TABLE public.personnel_report_payouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personnel_report_payouts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.personnel_report_payouts_for_month(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.employee_claim_active() OR NOT coalesce(public.app_can_access('personnel-report', 1), false) THEN
    RAISE EXCEPTION 'Нет доступа к отчёту' USING ERRCODE = '42501';
  END IF;
  IF p_month IS NULL OR extract(day FROM p_month) <> 1 THEN RAISE EXCEPTION 'Выберите месяц'; END IF;
  RETURN jsonb_build_object(
    'personnel', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) ORDER BY p.full_name), '[]'::jsonb) FROM public.personnel p),
    'payouts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'personnel_id', p.personnel_id,
      'date', p.period_date, 'channel', p.channel, 'amount', p.amount, 'paid_at', p.paid_at)
      ORDER BY p.period_date DESC, p.created_at DESC, p.id), '[]'::jsonb)
      FROM public.personnel_report_payouts p
      WHERE p.period_date >= p_month AND p.period_date < (p_month + interval '1 month')::date)
  );
END;
$$;

CREATE FUNCTION public.personnel_report_schedule_payout(p_id uuid, p_personnel uuid, p_date date, p_channel text, p_amount numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.employee_claim_active() OR NOT coalesce(public.app_can_access('personnel-report', 2), false)
    OR NOT coalesce(public.app_can_access('payments', 2), false) THEN
    RAISE EXCEPTION 'Нет доступа к выплатам' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_personnel IS NULL OR p_date IS NULL OR NOT isfinite(p_date)
    OR p_channel IS NULL OR p_channel NOT IN ('cash', 'card') OR p_amount IS NULL
    OR NOT (p_amount > 0 AND p_amount <= 10000000) OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Проверьте сотрудника, дату, способ и сумму выплаты';
  END IF;
  INSERT INTO public.personnel_report_payouts(id, personnel_id, period_date, channel, amount, created_by)
  VALUES (p_id, p_personnel, p_date, p_channel, p_amount, auth.uid())
  ON CONFLICT (id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.personnel_report_payouts WHERE id = p_id AND personnel_id = p_personnel
    AND period_date = p_date AND channel = p_channel AND amount = p_amount AND created_by = auth.uid()) THEN
    RAISE EXCEPTION 'Выплата уже сохранена с другими параметрами. Обновите список.';
  END IF;
END;
$$;

CREATE FUNCTION public.personnel_report_mark_payout_paid(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.employee_claim_active() OR NOT coalesce(public.app_can_access('personnel-report', 2), false)
    OR NOT coalesce(public.app_can_access('payments', 2), false) THEN
    RAISE EXCEPTION 'Нет доступа к выплатам' USING ERRCODE = '42501';
  END IF;
  UPDATE public.personnel_report_payouts SET paid_at = now(), paid_by = auth.uid() WHERE id = p_id AND paid_at IS NULL;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.personnel_report_payouts WHERE id = p_id) THEN
    RAISE EXCEPTION 'Выплата не найдена';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.personnel_report_payouts_for_month(date),
  public.personnel_report_schedule_payout(uuid,uuid,date,text,numeric), public.personnel_report_mark_payout_paid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_payouts_for_month(date),
  public.personnel_report_schedule_payout(uuid,uuid,date,text,numeric), public.personnel_report_mark_payout_paid(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
