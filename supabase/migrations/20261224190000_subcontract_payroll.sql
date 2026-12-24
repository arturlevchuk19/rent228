alter table public.work_items add column is_subcontract boolean not null default false;
alter table public.budget_items add column subcontract_override boolean;
comment on column public.budget_items.subcontract_override is 'NULL inherits work_items.is_subcontract; false pays staff, true excludes from payroll.';

update public.work_items set is_subcontract = true
where lower(btrim(name)) in ('диджей','промышленный альпинист');

-- Preserve existing access checks, ownership and the report projections.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('public.personnel_payments_report(date)', $a$'work_item', jsonb_build_object('name', w.name)$a$,
      $b$'subcontract_override', i.subcontract_override, 'work_item', jsonb_build_object('name', w.name, 'is_subcontract', w.is_subcontract)$b$),
    ('public.accounting_event_budget(uuid)', $a$jsonb_build_object('name',w.name)$a$,
      $b$jsonb_build_object('name',w.name,'is_subcontract',w.is_subcontract)$b$),
    ('public.accounting_my_accruals()', $a$'id', coalesce(i.work_item_id, i.id),$a$,
      $b$'id', coalesce(i.work_item_id, i.id), 'is_subcontract', coalesce(i.subcontract_override,w.is_subcontract,false),$b$),
    ('public.copy_event_budget(uuid,uuid,text)', 'name,sku,unit,marker_color)', 'name,sku,unit,marker_color,subcontract_override)')
  ) as patches(signature, before_text, after_text)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if strpos(definition,patch.before_text) = 0 then raise exception 'Unexpected definition of %',patch.signature; end if;
    definition := replace(definition,patch.before_text,patch.after_text);
    if patch.signature like 'public.copy_event_budget%' then
      if strpos(definition,'row_data.marker_color)') = 0 then raise exception 'Unexpected copy values'; end if;
      definition := replace(definition,'row_data.marker_color)','row_data.marker_color,row_data.subcontract_override)');
    end if;
    execute definition;
  end loop;
end
$migration$;
notify pgrst, 'reload schema';
