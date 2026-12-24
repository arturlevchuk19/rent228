set local lock_timeout = '5s';

-- Send only an invalidation. Readers fetch amounts through their existing access-checked RPCs.
create policy accounting_report_receive on realtime.messages
for select to authenticated
using (
  extension = 'broadcast'
  and (select realtime.topic()) = 'accounting:report'
  and (select public.employee_claim_active())
  and ((select public.app_can_access('personnel-report', 1)) or (select public.app_can_access('payments', 1)))
);

create function public.notify_accounting_report() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'accounting:report', true);
  return null;
exception when others then
  -- A realtime outage must not block an accounting transaction.
  raise warning 'Accounting notification unavailable: %', SQLSTATE;
  return null;
end;
$$;
revoke all on function public.notify_accounting_report() from public, anon, authenticated;

-- One notification per statement even for bulk updates.
do $$
declare source text;
begin
  foreach source in array array['events','employee_claims','employee_claim_settings',
    'personnel_report_payouts','personnel_movements','personnel_closings','personnel',
    'event_budgets','budget_items','venues','accounting_event_markers','accounting_work_corrections']
  loop
    execute format('create trigger notify_accounting_report after insert or update or delete on public.%I
      for each statement execute function public.notify_accounting_report()', source);
  end loop;
end;
$$;
