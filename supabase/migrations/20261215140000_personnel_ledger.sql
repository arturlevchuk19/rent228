BEGIN;
ALTER TABLE public.personnel_report_payouts
  ADD COLUMN actual_date date,
  ADD COLUMN advance boolean NOT NULL DEFAULT false,
  ADD COLUMN shifted numeric(14,2) NOT NULL DEFAULT 0 CHECK (shifted BETWEEN 0 AND amount),
  ADD COLUMN void_at timestamptz, ADD COLUMN void_by uuid;
UPDATE public.personnel_report_payouts SET actual_date=(paid_at AT TIME ZONE 'Europe/Minsk')::date WHERE paid_at IS NOT NULL;

CREATE TABLE public.personnel_movements (
  id uuid PRIMARY KEY, personnel_id uuid NOT NULL REFERENCES public.personnel(id),
  period_date date NOT NULL, kind text NOT NULL,
  cash numeric(14,2) NOT NULL, card numeric(14,2) NOT NULL, note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL,
  void_at timestamptz, void_by uuid,
  CHECK (CASE kind
    WHEN 'opening' THEN extract(day FROM period_date)=1
    WHEN 'transfer' THEN cash=-card AND cash<>0
    WHEN 'adjust' THEN length(btrim(note))>0 AND (cash<>0 OR card<>0)
    WHEN 'refund' THEN cash>=0 AND card>=0 AND cash+card>0
    ELSE false END)
);
CREATE UNIQUE INDEX personnel_one_opening ON public.personnel_movements(personnel_id)
  WHERE kind='opening' AND void_at IS NULL;
CREATE TABLE public.personnel_closings (
  through_month date PRIMARY KEY, reports jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL
);
ALTER TABLE public.personnel_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personnel_closings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personnel_movements, public.personnel_closings FROM PUBLIC, anon, authenticated;
-- All writes now pass through the same period lock and retain the original record.
REVOKE EXECUTE ON FUNCTION public.personnel_report_record_payout(uuid,uuid,date,text,numeric),
 public.personnel_report_schedule_payout(uuid,uuid,date,text,numeric),
 public.personnel_report_mark_payout_paid(uuid), public.personnel_report_delete_payout(uuid),
 public.personnel_report_payouts_for_month(date) FROM authenticated, PUBLIC, anon;

CREATE FUNCTION public.personnel_ledger(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cutoff date;
  until_date date := p_month + interval '1 month';
  reports jsonb;
BEGIN
  IF NOT coalesce(public.employee_claim_active() AND public.app_can_access('personnel-report',1),false)
    THEN RAISE EXCEPTION 'Нет доступа к отчёту'; END IF;
  IF p_month IS NULL OR NOT isfinite(p_month) OR extract(day FROM p_month)<>1 THEN RAISE EXCEPTION 'Выберите месяц'; END IF;
  SELECT max(through_month) INTO cutoff FROM public.personnel_closings;
  -- Keep the same month boundaries and accrual rules as the existing report.
  WITH dates AS (
    SELECT left(event_date,7) AS ym FROM public.events WHERE status='Выполнено'
      AND event_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-'
    UNION SELECT to_char(coalesce(approved_at,submitted_at,created_at) AT TIME ZONE 'Europe/Minsk','YYYY-MM')
      FROM public.employee_claims WHERE event_id IS NULL AND state IN ('approved','paid')
    UNION SELECT to_char(left(l->>'starts_at',10)::date + delta,'YYYY-MM')
      FROM public.employee_claims a CROSS JOIN LATERAL jsonb_array_elements(a.lines) l
      CROSS JOIN generate_series(-1,1) delta
      WHERE a.event_id IS NULL AND a.state IN ('approved','paid') AND l->>'kind'='warehouse'
        AND l->>'starts_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
    UNION SELECT to_char(p_month,'YYYY-MM')
  ), months AS (
    SELECT ym,(ym||'-01')::date AS d FROM dates WHERE ym<=to_char(p_month,'YYYY-MM')
  ), sources AS (
    SELECT key,value FROM public.personnel_closings c CROSS JOIN LATERAL jsonb_each(c.reports)
      WHERE key<=to_char(p_month,'YYYY-MM')
    UNION ALL SELECT ym,public.personnel_payments_report(d) FROM months WHERE cutoff IS NULL OR d>cutoff
  )
  SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO reports FROM sources;
  RETURN jsonb_build_object('reports',reports,'closed',cutoff,
    'personnel',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name) ORDER BY full_name),'[]') FROM public.personnel),
    'payouts',(SELECT coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object('date',period_date) ORDER BY period_date DESC,created_at DESC),'[]')
      FROM public.personnel_report_payouts p WHERE period_date<until_date),
    'moves',(SELECT coalesce(jsonb_agg(to_jsonb(m)),'[]') FROM public.personnel_movements m WHERE period_date<until_date));
END;
$$;

CREATE FUNCTION public.personnel_post(p_kind text,p_id uuid,p_date date DEFAULT NULL,p_person uuid DEFAULT NULL,
  p_cash numeric DEFAULT 0,p_card numeric DEFAULT 0,p_note text DEFAULT '',p_actual date DEFAULT NULL,p_shift numeric DEFAULT 0)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  cutoff date;
  actor uuid := auth.uid();
  reports jsonb;
