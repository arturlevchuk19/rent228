-- Accounting can issue multiple independent reimbursements for the same event.
SET LOCAL lock_timeout='5s';
ALTER TABLE public.employee_claims ADD COLUMN accounting_entry boolean NOT NULL DEFAULT false;
DROP INDEX public.employee_claims_event_delivery_kind_uidx;
CREATE UNIQUE INDEX employee_claims_event_delivery_kind_uidx
  ON public.employee_claims (
    personnel_id,
    event_id,
    (lines @> '[{"kind":"trip"}]'::jsonb
      AND NOT lines @> '[{"kind":"time"}]'::jsonb
      AND NOT lines @> '[{"kind":"warehouse"}]'::jsonb
      AND NOT lines @> '[{"kind":"expense"}]'::jsonb
      AND NOT lines @> '[{"kind":"allowance"}]'::jsonb)
  )
  WHERE event_id IS NOT NULL AND NOT accounting_entry;

CREATE OR REPLACE FUNCTION public.employee_claim_save(p_id uuid,p_event uuid,p_lines jsonb,p_submit boolean,p_revision integer DEFAULT NULL,p_personnel uuid DEFAULT NULL,p_note text DEFAULT '') RETURNS public.employee_claims
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE manager boolean; automatic boolean; owner_id uuid; person public.personnel; ev public.events; old public.employee_claims; saved public.employee_claims;
 row jsonb; output jsonb='[]'; kind text; work text; rate_kind text; rate numeric; amount numeric; wage numeric=0; expense numeric=0;
 start_at timestamptz; end_at timestamptz; minutes numeric; pause numeric; fixed_budget uuid; km numeric; path text; idx integer=0; first_row jsonb; settings public.employee_claim_settings;
 vehicle_id uuid; vehicle_label text;
