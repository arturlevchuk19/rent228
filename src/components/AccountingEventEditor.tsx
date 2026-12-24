import { buildPersonnelReport, eventWorkTotals } from '../lib/personnelPaymentsReport';
import { EventWorkTotals } from './EventWorkTotals';
import { useEffect, useRef, useState } from 'react';
import { type EventBudget } from '../lib/eventBudgets';
import { normalizeProjectDetails, validateProjectDetails, type EventProjectDetails } from '../lib/eventProject';
import { documentPeopleWorks, type PeopleDirectoryEntry, type PeopleWork } from '../lib/eventPeople';
import { type BudgetItem } from '../lib/events';
import { getErrorMessage } from '../lib/errors';
import type { ClaimEvent, EmployeeClaim } from '../lib/employeeClaims';
import { supabase } from '../lib/supabase';
import { EventPeoplePanel, type StaffTemplate } from './EventPeoplePanel';

interface EventAccountingData { details: unknown; personnel: PeopleDirectoryEntry[]; catalog: PeopleWork[] }

interface BudgetSnapshot {
  eventId: string;
  budgets: EventBudget[];
  items: BudgetItem[];
  assigned: Pick<PeopleDirectoryEntry, 'id' | 'full_name' | 'employment_type'>[];
}

export function AccountingEventEditor({ editorUpdates, event, editable, refreshSignal, addCategoryRequest, onPendingChange, claims, onOpenClaim }: { editorUpdates: EventTarget; event: ClaimEvent; editable: boolean; refreshSignal?: number; addCategoryRequest?: number; onPendingChange?: (eventId: string, pending: boolean) => void; claims: EmployeeClaim[]; onOpenClaim: (claim: EmployeeClaim) => void }) {
  const changed = useRef(0);
  const [backgroundRefresh, setBackgroundRefresh] = useState(0);
  useEffect(() => {
    const refresh = () => setBackgroundRefresh(value => value + 1);
    editorUpdates.addEventListener('refresh', refresh);
    return () => editorUpdates.removeEventListener('refresh', refresh);
  }, [editorUpdates]);
  const [context, setContext] = useState<EventAccountingData>();
  const [project, setProject] = useState<EventProjectDetails>();
  const [snapshot, setSnapshot] = useState<BudgetSnapshot>();
  const currentBudget = snapshot?.eventId === event.id ? snapshot : undefined;
  const { budgets = [], assigned = [], items = [] } = currentBudget ?? {};
  const [templates, setTemplates] = useState<StaffTemplate[]>([]);
  const [error, setError] = useState('');
  const [budgetError, setBudgetError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [retry, setRetry] = useState(0);
  const budgetLoading = !currentBudget && !budgetError;

  useEffect(() => {
    let current = true;
    supabase.rpc('accounting_event_open', { p_event: event.id }).then(({ data, error }) => {
      if (!current) return;
      if (error) { setError(getErrorMessage(error)); return; }
      setContext(data); setProject(normalizeProjectDetails(data.details)); setError('');
    });
    return () => { current = false; };
  }, [event.id, retry]);
  useEffect(() => {
    // Refresh a clean editor after another accountant changes an assignment.
    if (!context || !project || JSON.stringify(project) !== JSON.stringify(normalizeProjectDetails(context.details))) return;
    let active = true;
    const revision = changed.current;
    supabase.rpc('accounting_event_open', { p_event: event.id }).then(({ data, error }) => {
      if (active && !error && changed.current === revision && JSON.stringify(context) !== JSON.stringify(data)) {
        setContext(data);
        setProject(normalizeProjectDetails(data.details));
      }
    });
    return () => { active = false; };
    // Only external edits trigger refresh. Local drafts are compared against the loaded snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, refreshSignal, backgroundRefresh]);

  useEffect(() => {
    let current = true;
    // Keep the last complete estimate visible while the next one is in flight.
    supabase.rpc('accounting_event_budget', { p_event: event.id }).then(({ data, error }) => {
      if (!current) return;
      if (error) setBudgetError(getErrorMessage(error));
      else {
        const next: BudgetSnapshot = { eventId: event.id, budgets: data.budgets, items: data.items, assigned: data.assigned };
        setSnapshot(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
        setBudgetError('');
      }
    });
    return () => { current = false; };
  }, [event.id, refreshSignal, backgroundRefresh, retry]);

  useEffect(() => {
    let active = true;
    supabase.from('accounting_staff_templates').select('id,name,personnel_ids').order('name').then(({ data, error }) => {
      if (active && !error) setTemplates(data ?? []);
    });
    return () => { active = false; };
  }, []);

  const dirty = Boolean(context && project && JSON.stringify(project) !== JSON.stringify(normalizeProjectDetails(context.details)));
  const validationError = dirty && project ? validateProjectDetails(project, event.event_date, event.event_end_date || '') : null;

  useEffect(() => {
    if (!dirty) return;
    onPendingChange?.(event.id, true);
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => {
      onPendingChange?.(event.id, false);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty, event.id, onPendingChange]);

  useEffect(() => {
    if (!editable || !context || !project || !dirty || saving || validationError || saveError) return;
    const timer = window.setTimeout(async () => {
      changed.current++;
      setSaving(true);
      try {
        const { data, error } = await supabase.rpc('accounting_event_save', {
          p_event: event.id, p_previous: context.details,
          p_details: { people: project.people, transport: project.transport, people_works: project.people_works ?? [],
            people_budget_id: project.people_budget_id, people_work_order: project.people_work_order },
        });
        if (error) throw error;
        setContext(current => current && { ...current, details: data });
        // A later edit stays in the draft and is saved against this new server snapshot.
        setProject(current => current === project ? normalizeProjectDetails(data) : current);
      } catch (caught) { setSaveError(getErrorMessage(caught)); }
      finally { setSaving(false); }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [editable, context, project, dirty, saving, validationError, saveError, event.id]);

  if (!context || !project) return error
    ? <p role="alert" className="text-sm text-red-300">{error} <button type="button" className="underline" onClick={() => { setError(''); setRetry(count => count + 1); }}>Повторить</button></p>
    : <p role="status" className="text-sm text-gray-400">Загрузка расчёта…</p>;

  const budget = budgets.find(row => row.id === project.people_budget_id) ?? budgets.find(row => row.is_primary) ?? budgets[0];
  const update = <K extends keyof EventProjectDetails>(key: K, value: EventProjectDetails[K]) => {
    changed.current++;
    setProject(current => current && { ...current, [key]: value });
    setSaveError('');
  };

  const [result] = buildPersonnelReport({
    events: [{ ...event, settings: {}, details: { ...project }, budgets, items }],
    claims: claims.filter(claim => claim.state === 'approved' || claim.state === 'paid')
      .map(claim => ({ ...claim, date: event.event_date })),
  }).events;

  return <div className="space-y-3">
    <EventPeoplePanel workSummary={budgetLoading ? 'Загрузка итогов…' : budgetError ? 'Итоги недоступны' : <EventWorkTotals {...eventWorkTotals(result)} />}
      eventDate={event.event_date} people={project.people} personnel={context.personnel} assigned={assigned} templates={templates}
      onSaveTemplate={editable ? async (name, ids) => {
        const { data, error } = await supabase.from('accounting_staff_templates').insert({ name, personnel_ids: ids }).select('id,name,personnel_ids').single();
        if (error) throw error;
        setTemplates(current => [...current, data]);
      } : undefined}
      works={budget ? documentPeopleWorks(items, budget) : []} catalogWorks={context.catalog}
      editable={editable} error={budgetError} onChange={rows => update('people', rows)} budgets={budgets}
      selectedBudgetId={budget?.id ?? ''} onBudgetChange={id => update('people_budget_id', id)}
      customWorks={project.people_works} onCustomWorksChange={rows => update('people_works', rows)}
      workOrder={project.people_work_order} onWorkOrderChange={order => update('people_work_order', order)}
      claims={claims} onOpenClaim={onOpenClaim} loadingWorks={budgetLoading} transport={project.transport} manualCategoryPrices addCategoryRequest={addCategoryRequest}
      onTransportChange={editable ? rows => update('transport', rows) : undefined} />
    {saving && <p role="status" className="text-xs text-gray-400">Сохранение…</p>}
    {validationError && <p role="alert" className="text-sm text-red-300">{validationError}</p>}
    {saveError && <p role="alert" className="text-sm text-red-300">Не удалось сохранить расчёт. {saveError}{' '}
      <button type="button" className="min-h-11 underline" onClick={() => setSaveError('')}>Повторить</button></p>}
  </div>;
}
