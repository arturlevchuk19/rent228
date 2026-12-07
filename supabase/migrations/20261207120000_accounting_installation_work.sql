BEGIN;

CREATE FUNCTION public.employee_claim_installation_parts()
RETURNS TABLE(name text, sort_order integer, rate_kind text)
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  VALUES ('Склад/Загрузка(монтаж)', 1, 'loading'), ('Разгрузка(монтаж)', 2, 'loading'),
    ('Монтаж', 3, 'installation'), ('Демонтаж', 4, 'installation'),
    ('Загрузка(демонтаж)', 5, 'loading'), ('Разгрузка/склад(демонтаж)', 6, 'loading');
$$;

CREATE FUNCTION public.employee_claim_hourly_work_kind(p_work text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT part.rate_kind FROM public.employee_claim_installation_parts() part
     WHERE lower(part.name) = regexp_replace(lower(btrim(p_work)), '[[:space:]]*([/()])[[:space:]]*', '\1', 'g')),
    CASE WHEN lower(btrim(p_work)) IN ('загрузка', 'разгрузка') THEN 'loading'
         WHEN p_work ~* 'склад' THEN 'warehouse' END
  );
$$;

REVOKE ALL ON FUNCTION public.employee_claim_installation_parts(), public.employee_claim_hourly_work_kind(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.employee_claim_works(p_event uuid)
RETURNS TABLE(name text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH associated AS (
    SELECT coalesce(nullif(w.name, ''), b.name) AS name
    FROM public.budget_items b LEFT JOIN public.work_items w ON w.id = b.work_item_id
    WHERE b.event_id = p_event AND b.item_type = 'work' AND btrim(coalesce(nullif(w.name, ''), b.name)) <> ''
    UNION
    SELECT entry->>'name' FROM public.events e
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(e.project_details->'people_works') = 'array'
      THEN e.project_details->'people_works' ELSE '[]'::jsonb END) entry
    WHERE e.id = p_event AND btrim(entry->>'name') <> ''
  ), raw AS (
    SELECT btrim(name) AS name FROM associated
    UNION SELECT btrim(name) FROM public.work_items WHERE NOT EXISTS (SELECT 1 FROM associated)
  ), work AS (
    SELECT name, replace(lower(name), chr(92), '/') ~ '^монтаж[[:space:]]*([/и–—-][[:space:]]*)?демонтаж$' AS combined,
      public.employee_claim_hourly_work_kind(name) AS rate_kind
    FROM raw WHERE name <> ''
  ), grouped AS (
    SELECT EXISTS (
      SELECT 1 FROM work
      WHERE EXISTS (SELECT 1 FROM associated)
        AND (combined OR (rate_kind IN ('loading', 'installation') AND lower(name) NOT IN ('загрузка', 'разгрузка')))
    ) AS enabled
  )
  SELECT work.name FROM work CROSS JOIN grouped
  WHERE NOT combined AND (NOT grouped.enabled OR coalesce(work.rate_kind, '') NOT IN ('loading', 'installation'))
  UNION SELECT part.name FROM public.employee_claim_installation_parts() part CROSS JOIN grouped WHERE grouped.enabled
    OR (part.rate_kind = 'installation' AND EXISTS (SELECT 1 FROM work WHERE combined))
  UNION SELECT legacy.name FROM (VALUES ('Загрузка'), ('Разгрузка')) legacy(name) CROSS JOIN grouped WHERE NOT grouped.enabled;
$$;

CREATE OR REPLACE FUNCTION public.employee_claim_context(p_event uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT public.employee_claim_active() THEN RAISE EXCEPTION 'Нет доступа' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('works', (
   SELECT coalesce(jsonb_agg(work.name ORDER BY coalesce(part.sort_order,
     CASE lower(work.name) WHEN 'загрузка' THEN 0 WHEN 'разгрузка' THEN 7 ELSE 8 END), work.name), '[]')
   FROM public.employee_claim_works(p_event) work LEFT JOIN public.employee_claim_installation_parts() part ON part.name = work.name
 ), 'fixed_rates', (SELECT coalesce(jsonb_object_agg(name,amount),'{}') FROM public.employee_claim_fixed_rates(p_event)),
 'budget_name', (SELECT name FROM public.event_budgets WHERE event_id=p_event AND is_primary));
END;
$$;

CREATE OR REPLACE FUNCTION public.employee_claim_save(p_id uuid,p_event uuid,p_lines jsonb,p_submit boolean,p_revision integer DEFAULT NULL,p_personnel uuid DEFAULT NULL,p_note text DEFAULT '') RETURNS public.employee_claims
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE manager boolean; owner_id uuid; person public.personnel; ev public.events; old public.employee_claims; saved public.employee_claims;
 row jsonb; output jsonb='[]'; kind text; work text; rate_kind text; rate numeric; amount numeric; wage numeric=0; expense numeric=0;
 start_at timestamptz; end_at timestamptz; minutes numeric; pause numeric; fixed_budget uuid; km numeric; path text; idx integer=0; first_row jsonb; settings public.employee_claim_settings;
BEGIN
 IF NOT public.employee_claim_active() THEN RAISE EXCEPTION 'Нет доступа' USING ERRCODE='42501'; END IF;
 manager=public.app_can_access('payments',2);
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
   rate=settings.driver_rate+CASE WHEN coalesce((row->>'own_car')::boolean,false) THEN settings.car_rate ELSE 0 END+CASE WHEN coalesce((row->>'own_fuel')::boolean,false) THEN settings.fuel_rate ELSE 0 END;
   IF manager AND row ? 'rate' THEN rate=(row->>'rate')::numeric; END IF;
   rate=round(rate,2);amount=round(km*rate,2);
   first_row=jsonb_build_object('kind',kind,'work_name',work,'kilometers',km,'own_car',coalesce((row->>'own_car')::boolean,false),'own_fuel',coalesce((row->>'own_fuel')::boolean,false),'rate',rate,'amount',amount);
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
 IF old.id IS NULL THEN
  INSERT INTO public.employee_claims(id,user_id,personnel_id,employee_name,event_id,event_name,state,lines,work_amount,expense_amount,total,submitted_at,review_note)
  VALUES(coalesce(p_id,gen_random_uuid()),owner_id,person.id,person.full_name,ev.id,coalesce(nullif(ev.name,''),ev.event_type,CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'kind'='warehouse') THEN 'Работа на складе' ELSE 'Хозрасходы' END),CASE WHEN p_submit THEN 'submitted' ELSE 'draft' END,output,wage,expense,wage+expense,CASE WHEN p_submit THEN now() END,CASE WHEN manager THEN p_note ELSE '' END) RETURNING * INTO saved;
 ELSE
  UPDATE public.employee_claims SET event_name=CASE WHEN event_id IS NULL THEN CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(output) x WHERE x->>'kind'='warehouse') THEN 'Работа на складе' ELSE 'Хозрасходы' END ELSE event_name END,lines=output,work_amount=wage,expense_amount=expense,total=wage+expense,state=CASE WHEN p_submit THEN 'submitted' ELSE 'draft' END,approved_at=NULL,submitted_at=CASE WHEN p_submit THEN now() ELSE submitted_at END,review_note=CASE WHEN manager THEN p_note ELSE review_note END,revision=revision+1,updated_at=clock_timestamp() WHERE id=old.id RETURNING * INTO saved;
 END IF;
 INSERT INTO public.employee_claim_history(claim_id,actor_id,action,before_value,after_value) VALUES(saved.id,auth.uid(),'save',CASE WHEN old.id IS NOT NULL THEN to_jsonb(old) END,to_jsonb(saved));
 RETURN saved;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Заявка на это мероприятие уже существует. Откройте её в списке.';
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
