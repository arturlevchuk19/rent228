-- Only the linked employee's postings. No caller-supplied personnel ID.
create function public.my_payment_history(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  who uuid;
  cutoff text;
  last_month text := to_char(p_month,'YYYY-MM');
  stop_date date := p_month + interval '1 month';
begin
  if not public.employee_claim_active() or auth.uid() is null then
    raise exception 'Нет доступа' using errcode='42501';
  end if;
  select id into who from public.personnel where account_user_id=auth.uid();
  if who is null then raise exception 'Учётная запись не привязана к сотруднику'; end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1 then
    raise exception 'Выберите месяц';
  end if;
  select coalesce(to_char(max(through_month),'YYYY-MM'),'') into cutoff from public.personnel_closings;
  return (
    with frozen as (
      select key ym, value report from public.personnel_closings c
      cross join lateral jsonb_each(c.reports) where key<=last_month
    ), sources as (
      select ym, e->>'id' id, e->>'event_date' posting_date, e->'details' details
      from frozen cross join lateral jsonb_array_elements(report->'events') e
      union all
      select left(event_date,7), id::text, event_date, project_details
      from public.events where status='Выполнено' and left(event_date,7)>cutoff
        and event_date<stop_date::text and event_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ), claims as (
      select ym, c from frozen cross join lateral jsonb_array_elements(report->'claims') c
      where c->>'personnel_id'=who::text
      union all
      select m.ym, jsonb_build_object('id',a.id,'event_id',a.event_id,'state',a.state,
        'date',d.posting_date,'lines',a.lines,'personnel_id',who,'employee_name',a.employee_name)
      from public.employee_claims a
      cross join lateral (select (coalesce(a.approved_at,a.submitted_at,a.created_at) at time zone 'Europe/Minsk')::date posting_date) d
      left join sources s on s.id=a.event_id::text
      cross join lateral (
        select coalesce(s.ym,to_char(d.posting_date,'YYYY-MM')) ym
        union
        select to_char(left(l->>'starts_at',10)::date + delta,'YYYY-MM')
        from jsonb_array_elements(a.lines) l cross join generate_series(-1,1) delta
        where a.event_id is null and l->>'kind'='warehouse' and l->>'starts_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
      ) m
      where a.personnel_id=who and a.state in ('approved','paid')
        and (a.event_id is null or s.id is not null) and m.ym>cutoff and m.ym<=last_month
    ), scoped as (
      select s.*,
        (select jsonb_agg((p - 'comment' - 'contract_amount') ||
          case when jsonb_typeof(p->'contract_amount')='string' then '{"contract_amount":""}'::jsonb else '{}'::jsonb end order by n)
         from jsonb_array_elements(case when jsonb_typeof(details->'people')='array' then details->'people' else '[]' end)
           with ordinality as people(p,n) where p->>'personnel_id'=who::text) people,
        (select jsonb_agg(jsonb_build_object('id',t->'id','vehicle_id',t->'vehicle_id','vehicle',t->'vehicle',
          'category',t->'category','journey',jsonb_build_object('work_name',j->'work_name','drivers',coalesce(ds,'[]'))
          || case when mine then j - 'drivers' - 'driver' else '{"owner_payout":0}'::jsonb end)
          || case when mine then jsonb_build_object('trip_price',t->'trip_price','employment_type',t->'employment_type')
             else '{}'::jsonb end order by n)
         from jsonb_array_elements(case when jsonb_typeof(details->'transport')='array' then details->'transport' else '[]' end)
           with ordinality as trips(t,n)
         cross join lateral (select t->'journey' j, t#>>'{journey,owner,id}'=who::text mine) trip
         cross join lateral (select jsonb_agg(driver order by pos) ds from jsonb_array_elements(
           case when jsonb_typeof(j->'drivers')='array' then j->'drivers' else jsonb_build_array(j->'driver') end)
           with ordinality as drivers(driver,pos) where driver->>'id'=who::text) own
         where mine or ds is not null) transport
      from sources s
    ), events as (
      select ym,jsonb_build_object('id',id,'name','','event_date',posting_date,'settings','{}'::jsonb,
        'items','[]'::jsonb,'budgets','[]'::jsonb,'details',jsonb_build_object('people',coalesce(people,'[]'),
        'transport',coalesce(transport,'[]'))) event
      from scoped s where people is not null or transport is not null or exists
        (select 1 from claims where c->>'event_id'=s.id and claims.ym=s.ym)
    ), months as (select ym from events union select ym from claims)
    select jsonb_build_object('personnel_id',who,'reports',coalesce((
      select jsonb_object_agg(m.ym,jsonb_build_object(
        'driver_rate',coalesce((select report->'driver_rate' from frozen where ym=m.ym),
          (select to_jsonb(driver_rate) from public.employee_claim_settings where id),'0.25'::jsonb),
        'events',coalesce((select jsonb_agg(event) from events where ym=m.ym),'[]'),
        'claims',coalesce((select jsonb_agg(c order by c->>'id') from claims where ym=m.ym),'[]')))
      from months m),'{}'),
      'payouts',coalesce((select jsonb_agg((to_jsonb(p)-array['created_by','paid_by','void_by']) ||
        jsonb_build_object('date',period_date)) from public.personnel_report_payouts p
        where personnel_id=who and period_date<stop_date),'[]'),
      'moves',coalesce((select jsonb_agg(to_jsonb(m)-array['created_by','void_by','note'])
        from public.personnel_movements m where personnel_id=who and period_date<stop_date),'[]'))
  );
end;
$$;
revoke all on function public.my_payment_history(date) from public, anon;
grant execute on function public.my_payment_history(date) to authenticated;
notify pgrst, 'reload schema';