BEGIN
 IF NOT public.employee_claim_active() THEN RAISE EXCEPTION 'Нет доступа' USING ERRCODE='42501'; END IF;
 manager=coalesce(public.app_can_access('payments',2),false);
 IF manager AND p_personnel IS NOT NULL AND p_submit THEN
  PERFORM pg_advisory_xact_lock(681237912);
 END IF;
 IF p_id IS NOT NULL THEN
  SELECT * INTO old FROM public.employee_claims WHERE id=p_id FOR UPDATE;
  IF old.id IS NULL AND p_revision IS NOT NULL THEN RAISE EXCEPTION 'Заявка недоступна' USING ERRCODE='42501'; END IF;
  IF old.id IS NOT NULL THEN
  IF old.user_id IS DISTINCT FROM auth.uid() AND NOT manager THEN RAISE EXCEPTION 'Заявка недоступна' USING ERRCODE='42501'; END IF;
  IF p_revision IS DISTINCT FROM old.revision THEN RAISE EXCEPTION 'Заявка уже изменена. Обновите список.'; END IF;
  IF old.state='paid' OR (NOT manager AND old.state NOT IN('draft','rejected')) THEN RAISE EXCEPTION 'Отправленную или выплаченную заявку нельзя редактировать'; END IF;
  IF old.event_id IS DISTINCT FROM p_event THEN RAISE EXCEPTION 'Нельзя изменить мероприятие сохранённой заявки'; END IF;
  END IF;
 END IF;
 IF old.id IS NOT NULL THEN
  SELECT * INTO person FROM public.personnel WHERE id=old.personnel_id;
 ELSE
  SELECT * INTO person FROM public.personnel WHERE (manager AND p_personnel IS NOT NULL AND id=p_personnel) OR (p_personnel IS NULL AND account_user_id=auth.uid());
 END IF;
 owner_id=CASE WHEN old.id IS NOT NULL THEN old.user_id ELSE person.account_user_id END;
 IF person.id IS NULL OR (NOT manager AND (owner_id IS NULL OR person.account_user_id IS DISTINCT FROM auth.uid())) THEN RAISE EXCEPTION 'Свяжите учётную запись с сотрудником в разделе пользователей'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(person.id::text,0));
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Добавьте от 1 до 100 позиций'; END IF;
 IF p_event IS NOT NULL THEN
 SELECT * INTO ev FROM public.events WHERE id=p_event FOR SHARE;
 IF ev.id IS NULL THEN RAISE EXCEPTION 'Мероприятие не найдено'; END IF;
 IF NOT manager AND NOT public.employee_claim_event_window(ev.event_date,ev.event_end_date,p_lines) THEN
  RAISE EXCEPTION 'Мероприятие вне периода подачи заявок: от 30 дней назад до 7 дней вперёд';
 END IF;
 END IF;
 IF manager AND old.id IS NOT NULL AND length(btrim(p_note))=0 THEN RAISE EXCEPTION 'Укажите причину изменения заявки'; END IF;
 IF p_submit IS NULL THEN RAISE EXCEPTION 'Укажите действие сохранения'; END IF;
 SELECT * INTO settings FROM public.employee_claim_settings WHERE id;
 FOR row IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
  idx=idx+1; kind=row->>'kind';work=btrim(coalesce(row->>'work_name',''));path=coalesce(row->>'receipt_path','');
  IF kind='warehouse' THEN
   IF p_event IS NOT NULL THEN RAISE EXCEPTION 'Работа на складе подаётся без мероприятия'; END IF;
   IF length(btrim(coalesce(row->>'description','')))=0 THEN RAISE EXCEPTION 'Укажите выполненную работу на складе'; END IF;
   work='Работа на складе';
  END IF;
  IF p_event IS NULL AND kind IN('time','trip') THEN RAISE EXCEPTION 'Выберите мероприятие для работы или поездки'; END IF;
  IF kind IN('time','trip') AND NOT EXISTS(SELECT 1 FROM public.employee_claim_works(p_event) w WHERE w.name=work)
   AND NOT (old.id IS NOT NULL AND (manager OR lower(work) IN('загрузка','разгрузка'))
    AND EXISTS(SELECT 1 FROM jsonb_array_elements(old.lines) x WHERE x->>'work_name'=work)) THEN
   RAISE EXCEPTION 'Работа отсутствует в мероприятии: %',work;
  END IF;
  IF kind IN('time','warehouse') THEN
   IF work ~* 'доставк' THEN RAISE EXCEPTION 'Доставка рассчитывается по километражу'; END IF;
   start_at=(row->>'starts_at')::timestamptz;end_at=(row->>'ends_at')::timestamptz;pause=0;
   IF start_at IS NULL OR end_at IS NULL OR end_at<=start_at OR end_at>clock_timestamp() OR date_trunc('minute',start_at)<>start_at OR date_trunc('minute',end_at)<>end_at THEN RAISE EXCEPTION 'Проверьте начало и окончание работы'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'kind' IN('time','warehouse') AND tstzrange((x->>'starts_at')::timestamptz,(x->>'ends_at')::timestamptz,'[)') && tstzrange(start_at,end_at,'[)')) OR EXISTS(
    SELECT 1 FROM public.employee_claims c CROSS JOIN LATERAL jsonb_array_elements(c.lines) x WHERE c.personnel_id=person.id AND c.id IS DISTINCT FROM p_id AND c.state IN('submitted','approved','paid') AND x->>'kind' IN('time','warehouse') AND tstzrange((x->>'starts_at')::timestamptz,(x->>'ends_at')::timestamptz,'[)') && tstzrange(start_at,end_at,'[)')) THEN RAISE EXCEPTION 'Время пересекается с другой работой сотрудника'; END IF;
   minutes=extract(epoch FROM end_at-start_at)/60;
   fixed_budget=NULL;
   rate_kind=public.employee_claim_hourly_work_kind(work);
   IF rate_kind IS NOT NULL THEN
    rate=CASE rate_kind WHEN 'loading' THEN person.warehouse_rate WHEN 'warehouse' THEN person.warehouse_work_rate ELSE person.installation_rate END;
    IF manager AND row ? 'rate' THEN rate=(row->>'rate')::numeric; END IF;
    rate=round(rate,2);amount=round(rate*minutes/60,2);
   ELSE
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'kind' IN('time','warehouse') AND x->>'work_name'=work) THEN RAISE EXCEPTION 'Фиксированную работу «%» можно указать только один раз в заявке',work; END IF;
    SELECT r.amount,r.budget_id INTO amount,fixed_budget FROM public.employee_claim_fixed_rates(p_event) r WHERE r.name=work;
    IF manager AND row->>'calculation'='fixed' AND row ? 'amount' THEN amount=(row->>'amount')::numeric; END IF;
    IF amount IS NULL THEN RAISE EXCEPTION 'В основной смете нет однозначной цены для работы «%». Обратитесь к администратору.',work; END IF;
    amount=round(amount,2);rate=round(amount*60/minutes,2);
   END IF;
   first_row=jsonb_build_object('kind',kind,'work_name',work,'starts_at',start_at,'ends_at',end_at,'break_minutes',0,'minutes',minutes,'rate',rate,'amount',amount,
     'description',CASE WHEN kind='warehouse' THEN left(btrim(row->>'description'),2000) ELSE NULL END,
     'calculation',CASE WHEN rate_kind IS NOT NULL THEN 'hourly' ELSE 'fixed' END,'budget_id',fixed_budget);
  ELSIF kind='trip' THEN
   IF work !~* 'доставк' THEN RAISE EXCEPTION 'Километраж доступен только для доставки'; END IF;
   km=(row->>'kilometers')::numeric;
   IF km IS NULL OR km<=0 OR km>100000 THEN RAISE EXCEPTION 'Укажите корректный километраж'; END IF;
   vehicle_id := nullif(row->>'vehicle_id', '')::uuid;
   IF vehicle_id IS NOT NULL THEN
    IF work !~* 'доставка[[:space:]]+оборудования' THEN RAISE EXCEPTION 'Грузовой автомобиль можно указать только для доставки оборудования'; END IF;
    SELECT concat_ws(' · ', v.name, nullif(v.plate_number, '')) INTO vehicle_label
    FROM public.garage_vehicles v WHERE v.id = vehicle_id AND v.category = 'cargo';
    IF NOT FOUND THEN
     SELECT line->>'vehicle_name' INTO vehicle_label FROM jsonb_array_elements(old.lines) line
     WHERE line->>'vehicle_id' = vehicle_id::text AND line->>'kind' = 'trip' LIMIT 1;
     IF vehicle_label IS NULL THEN RAISE EXCEPTION 'Выберите грузовой автомобиль из гаража'; END IF;
    END IF;
    row := row || '{"own_car":false,"own_fuel":false}'::jsonb;
   END IF;
   rate=settings.driver_rate+CASE WHEN coalesce((row->>'own_car')::boolean,false) THEN settings.car_rate ELSE 0 END+CASE WHEN coalesce((row->>'own_fuel')::boolean,false) THEN settings.fuel_rate ELSE 0 END;
   IF manager AND row ? 'rate' THEN rate=(row->>'rate')::numeric; END IF;
   rate=round(rate,2);amount=round(km*rate,2);
   first_row=jsonb_build_object('kind',kind,'work_name',work,'kilometers',km,'own_car',coalesce((row->>'own_car')::boolean,false),'own_fuel',coalesce((row->>'own_fuel')::boolean,false),'rate',rate,'amount',amount);
   IF vehicle_id IS NOT NULL THEN
    first_row := first_row || jsonb_build_object('vehicle_id', vehicle_id, 'vehicle_name', vehicle_label);
   END IF;
  ELSIF kind IN('expense','allowance') THEN
   amount=round((row->>'amount')::numeric,2);rate=NULL;
   IF amount IS NULL OR amount<=0 OR length(btrim(coalesce(row->>'description','')))=0 THEN RAISE EXCEPTION 'Укажите назначение и положительную сумму расхода'; END IF;
   IF (kind='expense' OR path<>'') AND (path='' OR (CASE WHEN owner_id IS NULL THEN
     split_part(path,'/',1)<>'personnel' OR split_part(path,'/',2)<>person.id::text
     ELSE split_part(path,'/',1)<>owner_id::text END) OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='claim-receipts' AND name=path)) THEN RAISE EXCEPTION 'Прикрепите доступное фото чека'; END IF;
   IF path<>'' AND (EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'receipt_path'=path) OR EXISTS(SELECT 1 FROM public.employee_claims c CROSS JOIN LATERAL jsonb_array_elements(c.lines) x WHERE c.id IS DISTINCT FROM p_id AND c.state IN('submitted','approved','paid') AND x->>'receipt_path'=path)) THEN RAISE EXCEPTION 'Этот чек уже включён в другую позицию или заявку'; END IF;
   first_row=jsonb_build_object('kind',kind,'description',left(row->>'description',2000),'receipt_path',path,'amount',amount);
  ELSE RAISE EXCEPTION 'Неизвестный тип позиции'; END IF;
  IF amount IS NULL OR amount<0 OR amount>10000000 OR (rate IS NOT NULL AND (rate<0 OR rate>100000)) THEN RAISE EXCEPTION 'Проверьте ставку и сумму'; END IF;
  IF kind IN('time','trip','warehouse') THEN wage=wage+amount; ELSE expense=expense+amount; END IF;
  output=output||jsonb_build_array(first_row||jsonb_build_object('id',idx));
 END LOOP;
 -- Only a deliberate accounting submission can skip employee moderation.
 automatic := coalesce(manager AND p_personnel IS NOT NULL AND p_submit
   AND (old.id IS NULL OR old.state = 'draft')
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(output) l WHERE l->>'kind' NOT IN ('allowance','expense','trip')), false);
 IF automatic THEN
   IF EXISTS (SELECT FROM public.personnel_closings WHERE through_month >=
     date_trunc('month',coalesce(ev.event_date::date,(now() AT TIME ZONE 'Europe/Minsk')::date))::date)
   THEN RAISE EXCEPTION 'Период закрыт'; END IF;
 END IF;
 IF old.id IS NULL THEN
  INSERT INTO public.employee_claims(id,user_id,personnel_id,employee_name,event_id,event_name,state,lines,work_amount,expense_amount,total,submitted_at,review_note,accounting_entry)
  VALUES(coalesce(p_id,gen_random_uuid()),owner_id,person.id,person.full_name,ev.id,coalesce(nullif(ev.name,''),ev.event_type,CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'kind'='warehouse') THEN 'Работа на складе' ELSE 'Хозрасходы' END),CASE WHEN p_submit THEN 'submitted' ELSE 'draft' END,output,wage,expense,wage+expense,CASE WHEN p_submit THEN now() END,CASE WHEN manager THEN p_note ELSE '' END,automatic) RETURNING * INTO saved;
 ELSE
  UPDATE public.employee_claims SET event_name=CASE WHEN event_id IS NULL THEN CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'kind'='warehouse') THEN 'Работа на складе' ELSE 'Хозрасходы' END ELSE event_name END,lines=output,work_amount=wage,expense_amount=expense,total=wage+expense,state=CASE WHEN p_submit THEN 'submitted' ELSE 'draft' END,approved_at=NULL,submitted_at=CASE WHEN p_submit THEN now() ELSE submitted_at END,review_note=CASE WHEN manager THEN p_note ELSE review_note END,revision=revision+1,updated_at=clock_timestamp() WHERE id=old.id RETURNING * INTO saved;
 END IF;
 INSERT INTO public.employee_claim_history(claim_id,actor_id,action,before_value,after_value) VALUES(saved.id,auth.uid(),'save',CASE WHEN old.id IS NOT NULL THEN to_jsonb(old) END,to_jsonb(saved));
 IF automatic THEN
  saved := public.employee_claim_review(saved.id,'approve',saved.revision,p_note);
 END IF;
 RETURN saved;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Заявка на это мероприятие уже существует. Откройте её в списке.';