BEGIN
  IF actor IS NULL OR NOT coalesce(public.employee_claim_active() AND public.app_can_access('personnel-report',2)
    AND public.app_can_access('payments',2),false) THEN RAISE EXCEPTION 'Нет доступа к выплатам'; END IF;
  PERFORM pg_advisory_xact_lock(681237912);
  SELECT max(through_month) INTO cutoff FROM public.personnel_closings;
  IF p_kind IN ('pay','void') THEN
    SELECT period_date INTO p_date FROM public.personnel_report_payouts WHERE id=p_id AND void_at IS NULL;
  ELSIF p_kind='cancel' THEN
    SELECT period_date INTO p_date FROM public.personnel_movements WHERE id=p_id AND void_at IS NULL;
  END IF;
  IF p_date IS NULL OR NOT isfinite(p_date) THEN RAISE EXCEPTION 'Проверьте дату и операцию'; END IF;
  IF p_date<cutoff+interval '1 month' THEN RAISE EXCEPTION 'Период закрыт'; END IF;
  IF p_actual IS NOT NULL AND (NOT isfinite(p_actual) OR p_actual>(now() AT TIME ZONE 'Europe/Minsk')::date)
    THEN RAISE EXCEPTION 'Проверьте фактическую дату выплаты'; END IF;
  IF p_cash IS NULL OR p_card IS NULL OR p_shift IS NULL OR greatest(abs(p_cash),abs(p_card),abs(p_shift))>10000000
    OR round(p_cash,2)<>p_cash OR round(p_card,2)<>p_card OR round(p_shift,2)<>p_shift THEN RAISE EXCEPTION 'Проверьте суммы'; END IF;
  CASE
  WHEN p_kind='close' THEN
    IF extract(day FROM p_date)<>1 OR p_date+interval '1 month'>now() AT TIME ZONE 'Europe/Minsk'
      THEN RAISE EXCEPTION 'Можно закрыть только завершённый месяц'; END IF;
    IF EXISTS (SELECT 1 FROM public.personnel_report_payouts WHERE period_date<p_date+interval '1 month' AND paid_at IS NULL AND void_at IS NULL)
      THEN RAISE EXCEPTION 'Сначала проведите или отмените запланированные выплаты'; END IF;
    SELECT coalesce(jsonb_object_agg(key,value),'{}') INTO reports FROM jsonb_each(public.personnel_ledger(p_date)->'reports')
      WHERE cutoff IS NULL OR key>to_char(cutoff,'YYYY-MM');
    INSERT INTO public.personnel_closings VALUES(p_date,reports,now(),actor);
  WHEN p_kind IN ('paid','planned','advance') THEN
    IF NOT ((p_cash>0 AND p_card=0) OR (p_card>0 AND p_cash=0)) OR (p_kind='planned')<>(p_actual IS NULL)
      OR (p_kind='planned' AND p_shift<>0) THEN RAISE EXCEPTION 'Проверьте выплату'; END IF;
    INSERT INTO public.personnel_report_payouts(id,personnel_id,period_date,channel,amount,created_by,paid_at,paid_by,actual_date,advance,shifted)
      VALUES(p_id,p_person,p_date,CASE WHEN p_cash>0 THEN 'cash' ELSE 'card' END,p_cash+p_card,actor,
        CASE WHEN p_actual IS NOT NULL THEN now() END,CASE WHEN p_actual IS NOT NULL THEN actor END,p_actual,p_kind='advance',p_shift);
  WHEN p_kind='pay' THEN
    UPDATE public.personnel_report_payouts SET actual_date=p_actual,paid_at=now(),paid_by=actor,shifted=p_shift
      WHERE id=p_id AND paid_at IS NULL AND p_actual IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Проверьте дату и статус выплаты'; END IF;
  WHEN p_kind='void' THEN
    UPDATE public.personnel_report_payouts SET void_at=now(),void_by=actor WHERE id=p_id;
  WHEN p_kind='cancel' THEN
    UPDATE public.personnel_movements SET void_at=now(),void_by=actor WHERE id=p_id;
  WHEN p_kind IN ('opening','transfer','adjust','refund') THEN
    IF p_kind='opening' AND EXISTS (SELECT 1 FROM public.personnel_movements WHERE personnel_id=p_person AND kind='opening' AND void_at IS NULL)
      THEN RAISE EXCEPTION 'Начальный остаток уже внесён. Используйте корректировку.'; END IF;
    INSERT INTO public.personnel_movements(id,personnel_id,period_date,kind,cash,card,note,created_by)
      VALUES(p_id,p_person,p_date,p_kind,p_cash,p_card,btrim(p_note),actor);
  ELSE RAISE EXCEPTION 'Неизвестная операция';
  END CASE;
END;
$$;
REVOKE ALL ON FUNCTION public.personnel_ledger(date), public.personnel_post(text,uuid,date,uuid,numeric,numeric,text,date,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.personnel_ledger(date), public.personnel_post(text,uuid,date,uuid,numeric,numeric,text,date,numeric) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
