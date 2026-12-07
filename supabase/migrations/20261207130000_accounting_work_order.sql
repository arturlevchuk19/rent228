BEGIN;

-- Keep the accounting order with the staffing and journeys when an event is edited.
CREATE OR REPLACE FUNCTION public.accounting_event_fields(p_details jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  FROM jsonb_each(coalesce(p_details, '{}'::jsonb))
  WHERE key IN ('people','transport','people_works','people_budget_id','people_work_order')
$$;

CREATE OR REPLACE FUNCTION public.account_guard_event_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE permitted text[] := ARRAY['updated_at']; changed text[];
  fields text[] := ARRAY['people','transport','people_works','people_budget_id','people_work_order'];
BEGIN
  IF current_setting('app.accounting_event_write', true) = OLD.id::text
     AND (to_jsonb(NEW) - 'project_details' - 'updated_at') = (to_jsonb(OLD) - 'project_details' - 'updated_at')
     AND (NEW.project_details - fields) = (OLD.project_details - fields) THEN
    RETURN NEW;
  END IF;
  IF NEW.project_details IS DISTINCT FROM OLD.project_details THEN
    NEW.project_details := (coalesce(NEW.project_details, '{}'::jsonb) - fields)
      || public.accounting_event_fields(OLD.project_details);
  END IF;
  IF (auth.uid() IS NULL AND auth.role() IS NULL) OR auth.role() = 'service_role' OR public.app_can_access('events',2) THEN RETURN NEW; END IF;
  IF public.app_can_access('budgets',2) THEN
    permitted := permitted || ARRAY['discount_enabled','discount_percent','discount2_enabled','discount2_percent','budget_days','budget_totals_mode','budget_note','sticky_notes','progress_budget_done','progress_equipment_reserved','budget','specification'];
  END IF;
  IF public.app_can_access('specifications',2) AND public.app_can_work_specification(OLD.id) THEN
    permitted := permitted || ARRAY['equipment_shipped','equipment_shipped_at','equipment_returned','equipment_returned_at','specification_confirmed','specification_confirmed_at','specification_confirmed_by'];
  END IF;
  SELECT array_agg(n.key) INTO changed FROM jsonb_each(to_jsonb(NEW)) n WHERE n.value IS DISTINCT FROM to_jsonb(OLD) -> n.key;
  IF EXISTS(SELECT 1 FROM unnest(changed) key WHERE NOT (key = ANY(permitted))) THEN
    RAISE EXCEPTION 'Нет прав для изменения этих данных мероприятия' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.accounting_event_save(p_event uuid, p_previous jsonb, p_details jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE original jsonb; details jsonb;
BEGIN
  IF NOT coalesce(public.app_can_access('payments', 2), false) THEN RAISE EXCEPTION 'Нет доступа' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(e.project_details, '{}'::jsonb) INTO original FROM public.events e WHERE e.id = p_event FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Мероприятие не найдено'; END IF;
  IF public.accounting_event_fields(original) IS DISTINCT FROM p_previous THEN
    RAISE EXCEPTION 'Расчёт уже изменился. Откройте мероприятие заново.';
  END IF;
  details := public.accounting_event_fields(p_details);
  IF jsonb_typeof(details->'people') IS DISTINCT FROM 'array' OR jsonb_typeof(details->'transport') IS DISTINCT FROM 'array'
     OR jsonb_typeof(details->'people_works') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Некорректные данные расчёта'; END IF;
  IF details ? 'people_work_order' THEN
    IF jsonb_typeof(details->'people_work_order') IS DISTINCT FROM 'object'
       OR jsonb_typeof(details #> '{people_work_order,categories}') IS DISTINCT FROM 'array'
       OR jsonb_typeof(details #> '{people_work_order,installation}') IS DISTINCT FROM 'array'
       OR jsonb_path_exists(details->'people_work_order', '$.*[*] ? (@.type() != "string")') THEN
      RAISE EXCEPTION 'Некорректный порядок работ';
    END IF;
  ELSIF original ? 'people_work_order' THEN
    -- An older client can save other accounting data without resetting the order.
    details := details || jsonb_build_object('people_work_order', original->'people_work_order');
  END IF;
  PERFORM set_config('app.accounting_event_write', p_event::text, true);
  UPDATE public.events SET project_details = (original - ARRAY['people','transport','people_works','people_budget_id','people_work_order']) || details WHERE id = p_event;
  PERFORM set_config('app.accounting_event_write', '', true);
  RETURN details;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
