BEGIN;

CREATE FUNCTION public.accounting_claim_vehicle_accrual(p_claim uuid, p_revision integer, p_line integer, p_price numeric)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  claim public.employee_claims%ROWTYPE;
  vehicle public.garage_vehicles%ROWTYPE;
  owner_name text;
  line jsonb;
  details jsonb;
  trips jsonb;
  trip_id text;
BEGIN
  IF NOT public.employee_claim_active() OR NOT public.app_can_access('payments', 2) THEN
    RAISE EXCEPTION 'Нет доступа' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO claim FROM public.employee_claims WHERE id = p_claim FOR UPDATE;
  IF NOT FOUND OR claim.state NOT IN ('approved', 'paid') OR claim.event_id IS NULL THEN
    RAISE EXCEPTION 'Сначала утвердите заявку на доставку';
  END IF;
  IF claim.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Заявка уже изменена. Обновите список.';
  END IF;
  line := claim.lines->p_line;
  IF p_line IS NULL OR p_line < 0 OR line->>'kind' IS DISTINCT FROM 'trip' OR nullif(line->>'vehicle_id','') IS NULL THEN
    RAISE EXCEPTION 'В заявке должен быть указан автомобиль';
  END IF;
  IF p_price IS NULL OR NOT (p_price > 0 AND p_price <= 10000000) OR p_price <> round(p_price, 2) THEN
    RAISE EXCEPTION 'Укажите стоимость поездки больше нуля с точностью до копеек';
  END IF;

  SELECT project_details INTO STRICT details FROM public.events WHERE id = claim.event_id FOR UPDATE;
  trips := coalesce(details->'transport', '[]'::jsonb);
  trip_id := 'claim-vehicle:' || claim.id || ':' || p_line;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(trips) t(item)
    WHERE t.item->>'id' = trip_id OR (
      t.item->>'vehicle_id' = line->>'vehicle_id'
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(t.item #> '{journey,drivers}') = 'array' THEN t.item #> '{journey,drivers}'
               WHEN jsonb_typeof(t.item #> '{journey,driver}') = 'object' THEN jsonb_build_array(t.item #> '{journey,driver}')
               ELSE '[]'::jsonb END
        ) d(item)
        WHERE d.item->>'id' = claim.personnel_id::text
          AND d.item->'kilometers' = line->'kilometers'
      )
    )
  ) THEN RETURN false; END IF;

  SELECT * INTO vehicle FROM public.garage_vehicles WHERE id = (line->>'vehicle_id')::uuid AND category = 'cargo';
  SELECT full_name INTO owner_name FROM public.personnel WHERE id = vehicle.owner_personnel_id;
  IF owner_name IS NULL THEN
    RAISE EXCEPTION 'Укажите владельца грузового автомобиля в гараже';
  END IF;

  trips := trips || jsonb_build_array(jsonb_build_object(
    'id', trip_id, 'vehicle_id', vehicle.id,
    'vehicle', concat_ws(' · ', vehicle.name, nullif(vehicle.plate_number, '')),
    'category', vehicle.category, 'employment_type', vehicle.fleet_group,
    'driver', '', 'notes', '', 'trip_price', p_price,
    'journey', jsonb_build_object('work_name', line->>'work_name',
      'owner', jsonb_build_object('id', vehicle.owner_personnel_id, 'name', owner_name))
  ));
  PERFORM set_config('app.accounting_event_write', claim.event_id::text, true);
  UPDATE public.events SET project_details = jsonb_set(coalesce(details, '{}'::jsonb), '{transport}', trips)
  WHERE id = claim.event_id;
  PERFORM set_config('app.accounting_event_write', '', true);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.accounting_claim_vehicle_accrual(uuid,integer,integer,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_claim_vehicle_accrual(uuid,integer,integer,numeric) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
