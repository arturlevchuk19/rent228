BEGIN;

WITH catalog_owner AS (
  SELECT coalesce(
    (SELECT user_id FROM public.work_items ORDER BY (lower(btrim(name)) = 'склад') DESC, created_at, id LIMIT 1),
    (SELECT id FROM auth.users ORDER BY created_at, id LIMIT 1)
  ) AS id
)
INSERT INTO public.work_items(user_id, name, unit)
SELECT catalog_owner.id, work.name, work.unit
FROM catalog_owner CROSS JOIN (VALUES ('Склад', 'ед.'), ('Дорога', 'усл.')) AS work(name, unit)
WHERE catalog_owner.id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.work_items existing WHERE lower(btrim(existing.name)) = lower(work.name)
)
ON CONFLICT (name, user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.employee_claim_hourly_work_kind(p_work text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT part.rate_kind FROM public.employee_claim_installation_parts() part
     WHERE lower(part.name) = regexp_replace(lower(btrim(p_work)), '[[:space:]]*([/()])[[:space:]]*', '\1', 'g')),
    CASE WHEN lower(btrim(p_work)) IN ('склад', 'загрузка', 'разгрузка') THEN 'loading'
         WHEN p_work ~* 'склад' THEN 'warehouse' END
  );
$$;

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
      CASE WHEN lower(name) = 'склад' THEN 'warehouse' ELSE public.employee_claim_hourly_work_kind(name) END AS rate_kind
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

CREATE OR REPLACE FUNCTION public.accounting_submit_work_correction(p_event uuid, p_kind text, p_target text, p_original jsonb, p_proposal jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE source record; km numeric; amount numeric; start_at timestamp; end_at timestamp; units numeric;
  snapshot jsonb; changes jsonb; input_rate numeric; work_hours numeric;
BEGIN
  IF NOT public.employee_claim_active() THEN RAISE EXCEPTION 'Нет доступа' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.events WHERE id = p_event FOR UPDATE;
  SELECT s.*, p.full_name INTO source FROM public.accounting_work_sources(p_event) s
    JOIN public.personnel p ON p.id::text = s.personnel_id
    WHERE p.account_user_id = auth.uid() AND s.kind = p_kind AND s.target_id = p_target;
  IF NOT FOUND THEN RAISE EXCEPTION 'Назначение не найдено'; END IF;
  snapshot := CASE WHEN p_kind = 'driver' THEN source.part WHEN p_kind = 'owner'
    THEN (source.item - 'journey' - 'driver') || jsonb_build_object('journey', (source.item->'journey') - 'drivers' - 'driver')
    ELSE source.item END;
  IF snapshot IS DISTINCT FROM p_original THEN RAISE EXCEPTION 'Расчёт уже изменился. Обновите список.'; END IF;
  IF p_kind = 'driver' OR (p_kind = 'owner' AND source.item->>'category' = 'passenger')
     OR (p_kind = 'person' AND source.item ? 'trip') THEN
    km := (p_proposal->>'kilometers')::numeric;
    IF km IS NULL OR km <= 0 OR km > 1000000 THEN RAISE EXCEPTION 'Укажите положительный километраж'; END IF;
    changes := jsonb_build_object('kilometers', km);
    IF p_kind = 'person' THEN
      amount := (p_proposal->>'amount')::numeric;
      IF amount IS NOT NULL AND (amount < 0 OR amount > 1000000000) THEN RAISE EXCEPTION 'Проверьте сумму'; END IF;
      IF amount IS NOT NULL THEN
        input_rate := round(amount / km, 2);
        IF round(km * input_rate, 2) <> amount THEN RAISE EXCEPTION 'Эту сумму нельзя получить со ставкой, округлённой до копеек. Уточните километраж или сумму.'; END IF;
        changes := changes || jsonb_build_object('rate', input_rate::text);
      END IF;
    END IF;
  ELSIF p_kind = 'owner' THEN
    amount := (p_proposal->>'amount')::numeric;
    IF amount IS NULL OR amount < 0 OR amount > 1000000000 THEN RAISE EXCEPTION 'Проверьте стоимость поездки'; END IF;
    changes := jsonb_build_object('trip_price', round(amount, 2));
  ELSE
    amount := nullif(p_proposal->>'amount','')::numeric;
    IF source.item ? 'days' THEN
      units := nullif(p_proposal->>'days','')::numeric;
      IF units IS NULL OR units <= 0 OR units > 1000000 THEN RAISE EXCEPTION 'Укажите положительное количество дней'; END IF;
      changes := jsonb_build_object('days', units::text);
    ELSE
      start_at := nullif(p_proposal->>'starts_at','')::timestamp;
      end_at := nullif(p_proposal->>'ends_at','')::timestamp;
      work_hours := nullif(p_proposal->>'hours','')::numeric;
      IF start_at IS NOT NULL OR end_at IS NOT NULL THEN
        IF start_at IS NULL OR end_at IS NULL OR end_at <= start_at THEN RAISE EXCEPTION 'Проверьте начало и окончание работы'; END IF;
        units := extract(epoch FROM end_at - start_at) / 3600;
        changes := jsonb_build_object('starts_at', to_char(start_at,'YYYY-MM-DD"T"HH24:MI'), 'ends_at', to_char(end_at,'YYYY-MM-DD"T"HH24:MI'));
      ELSE
        IF work_hours IS NULL OR work_hours <= 0 OR work_hours > 1000000 THEN RAISE EXCEPTION 'Укажите продолжительность работы'; END IF;
        units := work_hours;
        changes := jsonb_build_object('hours', work_hours::text);
      END IF;
    END IF;
    IF amount IS NOT NULL THEN
      IF amount < 0 OR amount > 1000000000 THEN RAISE EXCEPTION 'Проверьте сумму'; END IF;
      changes := changes || jsonb_build_object('rate', (amount / units)::text);
    END IF;
  END IF;
  INSERT INTO public.accounting_work_corrections(event_id,target_id,target_kind,employee_name,event_name,work_name,original,proposal)
    VALUES(p_event,p_target,p_kind,source.full_name,source.event_name,coalesce(source.work_name,'Работа'),snapshot,changes);

END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