END;
$$;

-- Save both sides of a transfer and any matched claim in the same transaction.
CREATE FUNCTION public.personnel_report_edit(p_events jsonb, p_claim jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  change jsonb; cutoff date; source public.employee_claims; saved public.employee_claims;
  item jsonb; pos integer; destination uuid; target_name text; source_month date;
  value numeric; wages numeric; expenses numeric; remaining jsonb; removing boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.employee_claim_active()
      AND public.app_can_access('payments',2) AND public.app_can_access('personnel-report',2),false)
    THEN RAISE EXCEPTION 'Нет доступа к изменению отчёта' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(681237912);
  SELECT max(through_month) INTO cutoff FROM public.personnel_closings;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events)>2
    THEN RAISE EXCEPTION 'Проверьте мероприятия'; END IF;
  FOR change IN SELECT t.value FROM jsonb_array_elements(p_events) AS t(value) ORDER BY t.value->>'id' LOOP
    PERFORM 1 FROM public.events WHERE id=(change->>'id')::uuid AND status='Выполнено'
      AND (cutoff IS NULL OR event_date::date >= cutoff + interval '1 month') FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Мероприятие недоступно или период закрыт'; END IF;
    PERFORM public.accounting_event_save((change->>'id')::uuid, change->'previous', change->'details');
  END LOOP;
  IF p_claim IS NULL THEN RETURN; END IF;
  SELECT * INTO source FROM public.employee_claims WHERE id=(p_claim->>'id')::uuid FOR UPDATE;
  IF NOT FOUND OR source.state <> 'approved' OR source.revision IS DISTINCT FROM (p_claim->>'revision')::int
    THEN RAISE EXCEPTION 'Заявка изменена или выплачена. Обновите отчёт.'; END IF;
  pos := (p_claim->>'index')::integer;
  item := source.lines->pos;
  IF pos IS NULL OR pos < 0 OR item IS NULL THEN RAISE EXCEPTION 'Позиция не найдена'; END IF;
  IF source.event_id IS NOT NULL THEN
    SELECT event_date::date INTO source_month FROM public.events WHERE id=source.event_id AND status='Выполнено' FOR SHARE;
  ELSIF item->>'kind'='warehouse' THEN
    source_month := ((item->>'starts_at')::timestamptz AT TIME ZONE 'Europe/Minsk')::date;
  ELSE
    source_month := (coalesce(source.approved_at,source.submitted_at,source.created_at) AT TIME ZONE 'Europe/Minsk')::date;
  END IF;
  IF source_month IS NULL OR source_month < cutoff + interval '1 month' THEN RAISE EXCEPTION 'Период закрыт'; END IF;
  removing := coalesce((p_claim->>'remove')::boolean,false);
  destination := coalesce((p_claim->>'event')::uuid,source.event_id);
  IF NOT removing THEN
    value := (p_claim->>'amount')::numeric;
    IF value IS NULL OR value < 0 OR value > 10000000 OR value<>round(value,2) THEN RAISE EXCEPTION 'Проверьте сумму'; END IF;
    item := item || jsonb_build_object('amount',value);
    IF item->>'kind' IN ('allowance','expense') THEN
      IF value=0 OR nullif(btrim(p_claim->>'description'),'') IS NULL OR length(p_claim->>'description')>2000
        THEN RAISE EXCEPTION 'Укажите сумму и назначение расхода'; END IF;
      item := item || jsonb_build_object('description',btrim(p_claim->>'description'));
    ELSIF value IS DISTINCT FROM (source.lines->pos->>'amount')::numeric THEN
      item := item || jsonb_build_object('rate',CASE WHEN item->>'kind'='trip'
        THEN value/(item->>'kilometers')::numeric ELSE value*60/(item->>'minutes')::numeric END);
    END IF;
    IF destination IS DISTINCT FROM source.event_id THEN
      IF item->>'kind'='warehouse' THEN RAISE EXCEPTION 'Склад учитывается отдельно'; END IF;
      SELECT coalesce(nullif(name,''),event_type) INTO target_name FROM public.events
        WHERE id=destination AND status='Выполнено' AND (cutoff IS NULL OR event_date::date>=cutoff+interval '1 month') FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Проверьте мероприятие назначения'; END IF;
      INSERT INTO public.employee_claims(user_id,personnel_id,employee_name,event_id,event_name,state,lines,
        work_amount,expense_amount,total,submitted_at,approved_at,accounting_entry)
      VALUES(source.user_id,source.personnel_id,source.employee_name,destination,target_name,'approved',jsonb_build_array(item),
        CASE WHEN item->>'kind' IN ('allowance','expense') THEN 0 ELSE value END,
        CASE WHEN item->>'kind' IN ('allowance','expense') THEN value ELSE 0 END,value,now(),now(),true)
      RETURNING * INTO saved;
      INSERT INTO public.employee_claim_history(claim_id,actor_id,action,after_value) VALUES(saved.id,auth.uid(),'save',to_jsonb(saved));
      removing := true;
    END IF;
  END IF;
  IF removing AND jsonb_array_length(source.lines)=1 THEN
    PERFORM public.employee_claim_review(source.id,'reject',source.revision,'Позиция удалена из отчёта или перенесена');
    RETURN;
  END IF;
  remaining := CASE WHEN removing THEN source.lines-pos ELSE jsonb_set(source.lines,ARRAY[pos::text],item) END;
  SELECT coalesce(sum((l->>'amount')::numeric) FILTER (WHERE l->>'kind' IN ('time','trip','warehouse')),0),
    coalesce(sum((l->>'amount')::numeric) FILTER (WHERE l->>'kind' IN ('allowance','expense')),0)
    INTO wages,expenses FROM jsonb_array_elements(remaining) l;
  UPDATE public.employee_claims SET lines=remaining,work_amount=wages,expense_amount=expenses,total=wages+expenses,
    revision=revision+1,updated_at=clock_timestamp() WHERE id=source.id RETURNING * INTO saved;
  INSERT INTO public.employee_claim_history(claim_id,actor_id,action,before_value,after_value)
    VALUES(source.id,auth.uid(),'save',to_jsonb(source),to_jsonb(saved));
