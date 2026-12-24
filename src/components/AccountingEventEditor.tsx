import { Users, Truck, Receipt } from 'lucide-react';
import { accountingSummary } from '../lib/accountingSummary';
import { AccountingExpenseGroups } from './AccountingExpenseGroups';
import { AccountingWorkCorrections } from './AccountingWorkCorrections';
import { LoadingSkeleton } from './LoadingSkeleton';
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

export function AccountingEventEditor({ editorUpdates, event, editable, refreshSignal, onProject, onChanged, onPendingChange, claims, onOpenClaim }: { editorUpdates: EventTarget; event: ClaimEvent; editable: boolean; refreshSignal?: number; onProject: (id: string, project: EventProjectDetails) => void; onChanged: () => void; onPendingChange?: (eventId: string, pending: boolean) => void; claims: EmployeeClaim[]; onOpenClaim: (claim: EmployeeClaim) => void }) {
  const changed = useRef(0);
  const [backgroundRefresh, setBackgroundRefresh] = useState(0);
  useEffect(() => {
    const refresh = () => setBackgroundRefresh(value => value + 1);
    editorUpdates.addEventListener('refresh', refresh);
    return () => editorUpdates.removeEventListener('refresh', refresh);
  }, [editorUpdates]);
  const [context, setContext] = useState<EventAccountingData>();
  const [project, setProject] = useState<EventProjectDetails>();
  const [section, setSection] = useState('Персонал');
  useEffect(() => { if (project) onProject(event.id, project); }, [project, event.id, onProject]);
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
    : <LoadingSkeleton shape="form" label="Загрузка расчёта…" />;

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

  const summary = accountingSummary(project.people, project.transport, claims);
  const cards = [
    { label: 'Персонал', amount: summary.staff, Icon: Users },
    { label: 'Транспорт', amount: summary.transport, Icon: Truck },
    { label: 'Расходы', amount: summary.expenses, Icon: Receipt },
  ];
  return <div className="space-y-4">
    <div className="grid gap-2 sm:grid-cols-3">
      {cards.map(({ label, amount, Icon }) => <button key={label} type="button" onClick={() => setSection(label)}
        className="flex min-w-0 flex-wrap items-center gap-x-3 rounded-xl border border-gray-800 bg-gray-800/50 px-3 py-3 text-left hover:border-gray-600 sm:p-4">
        <Icon className="h-5 w-5 shrink-0 text-accent-400" />
        <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-1 sm:block">
          <span className="block text-xs text-gray-300">{label}</span>
          <strong className="block break-words text-sm tabular-nums sm:mt-1 sm:text-base">{amount.toLocaleString('ru-RU')} BYN</strong>
        </span>
      </button>)}
    </div>
    <nav aria-label={`Расчёт: ${event.name}`} className="flex flex-wrap gap-x-3 border-b border-gray-800">
      {['Персонал', 'Транспорт', 'Расходы', 'Корректировки'].map(label =>
        <button key={label} type="button" aria-pressed={section === label} onClick={() => setSection(label)}
          className={`min-h-11 border-b-2 px-2 text-sm ${section === label ? 'border-accent-500 font-semibold text-gray-100' : 'border-transparent text-gray-400 hover:text-white'}`}>{label}</button>)}
    </nav>
    <div hidden={section !== 'Персонал' && section !== 'Транспорт'}>
    <EventPeoplePanel eventName={event.name} transportOnly={section === 'Транспорт'} workSummary={budgetLoading ? 'Загрузка итогов…' : budgetError ? 'Итоги недоступны' : <EventWorkTotals {...eventWorkTotals(result)} />}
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
      claims={claims} onOpenClaim={onOpenClaim} loadingWorks={budgetLoading} transport={project.transport} manualCategoryPrices
      onTransportChange={editable ? rows => update('transport', rows) : undefined} />
    </div>
    {section === 'Расходы' && <>
      {!claims.some(c => ['approved', 'paid'].includes(c.state) && c.lines.some(l => ['expense','allowance'].includes(l.kind))) &&
        <p className="py-4 text-sm text-gray-400">Утверждённых расходов пока нет.</p>}
      <AccountingExpenseGroups insideEvent claims={claims} onOpen={onOpenClaim} />
    </>}
    {section === 'Корректировки' && <AccountingWorkCorrections eventId={event.id} review archived={false}
      canReview={editable && !dirty && !saving} onChanged={onChanged} />}
    {saving && <p role="status" className="text-xs text-gray-400">Сохранение…</p>}
    {validationError && <p role="alert" className="text-sm text-red-300">{validationError}</p>}
    {saveError && <p role="alert" className="text-sm text-red-300">Не удалось сохранить расчёт. {saveError}{' '}
      <button type="button" className="min-h-11 underline" onClick={() => setSaveError('')}>Повторить</button></p>}
  </div>;
}
