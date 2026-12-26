BEGIN;

-- Keep catalog IDs stable: budgets, compositions and previous specifications
-- still reference equipment_items. The following tables describe physical stock.
CREATE SCHEMA IF NOT EXISTS inventory_private;
REVOKE ALL ON SCHEMA inventory_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA inventory_private TO authenticated;

CREATE FUNCTION inventory_private.is_case_type(p_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT lower(trim(coalesce(p_type,''))) IN ('case','cases','кейс','кейсы','flightcase')
$$;

CREATE TABLE public.inventory_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 equipment_id uuid NOT NULL REFERENCES public.equipment_items(id) ON DELETE RESTRICT,
 serial_number text CHECK (serial_number IS NULL OR length(trim(serial_number)) BETWEEN 1 AND 160),
 qr_code text GENERATED ALWAYS AS ('RM-C-' || id::text) STORED UNIQUE,
 sealed boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'in_stock' CHECK(status IN ('in_stock','maintenance','retired')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX inventory_cases_serial ON public.inventory_cases(equipment_id, lower(trim(serial_number))) WHERE serial_number IS NOT NULL;
CREATE INDEX inventory_cases_equipment ON public.inventory_cases(equipment_id);

CREATE TABLE public.equipment_serial_units (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 equipment_id uuid NOT NULL REFERENCES public.equipment_items(id) ON DELETE RESTRICT,
 serial_number text NOT NULL CHECK(length(trim(serial_number)) BETWEEN 1 AND 160),
 qr_code text GENERATED ALWAYS AS ('RM-U-' || id::text) STORED UNIQUE,
 case_id uuid REFERENCES public.inventory_cases(id) ON DELETE RESTRICT,
 status text NOT NULL DEFAULT 'in_stock' CHECK(status IN ('in_stock','maintenance','retired')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX equipment_serial_units_serial ON public.equipment_serial_units(equipment_id, lower(trim(serial_number)));
CREATE INDEX equipment_serial_units_case ON public.equipment_serial_units(case_id);
CREATE INDEX equipment_serial_units_equipment ON public.equipment_serial_units(equipment_id);

-- A case scan creates one transport-container booking plus one booking per
-- actual physical device. The snapshot of the contents survives unpacking.
CREATE TABLE public.inventory_scan_bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid NOT NULL,
 budget_id uuid NOT NULL,
 equipment_id uuid NOT NULL REFERENCES public.equipment_items(id) ON DELETE RESTRICT,
 unit_id uuid REFERENCES public.equipment_serial_units(id) ON DELETE RESTRICT,
 case_id uuid REFERENCES public.inventory_cases(id) ON DELETE RESTRICT,
 source_case_id uuid REFERENCES public.inventory_cases(id) ON DELETE RESTRICT,
 serial_number text,
 qr_code text NOT NULL,
 equipment_name text NOT NULL,
 booked_at timestamptz NOT NULL DEFAULT now(),
 booked_by uuid NOT NULL REFERENCES public.users(id),
 closed_at timestamptz,
 closed_by uuid REFERENCES public.users(id),
 disposition text CHECK(disposition IN ('returned','cancelled')),
 FOREIGN KEY(event_id,budget_id) REFERENCES public.event_budgets(event_id,id) ON DELETE RESTRICT,
 CHECK ((unit_id IS NOT NULL) <> (case_id IS NOT NULL)),
 CHECK (source_case_id IS NULL OR unit_id IS NOT NULL),
 CHECK ((closed_at IS NULL AND disposition IS NULL AND closed_by IS NULL) OR
        (closed_at IS NOT NULL AND disposition IS NOT NULL AND closed_by IS NOT NULL))
);
CREATE UNIQUE INDEX inventory_one_active_unit ON public.inventory_scan_bookings(unit_id) WHERE unit_id IS NOT NULL AND closed_at IS NULL;
CREATE UNIQUE INDEX inventory_one_active_case ON public.inventory_scan_bookings(case_id) WHERE case_id IS NOT NULL AND closed_at IS NULL;
CREATE INDEX inventory_bookings_scope ON public.inventory_scan_bookings(event_id,budget_id,booked_at);
CREATE INDEX inventory_bookings_source_case ON public.inventory_scan_bookings(source_case_id) WHERE closed_at IS NULL;

ALTER TABLE public.inventory_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipment_serial_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_scan_bookings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_cases, public.equipment_serial_units, public.inventory_scan_bookings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.inventory_cases, public.equipment_serial_units, public.inventory_scan_bookings TO authenticated;
GRANT INSERT(equipment_id,serial_number), UPDATE(serial_number,sealed,status) ON public.inventory_cases TO authenticated;
GRANT INSERT(equipment_id,serial_number), UPDATE(serial_number,case_id,status) ON public.equipment_serial_units TO authenticated;

CREATE POLICY inventory_cases_read ON public.inventory_cases FOR SELECT TO authenticated
 USING (public.app_can_access('equipment',1) OR public.app_can_access('specifications',1));
CREATE POLICY inventory_units_read ON public.equipment_serial_units FOR SELECT TO authenticated
 USING (public.app_can_access('equipment',1) OR public.app_can_access('specifications',1));
CREATE POLICY inventory_bookings_read ON public.inventory_scan_bookings FOR SELECT TO authenticated
 USING (public.app_can_access('equipment',1) OR public.app_can_access('specifications',1));
CREATE POLICY inventory_cases_create ON public.inventory_cases FOR INSERT TO authenticated WITH CHECK(public.app_can_access('equipment',2));
CREATE POLICY inventory_cases_update ON public.inventory_cases FOR UPDATE TO authenticated
 USING(public.app_can_access('equipment',2)) WITH CHECK(public.app_can_access('equipment',2));
CREATE POLICY inventory_units_create ON public.equipment_serial_units FOR INSERT TO authenticated WITH CHECK(public.app_can_access('equipment',2));
CREATE POLICY inventory_units_update ON public.equipment_serial_units FOR UPDATE TO authenticated
 USING(public.app_can_access('equipment',2)) WITH CHECK(public.app_can_access('equipment',2));

-- All physical operations share the same transaction lock. This prevents a case
-- being packed/edited during a scan and checks capacity and active bookings in
-- the database, not just in the UI.
CREATE FUNCTION inventory_private.guard_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE catalog public.equipment_items; parent public.inventory_cases; capacity numeric; current_count integer;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(861942, 1);
 SELECT * INTO catalog FROM public.equipment_items WHERE id=NEW.equipment_id;
 IF NOT FOUND OR coalesce(catalog.object_type,'physical') = 'virtual' OR catalog.rental_type = 'sublease' THEN
  RAISE EXCEPTION 'Можно зарегистрировать только собственное физическое оборудование';
 END IF;
 IF TG_TABLE_NAME = 'inventory_cases' THEN
  IF NOT inventory_private.is_case_type(catalog.type) THEN RAISE EXCEPTION 'Выбрана не модель кейса'; END IF;
  IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM public.inventory_scan_bookings WHERE case_id=OLD.id AND closed_at IS NULL) THEN
   RAISE EXCEPTION 'Кейс уже собран на мероприятие'; END IF;
  IF TG_OP='INSERT' THEN
   SELECT count(*) INTO current_count FROM public.inventory_cases WHERE equipment_id=NEW.equipment_id AND status<>'retired';
   IF current_count >= coalesce(catalog.quantity,0) THEN RAISE EXCEPTION 'Зарегистрировано всё количество кейсов из каталога'; END IF;
  ELSIF OLD.status='retired' AND NEW.status<>'retired' AND
    (SELECT count(*) FROM public.inventory_cases WHERE equipment_id=NEW.equipment_id AND status<>'retired') >= coalesce(catalog.quantity,0) THEN
   RAISE EXCEPTION 'Превышено количество кейсов';
  END IF;
  IF NEW.sealed AND NEW.status<>'in_stock' THEN RAISE EXCEPTION 'Снять пломбу перед изменением состояния'; END IF;
  RETURN NEW;
 END IF;
 IF inventory_private.is_case_type(catalog.type) THEN RAISE EXCEPTION 'Кейс регистрируется отдельно'; END IF;
 IF TG_OP='UPDATE' THEN
  IF EXISTS(SELECT 1 FROM public.inventory_scan_bookings WHERE unit_id=OLD.id AND closed_at IS NULL) THEN
   RAISE EXCEPTION 'Экземпляр уже собран на мероприятие'; END IF;
  IF OLD.case_id IS NOT NULL AND EXISTS(SELECT 1 FROM public.inventory_cases WHERE id=OLD.case_id AND sealed) THEN
   RAISE EXCEPTION 'Кейс опломбирован'; END IF;
 END IF;
 IF TG_OP='INSERT' THEN
  SELECT count(*) INTO current_count FROM public.equipment_serial_units WHERE equipment_id=NEW.equipment_id AND status<>'retired';
  IF current_count >= coalesce(catalog.quantity,0) THEN RAISE EXCEPTION 'Зарегистрировано всё количество из каталога'; END IF;
 ELSIF OLD.status='retired' AND NEW.status<>'retired' AND
   (SELECT count(*) FROM public.equipment_serial_units WHERE equipment_id=NEW.equipment_id AND status<>'retired') >= coalesce(catalog.quantity,0) THEN
  RAISE EXCEPTION 'Превышено количество оборудования';
 END IF;
 IF NEW.case_id IS NOT NULL THEN
  SELECT * INTO parent FROM public.inventory_cases WHERE id=NEW.case_id;
  IF NOT FOUND OR parent.sealed OR parent.status<>'in_stock' OR NEW.status<>'in_stock' OR
   EXISTS(SELECT 1 FROM public.inventory_scan_bookings WHERE case_id=NEW.case_id AND closed_at IS NULL) THEN
   RAISE EXCEPTION 'Кейс закрыт, недоступен или уже собран на мероприятие';
  END IF;
  -- When a default composition is configured, it defines allowed types/capacity.
  IF EXISTS(SELECT 1 FROM public.equipment_compositions WHERE parent_id=parent.equipment_id) THEN
   SELECT quantity INTO capacity FROM public.equipment_compositions
    WHERE parent_id=parent.equipment_id AND child_id=NEW.equipment_id;
   SELECT count(*) INTO current_count FROM public.equipment_serial_units
    WHERE case_id=NEW.case_id AND equipment_id=NEW.equipment_id AND id<>NEW.id;
   IF capacity IS NULL OR current_count>=capacity THEN RAISE EXCEPTION 'Тип не входит в состав кейса или вместимость исчерпана'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION inventory_private.guard_asset() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER inventory_case_guard BEFORE INSERT OR UPDATE ON public.inventory_cases
 FOR EACH ROW EXECUTE FUNCTION inventory_private.guard_asset();
CREATE TRIGGER inventory_unit_guard BEFORE INSERT OR UPDATE ON public.equipment_serial_units
 FOR EACH ROW EXECUTE FUNCTION inventory_private.guard_asset();

-- Create numbered QR identities for the existing declared case stock; no
-- manufacturer serials or contents are invented. The operator verifies them.
INSERT INTO public.inventory_cases(equipment_id)
 SELECT e.id FROM public.equipment_items e
 CROSS JOIN LATERAL generate_series(1, greatest(0,floor(coalesce(e.quantity,0))::integer))
 WHERE inventory_private.is_case_type(e.type) AND coalesce(e.object_type,'physical')<>'virtual'
   AND coalesce(e.rental_type,'rental')<>'sublease';

-- Prevent shrinking catalog quantities below the number of registered assets.
CREATE FUNCTION inventory_private.guard_catalog_quantity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE registered integer;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(861942, 1);
 SELECT (SELECT count(*) FROM public.inventory_cases WHERE equipment_id=OLD.id AND status<>'retired')
      + (SELECT count(*) FROM public.equipment_serial_units WHERE equipment_id=OLD.id AND status<>'retired') INTO registered;
 IF registered>0 AND (coalesce(NEW.quantity,0)<registered OR
    inventory_private.is_case_type(NEW.type)<>inventory_private.is_case_type(OLD.type) OR
    NEW.object_type='virtual' OR NEW.rental_type='sublease') THEN
   RAISE EXCEPTION 'Сначала проверьте зарегистрированные физические экземпляры';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION inventory_private.guard_catalog_quantity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER inventory_catalog_quantity_guard BEFORE UPDATE OF quantity,type,object_type,rental_type ON public.equipment_items
 FOR EACH ROW EXECUTE FUNCTION inventory_private.guard_catalog_quantity();

CREATE FUNCTION inventory_private.scan_asset(p_event_id uuid,p_budget_id uuid,p_code text,p_action text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.inventory_cases; u public.equipment_serial_units; booked public.inventory_scan_bookings;
 shipped boolean; returned boolean; event_status text; code text := upper(trim(p_code)); changed integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.app_can_mark_main_specification() THEN
  RAISE EXCEPTION 'Нет доступа к комплектации' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('pack','return','undo') OR code IS NULL OR length(code)>100 THEN
  RAISE EXCEPTION 'Неверное действие или QR-код'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(861942,1);
 SELECT e.status, coalesce((b.specification_state->>'equipment_shipped')::boolean,false),
  coalesce((b.specification_state->>'equipment_returned')::boolean,false)
 INTO event_status,shipped,returned FROM public.event_budgets b JOIN public.events e ON e.id=b.event_id
 WHERE b.id=p_budget_id AND e.id=p_event_id FOR UPDATE OF b;
 IF NOT FOUND OR event_status NOT IN ('Подтверждено','Выполнено') OR returned OR
    (p_action='return' AND NOT shipped) OR (p_action<>'return' AND shipped) THEN
   RAISE EXCEPTION 'Действие недоступно на текущем этапе спецификации'; END IF;

 IF p_action IN ('return','undo') THEN
  SELECT * INTO booked FROM public.inventory_scan_bookings
   WHERE event_id=p_event_id AND budget_id=p_budget_id AND upper(qr_code)=code AND closed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Этот QR не числится в текущей комплектации'; END IF;
  IF booked.source_case_id IS NOT NULL THEN RAISE EXCEPTION 'Отсканируйте весь кейс'; END IF;
  UPDATE public.inventory_scan_bookings SET closed_at=now(), closed_by=auth.uid(),
    disposition=CASE p_action WHEN 'return' THEN 'returned' ELSE 'cancelled' END
   WHERE event_id=p_event_id AND budget_id=p_budget_id AND closed_at IS NULL AND
    (id=booked.id OR (booked.case_id IS NOT NULL AND source_case_id=booked.case_id));
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
 END IF;

 SELECT * INTO c FROM public.inventory_cases WHERE qr_code='RM-C-'||lower(substr(code,6)) AND starts_with(code,'RM-C-');
 IF FOUND THEN
  IF NOT c.sealed OR c.status<>'in_stock' THEN RAISE EXCEPTION 'Проверьте содержимое и опломбируйте доступный кейс'; END IF;
  IF EXISTS(SELECT 1 FROM public.inventory_scan_bookings WHERE case_id=c.id AND closed_at IS NULL)
    OR EXISTS(SELECT 1 FROM public.equipment_serial_units x LEFT JOIN public.inventory_scan_bookings b
      ON b.unit_id=x.id AND b.closed_at IS NULL WHERE x.case_id=c.id AND (x.status<>'in_stock' OR b.id IS NOT NULL)) THEN
      RAISE EXCEPTION 'Кейс или один из приборов уже забронирован / недоступен'; END IF;
  INSERT INTO public.inventory_scan_bookings(event_id,budget_id,equipment_id,case_id,serial_number,qr_code,equipment_name,booked_by)
   SELECT p_event_id,p_budget_id,c.equipment_id,c.id,c.serial_number,c.qr_code,e.name,auth.uid() FROM public.equipment_items e WHERE e.id=c.equipment_id;
  INSERT INTO public.inventory_scan_bookings(event_id,budget_id,equipment_id,unit_id,source_case_id,serial_number,qr_code,equipment_name,booked_by)
   SELECT p_event_id,p_budget_id,x.equipment_id,x.id,c.id,x.serial_number,x.qr_code,e.name,auth.uid()
    FROM public.equipment_serial_units x JOIN public.equipment_items e ON e.id=x.equipment_id WHERE x.case_id=c.id;
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed+1;
 END IF;
 SELECT * INTO u FROM public.equipment_serial_units WHERE qr_code='RM-U-'||lower(substr(code,6)) AND starts_with(code,'RM-U-');
 IF NOT FOUND THEN RAISE EXCEPTION 'QR-код не найден'; END IF;
 IF u.status<>'in_stock' OR u.case_id IS NOT NULL OR EXISTS(SELECT 1 FROM public.inventory_scan_bookings WHERE unit_id=u.id AND closed_at IS NULL) THEN
  RAISE EXCEPTION 'Прибор недоступен, находится в кейсе или уже собран'; END IF;
 INSERT INTO public.inventory_scan_bookings(event_id,budget_id,equipment_id,unit_id,serial_number,qr_code,equipment_name,booked_by)
  SELECT p_event_id,p_budget_id,u.equipment_id,u.id,u.serial_number,u.qr_code,e.name,auth.uid() FROM public.equipment_items e WHERE e.id=u.equipment_id;
 RETURN 1;
END $$;
REVOKE ALL ON FUNCTION inventory_private.scan_asset(uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION inventory_private.scan_asset(uuid,uuid,text,text) TO authenticated;
CREATE FUNCTION public.scan_inventory_asset(p_event_id uuid,p_budget_id uuid,p_code text,p_action text)
RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
 SELECT inventory_private.scan_asset(p_event_id,p_budget_id,p_code,p_action)
$$;
REVOKE ALL ON FUNCTION public.scan_inventory_asset(uuid,uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.scan_inventory_asset(uuid,uuid,text,text) TO authenticated;

-- An unresolved physical booking must not be silently abandoned by closing a
-- specification. The existing shipment/return actions retain their authority.
CREATE FUNCTION inventory_private.guard_return_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF coalesce((NEW.specification_state->>'equipment_returned')::boolean,false)
 AND NOT coalesce((OLD.specification_state->>'equipment_returned')::boolean,false)
 AND EXISTS(SELECT 1 FROM public.inventory_scan_bookings WHERE budget_id=NEW.id AND closed_at IS NULL) THEN
  RAISE EXCEPTION 'Сначала примите все экземпляры во вкладке QR-комплектация'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION inventory_private.guard_return_completion() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER inventory_return_guard BEFORE UPDATE OF specification_state ON public.event_budgets
 FOR EACH ROW EXECUTE FUNCTION inventory_private.guard_return_completion();

NOTIFY pgrst,'reload schema';
COMMIT;