END;
$$;
REVOKE ALL ON FUNCTION public.personnel_report_edit(jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_edit(jsonb,jsonb) TO authenticated;

CREATE FUNCTION public.personnel_report_warehouse(p_id uuid,p_person uuid,p_start timestamptz,p_end timestamptz,p_description text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE saved public.employee_claims;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.employee_claim_active()
      AND public.app_can_access('payments',2) AND public.app_can_access('personnel-report',2),false)
    THEN RAISE EXCEPTION 'Нет доступа к изменению отчёта' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(681237912);
  IF EXISTS (SELECT FROM public.personnel_closings WHERE through_month >= date_trunc('month',p_start AT TIME ZONE 'Europe/Minsk')::date)
    THEN RAISE EXCEPTION 'Период закрыт'; END IF;
  saved := public.employee_claim_save(p_id,NULL,jsonb_build_array(jsonb_build_object('kind','warehouse',
    'starts_at',p_start,'ends_at',p_end,'description',p_description)),true,NULL,p_person,'Склад из отчёта');
  PERFORM public.employee_claim_review(saved.id,'approve',saved.revision,'Склад из отчёта');
END;
$$;
REVOKE ALL ON FUNCTION public.personnel_report_warehouse(uuid,uuid,timestamptz,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.personnel_report_warehouse(uuid,uuid,timestamptz,timestamptz,text) TO authenticated;
NOTIFY pgrst, 'reload schema';
