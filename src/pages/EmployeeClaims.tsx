import { accountingSummary } from '../lib/accountingSummary';
import { normalizeProjectDetails, type EventProjectDetails } from '../lib/eventProject';
import { supabase } from '../lib/supabase';
import { Truck, Users, MapPin } from 'lucide-react';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { watchAccountingChanges } from '../lib/accountingLive';
import { ClaimDeliveryVehiclePicker } from '../components/ClaimDeliveryVehiclePicker';
import { deliveryCategory } from '../lib/eventPeople';
import { AccountingEventMarker } from '../components/AccountingEventMarker';
import { AccountingEventEditor } from '../components/AccountingEventEditor';
import { accountingMonth, AccountingExpenseGroups } from '../components/AccountingExpenseGroups';
import { AccountingWorkCorrections, PersonalAccountingWork } from '../components/AccountingWorkCorrections';
import { TripFields } from '../components/TripFields';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Plus, X, Trash2, History, Settings, ChevronDown, Search, Copy } from 'lucide-react';
import { useAuth } from '../contexts/authContext';
import { canAccess } from '../lib/roles';
import { getErrorMessage } from '../lib/errors';
import { MobileHeaderContent } from '../components/MobileHeaderContent';
import { saveAccountingEventMarker, type AccountingMarkerColor, claimBootstrap,claimWorks,listClaims,findClaimById,saveClaim,submitClaimCorrection,accrueClaimVehicle,deleteClaimDraft,reviewClaim,claimHistory,saveClaimRates,uploadClaimReceipt,openClaimReceipt,minskToday,minskInput,lineEstimate,claimLineError,sumClaimAmounts,CLAIM_STATES,type EmployeeClaim,type ClaimBootstrap,type ClaimLine,type ClaimKind,type ClaimRates,type ClaimPerson } from '../lib/employeeClaims';
import { Calendar } from './Calendar';
import { PeoplePicker } from '../components/PeoplePicker';
import { ClaimPersonPicker } from '../components/ClaimPersonPicker';
import { dayNumber, eventOverlapsMonth } from '../lib/calendar';
import { searchInputProps } from '../lib/searchInput';
import { accountingWorkLabel, isHourlyClaimWork } from '../lib/installationWork';
const claimTone = {
  draft: 'bg-gray-800 text-gray-300',
  submitted: 'bg-accent-900 text-accent-300',
  approved: 'bg-sky-950 text-sky-200',
  paid: 'bg-emerald-950 text-emerald-200',
  rejected: 'bg-red-950 text-red-200',
};
const input='min-h-11 w-full min-w-0 rounded-xl border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-100 transition-colors hover:border-gray-600 focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 disabled:opacity-70';
const primary='min-h-11 rounded-lg bg-accent-500 px-4 py-2 text-sm font-semibold text-gray-950 hover:bg-accent-400 disabled:opacity-40';
const secondary='min-h-11 rounded-lg border border-gray-700 px-3 py-2 text-sm text-gray-200 hover:bg-gray-800 disabled:opacity-40';
const money=(value:number)=>value.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=(value:string)=>new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Minsk'});
const eventLabel = (venue: string | null | undefined, name: string, eventDate: string) =>
  [venue?.trim() || name, dayNumber(eventDate) === null ? '' : eventDate.split('-').reverse().join('/')].filter(Boolean).join(' ');
const lineNames:Record<ClaimKind,string>={warehouse:'Работа на складе',time:'Рабочее время',trip:'Поездка (водитель)',expense:'Хозрасход с чеком',allowance:'Расходы / другие выплаты'};
type ClaimDraftLine = ClaimLine & { employeeReceipts?: Record<string, string> };
const isExpenseKind = (kind?: ClaimKind): kind is 'allowance' | 'expense' => kind === 'allowance' || kind === 'expense';
const maxClaimLines = 100;

const accountingClaimKinds = [
  ['time', 'Работа на площадке'], ['trip', 'Доставка оборудования'],
  ['warehouse', 'Работа на складе'],
  ['allowance', 'Расходы'], ['expense', 'Хозрасходы'],
] as const;

export function Accounting({ refreshSignal, onPendingChange }: { refreshSignal?: number; onPendingChange?: (eventId: string, pending: boolean) => void }) {
  return <EmployeeClaims review refreshSignal={refreshSignal} onPendingChange={onPendingChange} />;
}
export function EmployeeClaims({review=false, refreshSignal, onPendingChange}:{review?:boolean; refreshSignal?: number; onPendingChange?: (eventId: string, pending: boolean) => void}){
 const {user}=useAuth();const manager=review&&canAccess(user,'payments',2);
 const [boot,setBoot]=useState<ClaimBootstrap|null>(null),[rows,setRows]=useState<EmployeeClaim[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[filter,setFilter]=useState('all'),[search,setSearch]=useState('');
 const [tab, setTab] = useState<'events' | 'warehouse' | 'requests' | 'moderation' | 'archive'>('events');
 const [refresh, setRefresh] = useState(0);
 // Open editors also need to check assignments when the event list has not changed.
 const [editorUpdates] = useState(() => new EventTarget());
 const [eventSearch, setEventSearch] = useState('');
 const [eventSearchOpen, setEventSearchOpen] = useState(false);
 const eventSearchButton = useRef<HTMLButtonElement>(null);
 const eventSearchInput = useRef<HTMLInputElement>(null);
 const closeEventSearch = () => {
   flushSync(() => { setEventSearch(''); setEventSearchOpen(false); });
   eventSearchButton.current?.focus();
 };
 const [chooseClaimKind, setChooseClaimKind] = useState(false);
 const [period, setPeriod] = useState(() => {
   const [year, month] = minskToday().split('-').map(Number);
   return { year, month: month - 1 };
 });
 const month = `${String(period.year).padStart(4, '0')}-${String(period.month + 1).padStart(2, '0')}`;
 const [editor,setEditor]=useState<{claim:EmployeeClaim|null;kind?:ClaimKind}|null>(null),[ratesOpen,setRatesOpen]=useState(false);
 const requestId = useRef(0);
 const load = useCallback(async (background = false) => {
   const id = ++requestId.current;
   if (!background) setLoading(true);
   try {
     const [context, claims] = await Promise.all([claimBootstrap(), listClaims(review ? undefined : user?.id)]);
     if (id !== requestId.current) return;
     setBoot(previous => background && JSON.stringify(previous) === JSON.stringify(context) ? previous : context);
     setRows(previous => background && JSON.stringify(previous) === JSON.stringify(claims) ? previous : claims);
     setError('');
     if (background) editorUpdates.dispatchEvent(new Event('refresh'));
   } catch (caught) {
     if (id === requestId.current) setError(getErrorMessage(caught));
   } finally {
     if (id === requestId.current) setLoading(false);
   }
 }, [review, user?.id, editorUpdates]);
 useEffect(() => {
   void load();
   const sequence = requestId;
   return () => { sequence.current++; };
 }, [load, refreshSignal]);
 useEffect(() => {
   if (review && user?.id) return watchAccountingChanges(() => load(true));
 }, [load, review, user?.id]);
 const updateEventMarker = async (eventId: string, color: AccountingMarkerColor | null) => {
   await saveAccountingEventMarker(eventId, color);
   setBoot(current => current && {
     ...current,
     events: current.events.map(event => event.id === eventId ? { ...event, accounting_marker_color: color } : event),
   });
 };
 const visible=rows.filter(row =>
   (tab === 'archive' ? row.state === 'rejected' || row.state === 'paid' :
     row.state === 'submitted' || row.state === 'draft') &&
   (!review || accountingMonth(tab === 'archive' ? row.paid_at ?? row.updated_at : row.submitted_at ?? row.created_at) === month) &&
   (filter==='all'||row.state===filter) &&
   `${row.employee_name} ${row.event_name} ${row.lines.map(line => line.description || line.work_name || '').join(' ')}`
     .toLocaleLowerCase('ru-RU').includes(search.trim().toLocaleLowerCase('ru-RU')));
 const canCreate = Boolean(boot && (manager ? boot.people.length || boot.personnel : boot.personnel));
 const selectTab = (next: typeof tab) => { setTab(next); setFilter('all'); };
 return <div className="accounting-page space-y-4">
  {!review && <div className="flex flex-wrap items-center justify-between gap-2">
    <nav aria-label="Разделы расчётов" className="flex items-center gap-1 rounded-xl border border-gray-800 bg-gray-900 p-1">
      {([['events', 'Начисления'], ['requests', 'Заявки']] as const).map(([key, label]) => {
        const active = key === 'events' ? tab === 'events' : tab !== 'events';
        return <button type="button" key={key} aria-pressed={active} onClick={() => selectTab(key)}
          className={`min-h-11 rounded-lg px-2.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 sm:px-4 ${active ? 'bg-gray-800 text-white' : 'text-gray-300 hover:bg-gray-800/50 hover:text-white'}`}>
          {label}
        </button>;
      })}
    </nav>
    <button type="button" disabled={!canCreate} aria-haspopup="dialog"
      className={`${primary} inline-flex shrink-0 items-center gap-2`}
      onClick={() => setChooseClaimKind(true)}>
      <Plus aria-hidden="true" className="h-4 w-4" />Добавить
    </button>
  </div>}
  {!review && tab !== 'events' && <nav aria-label="Состояния заявок" className="flex flex-wrap gap-x-4 gap-y-1 border-b border-gray-800">
    {([['requests', 'Текущие'], ['moderation', 'Модерация'], ['archive', 'Архив']] as const).map(([key, label]) =>
      <button type="button" key={key} aria-pressed={tab === key}
        className={`min-h-11 border-b-2 px-1 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 ${tab === key ? 'border-accent-500 text-accent-300' : 'border-transparent text-gray-300 hover:text-white'}`}
        onClick={() => selectTab(key)}>{label}</button>)}
  </nav>}
  {review && <MobileHeaderContent slot="afterTitle">
    <button type="button" aria-label="Добавить заявку" title="Добавить заявку" disabled={!canCreate}
      className="inline-flex h-11 w-11 items-center justify-center gap-2 rounded-lg bg-accent-500 text-sm font-semibold text-gray-950 hover:bg-accent-400 disabled:opacity-40 sm:w-auto sm:px-4"
      onClick={() => setChooseClaimKind(true)}>
      <Plus aria-hidden="true" className="h-4 w-4" /><span className="hidden sm:inline">Добавить заявку</span>
    </button>
  </MobileHeaderContent>}
  {manager && <MobileHeaderContent>
    <button type="button" aria-label="Тарифы поездок" title="Тарифы поездок" disabled={!boot}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-gray-700 text-sm text-gray-200 hover:bg-gray-800 disabled:opacity-40 sm:w-auto sm:px-3"
      onClick={() => setRatesOpen(true)}>
      <Settings aria-hidden="true" className="h-4 w-4" /><span className="hidden sm:inline">Тарифы поездок</span>
    </button>
  </MobileHeaderContent>}
  {manager && boot && !canCreate && <p className="text-sm text-gray-400">Для внесения заявки добавьте сотрудника в разделе «Персонал».</p>}
  {(review || tab === 'events') && <Calendar monthFilter selectedPeriod={period} onPeriodChange={setPeriod}
    toolbarActions={tab === 'events' && (eventSearchOpen ? <div className="relative ml-1 min-w-0 flex-1 sm:max-w-xs">
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-3.5 h-4 w-4 text-gray-400" />
      <input ref={eventSearchInput} {...searchInputProps} aria-label="Поиск мероприятий" value={eventSearch}
        onChange={event => setEventSearch(event.target.value)} onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeEventSearch(); }
          else searchInputProps.onKeyDown(event);
        }} placeholder="Поиск мероприятий…" className={`${input} w-full pl-8 pr-10 !text-base sm:!text-sm`} />
      <button type="button" aria-label="Закрыть поиск" onClick={closeEventSearch}
        className="absolute right-0 top-0 flex h-11 w-10 items-center justify-center rounded-lg text-gray-400 hover:text-white"><X aria-hidden="true" className="h-4 w-4" /></button>
    </div> : <button ref={eventSearchButton} type="button" aria-label="Поиск мероприятий" title="Поиск мероприятий" aria-expanded={false}
      onClick={() => { flushSync(() => setEventSearchOpen(true)); eventSearchInput.current?.focus(); }} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-gray-700 text-gray-300 hover:bg-gray-800"><Search aria-hidden="true" className="h-5 w-5" /></button>)} />}

  {!loading&&!manager&&!boot?.personnel&&<p role="alert" className="rounded-xl border border-accent-700 p-4 text-sm text-accent-200">Учётная запись пока не связана с персоналом. Администратор может выбрать сотрудника при редактировании пользователя.</p>}
  {error&&<p role="alert" className="rounded-xl border border-red-900 p-3 text-sm text-red-300">{error}<button type="button" className="ml-3 underline" onClick={()=>void load()}>Повторить</button></p>}
  {review && <nav aria-label="Разделы расчётов" className="flex flex-wrap gap-x-3 border-b border-gray-800">
    {([['events', 'Мероприятия'], ['warehouse', 'Склад'], ['requests', 'Заявки сотрудников'], ['moderation', 'Модерация'], ['archive', 'Архив']] as const).map(([key, label]) =>
      <button type="button" key={key} aria-pressed={tab === key} className={`min-h-11 border-b-2 px-2 text-sm font-medium transition-colors ${tab === key ? 'border-accent-500 text-white' : 'border-transparent text-gray-300 hover:text-white'}`}
        onClick={() => selectTab(key)}>{label}</button>)}
  </nav>}
  <div hidden={tab !== 'events'}>{review
    ? <AccountingEventWork editorUpdates={editorUpdates} onChanged={() => { setRefresh(value => value + 1); void load(); }} events={boot?.events ?? []} claims={rows}
      month={month} search={eventSearch} loading={loading} onMarkerChange={updateEventMarker} onPendingChange={onPendingChange} editable={manager} refreshSignal={refresh + (refreshSignal ?? 0)} onOpenClaim={claim => setEditor({claim})} />
    : <PersonalAccountingWork key={user?.id} ready={!loading && !error && !!boot} driverRate={boot?.settings.driver_rate} refresh={refresh} month={month} search={eventSearch} claims={rows} events={boot?.events ?? []} onOpenClaim={claim => setEditor({claim})}>
      <WarehouseWork claims={rows} month={month} loading={loading} onOpen={claim => setEditor({claim})} personal />
      <AccountingExpenseGroups claims={rows.filter(row => !row.event_id &&
        accountingMonth(row.approved_at ?? row.submitted_at ?? row.created_at) === month)} onOpen={claim => setEditor({claim})} />
    </PersonalAccountingWork>}</div>
  {review && tab === 'warehouse' && <WarehouseWork claims={rows} month={month} loading={loading} onOpen={claim => setEditor({claim})} />}
  {tab !== 'events' && tab !== 'warehouse' && (!review || tab !== 'moderation') && <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_220px]">
    <div className="relative min-w-0">
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-gray-400" />
      <input {...searchInputProps} aria-label="Поиск заявок" value={search} onChange={event => setSearch(event.target.value)}
        placeholder={review ? 'Поиск по сотруднику или мероприятию' : 'Поиск по мероприятию или назначению'} className={`${input} pl-9`} />
    </div>
    {tab !== 'moderation' && <select aria-label="Статус заявки" value={filter} onChange={event => setFilter(event.target.value)} className={input}>
      <option value="all">Все статусы раздела</option>{Object.entries(CLAIM_STATES).filter(([key]) => tab === 'archive' ? ['rejected','paid'].includes(key) : ['submitted','draft'].includes(key))
        .map(([key,label]) => <option key={key} value={key}>{label}</option>)}
    </select>}
  </div>}
  {(tab === 'moderation' || tab === 'archive') && <AccountingWorkCorrections review={review} canReview={manager}
    archived={tab === 'archive'} month={review ? month : undefined} search={!review ? search : undefined}
    onChanged={() => { setRefresh(value => value + 1); void load(); }} />}
  {(tab === 'requests' || tab === 'archive') && <>
  {loading ? <LoadingSkeleton label="Загрузка заявок…" /> : <div className="space-y-3">
    {visible.map(row => <button type="button" key={row.id} onClick={() => setEditor({claim:row})}
      className="grid w-full min-w-0 gap-3 rounded-2xl border border-gray-800 bg-gray-900 p-4 text-left transition-colors hover:border-accent-700 sm:grid-cols-[1fr_auto] sm:items-center sm:px-5">
      <span className="min-w-0">
        <span className="block break-words font-semibold text-gray-100">{row.event_name}</span>
        {review && <span className="block break-words text-sm text-gray-300">{row.employee_name}</span>}
        <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-400">
          <span className={`rounded-full px-2.5 py-1 font-medium ${claimTone[row.state]}`}>{CLAIM_STATES[row.state]}</span>
          {date(row.updated_at)}
        </span>
      </span>
      <span className="border-t border-gray-800 pt-3 tabular-nums sm:border-0 sm:pt-0 sm:text-right">
        <span className="block text-lg font-semibold text-gray-100">{money(row.total)} <span className="text-xs text-gray-400">BYN</span></span>
        <span className="block text-sm text-gray-400">Работы {money(row.work_amount)} · расходы {money(row.expense_amount)}</span>
      </span>
    </button>)}
    {!visible.length && <p className="rounded-xl bg-gray-900 p-8 text-center text-sm text-gray-400">В этом разделе заявок нет.</p>}
  </div>}
  </>}
  {chooseClaimKind && <PeoplePicker title="Добавить заявку" closeLabel="Закрыть выбор типа заявки" onClose={() => setChooseClaimKind(false)}>
    <div className="grid gap-2">
      {accountingClaimKinds.map(([kind, label]) => <button key={kind} type="button" className={`${secondary} w-full text-left`}
        onClick={() => { setChooseClaimKind(false); setEditor({ claim: null, kind }); }}>{label}</button>)}
    </div>
  </PeoplePicker>}
  {editor && boot && (!editor.claim && editor.kind && (manager || isExpenseKind(editor.kind))
    ? <ClaimForms kind={editor.kind} boot={boot} manager={manager} onClose={() => setEditor(null)}
      onSaved={() => { setRefresh(value => value + 1); void load(); }} />
    : <ClaimEditor claim={editor.claim} initialKind={editor.kind} boot={boot} manager={manager}
      onClose={() => setEditor(null)} onSaved={() => { setEditor(null); setRefresh(value => value + 1); void load(); }} />)}
  {ratesOpen&&boot&&<RatesDialog rates={boot.settings} onClose={()=>setRatesOpen(false)} onSaved={()=>{setRatesOpen(false);void load();}}/>}
 </div>;
}
function AccountingEventWork({ editorUpdates, onChanged, events, claims, month, search, loading, editable, refreshSignal, onOpenClaim, onPendingChange, onMarkerChange }: {
  onChanged: () => void; events: ClaimBootstrap['events']; claims: EmployeeClaim[];
  onMarkerChange: (eventId: string, color: AccountingMarkerColor | null) => Promise<void>;
  editorUpdates: EventTarget; month: string; search: string; loading: boolean; editable: boolean; refreshSignal: number; onPendingChange?: (eventId: string, pending: boolean) => void; onOpenClaim: (claim: EmployeeClaim) => void;
}) {
  const [snapshots, setSnapshots] = useState<Record<string, EventProjectDetails>>({});
  const [drafts, setDrafts] = useState<Record<string, EventProjectDetails>>({});
  const onProject = useCallback((id: string, project: EventProjectDetails) => {
    setDrafts(current => ({ ...current, [id]: project }));
  }, []);
  const [opened, setOpened] = useState<Map<string, boolean>>(new Map());
  const completedEvents = events.filter(event => event.status === 'Выполнено');
  const inMonth = completedEvents.filter(row => eventOverlapsMonth(row.event_date, row.event_end_date, month));
  const ids = JSON.stringify(inMonth.map(row => row.id));
  const [loadingList, setLoadingList] = useState(false);
  const [listRevision, setListRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setListRevision(value => value + 1);
    editorUpdates.addEventListener('refresh', refresh);
    return () => editorUpdates.removeEventListener('refresh', refresh);
  }, [editorUpdates]);
  useEffect(() => {
    if (ids === '[]') return;
    let active = true;
    setLoadingList(true);
    supabase.rpc('accounting_event_list', { p_events: JSON.parse(ids) }).then(({ data, error }) => {
      if (!active) return;
      const rows: { id: string; details: unknown }[] = error ? [] : data ?? [];
      setSnapshots(Object.fromEntries(rows.map(row => [row.id, normalizeProjectDetails(row.details)])));
      setLoadingList(false);
    });
    return () => { active = false; };
  }, [ids, refreshSignal, listRevision]);
  const visible = new Set(inMonth.filter(row =>
    `${row.name} ${row.venue ?? ''}`.toLocaleLowerCase('ru-RU').includes(search.trim().toLocaleLowerCase('ru-RU'))).map(row => row.id));
  const standaloneClaims = claims.filter(row => !row.event_id && ['approved', 'paid'].includes(row.state) &&
    accountingMonth(row.approved_at ?? row.submitted_at ?? row.created_at) === month);
  if (loading && !events.length) return <LoadingSkeleton shape="list" label="Загрузка мероприятий…" />;
  return <section className="space-y-3">
    {completedEvents.filter(event => visible.has(event.id) || opened.has(event.id)).map(event => {
      const expanded = opened.get(event.id) === true;
      const panelId = `accounting-event-${event.id}`;
      const venue = event.venue?.trim();
      const showVenue = venue && venue !== event.name;
      const eventClaims = claims.filter(row => row.event_id === event.id);
      const project = drafts[event.id] ?? snapshots[event.id];
      const summary = project && accountingSummary(project.people, project.transport, eventClaims);
      const [, monthNumber, day] = event.event_date.split('-');
      const monthName = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'][Number(monthNumber) - 1];
      return <section key={event.id} hidden={!visible.has(event.id)}
        style={{ borderLeftColor: event.accounting_marker_color || (expanded ? 'var(--color-accent)' : undefined) }}
        className="rounded-xl border border-l-[3px] border-gray-800 bg-gray-900 transition-colors hover:border-gray-700">
        <header className={`flex items-center rounded-[10px] pr-1 sm:pr-3 ${expanded && event.accounting_marker_color ? 'mb-3' : ''}`}
          style={event.accounting_marker_color ? { backgroundColor: `${event.accounting_marker_color}40` } : undefined}>
          <button type="button" aria-expanded={expanded} aria-controls={panelId}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-4 text-left hover:bg-gray-800/30 sm:gap-4 sm:px-4"
            onClick={() => setOpened(current => new Map(current).set(event.id, !current.get(event.id)))}>
            <time dateTime={event.event_date} className="grid h-12 w-12 shrink-0 place-content-center rounded-lg bg-gray-800 text-center font-semibold">
              {day}<span className="text-[11px] uppercase text-gray-300">{monthName}</span>
            </time>
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
              <span className="min-w-0 flex-auto basis-40 break-words text-sm font-semibold sm:text-base">
                {event.name}
                {showVenue && <span className="mt-1 block text-xs font-normal text-gray-400"><MapPin className="mr-1 inline h-3.5 w-3.5" />{venue}</span>}
              </span>
              {summary ? <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-gray-300">
                <span><Users className="mr-1 inline h-4 w-4" /><span className="sr-only">Участники </span>{summary.peopleCount}</span>
                <span><Truck className="mr-1 inline h-4 w-4" /><span className="sr-only">Машины </span>{summary.vehicleCount}</span>
                <strong className="border-l border-gray-700 pl-3 text-sm text-gray-100">{money(summary.total)} BYN</strong>
              </span> : loadingList ? <span className="h-5 w-24 rounded bg-gray-800 motion-safe:animate-pulse" /> : null}
            </span>
            <ChevronDown className={`h-4 w-4 shrink-0 text-gray-300 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
          {editable && <AccountingEventMarker color={event.accounting_marker_color ?? null} onSave={color => onMarkerChange(event.id, color)} />}
        </header>
        <div id={panelId} hidden={!expanded} className="px-2 pb-4 sm:px-4">
          {opened.has(event.id) && <AccountingEventEditor editorUpdates={editorUpdates} event={event} editable={editable} refreshSignal={refreshSignal}
            onPendingChange={onPendingChange} claims={eventClaims} onOpenClaim={onOpenClaim} onProject={onProject} onChanged={onChanged} />}
        </div>
      </section>;
    })}
    {!visible.size && <p className="text-sm text-gray-400">Выполненных мероприятий по этому запросу нет.</p>}
    {standaloneClaims.some(claim => claim.lines.some(line => line.kind === 'allowance' || line.kind === 'expense')) && <section className="space-y-2 rounded-xl border border-gray-800 p-3">
      <h2 className="font-semibold">Без мероприятия</h2>
      <AccountingExpenseGroups claims={standaloneClaims} onOpen={onOpenClaim} />
    </section>}

  </section>;
}

function WarehouseWork({ claims, month, loading, onOpen, personal = false }: {
  claims: EmployeeClaim[]; month: string; loading: boolean; personal?: boolean; onOpen: (claim: EmployeeClaim) => void;
}) {
  const days = new Map<string, { claim: EmployeeClaim; line: ClaimLine; index: number }[]>();
  for (const claim of claims) {
    if (claim.event_id || !['approved', 'paid'].includes(claim.state)) continue;
    claim.lines.forEach((line, index) => {
      if (line.kind !== 'warehouse') return;
      const day = minskInput(line.starts_at || '').slice(0, 10);
      if (!day.startsWith(month)) return;
      const entries = days.get(day) ?? [];
      entries.push({ claim, line, index });
      days.set(day, entries);
    });
  }
  if (!days.size) return personal ? null : loading ? <LoadingSkeleton /> : <p role="status" className="text-sm text-gray-400">За выбранный месяц работ на складе нет.</p>;
  return <section aria-label="Работы на складе" className="space-y-3">
    {[...days.keys()].sort().reverse().map(day => {
      const entries = days.get(day)!;
      return <details key={day} className="rounded-xl border border-gray-800 bg-gray-900">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-3 text-sm">
          <span className="font-semibold">Склад · <time dateTime={day}>{day.split('-').reverse().join('.')}</time></span>
          <strong className="tabular-nums">{money(sumClaimAmounts(entries.map(({line}) => Number(line.amount) || 0)))} BYN</strong>
        </summary>
        <ul className="divide-y divide-gray-800 border-t border-gray-800 px-3">
          {entries.map(({claim, line, index}) => <li key={`${claim.id}:${index}`}>
            <button type="button" onClick={() => onOpen(claim)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 py-2 text-left text-sm">
              <span className="min-w-0 break-words">{personal ? 'Работа на складе' : claim.employee_name}
                {line.description && <span className="block text-xs text-gray-400">{line.description}</span>}
                <span className="block text-xs text-gray-400">{minskInput(line.starts_at || '').replace('T', ' ')} — {minskInput(line.ends_at || '').replace('T', ' ')}</span>
              </span>
              <span className="tabular-nums">{money(Number(line.amount) || 0)} BYN<span className="block text-xs text-gray-400">{CLAIM_STATES[claim.state]}</span></span>
            </button>
          </li>)}
        </ul>
      </details>;
    })}
  </section>;
}

type ClaimEditorHandle = { prepareSave: (submit: boolean) => () => Promise<void> };

function ClaimForms({ kind, boot, manager, onClose, onSaved }: {
  kind: ClaimKind; boot: ClaimBootstrap; manager: boolean; onClose: () => void; onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nextId = useRef(2);
  const [forms, setForms] = useState([1]);
  const editors = useRef(new Map<number, ClaimEditorHandle>());
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedCount, setSavedCount] = useState(0);
  const [saveMode, setSaveMode] = useState<boolean | null>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); };
  }, []);
  const close = () => {
    if (saving.current || dialog.current?.querySelector('[data-claim-busy="true"]')) return;
    if (dialog.current?.querySelector('[data-claim-dirty="true"]') &&
        !window.confirm('Закрыть без сохранения оставшихся изменений?')) return;
    onClose();
  };
  useEffect(() => { if (!forms.length) onClose(); }, [forms.length, onClose]);
  const remove = (id: number) => setForms(current => current.filter(form => form !== id));
  const repeat = (afterId: number) => {
    const id = nextId.current++;
    setForms(current => current.flatMap(form => form === afterId ? [form, id] : [form]));
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLHeadingElement>(`[data-claim-heading="${id}"]`)?.focus());
  };

  const saveAll = async (submit: boolean) => {
    if (saving.current || (saveMode !== null && saveMode !== submit)) return;
    if (dialog.current?.querySelector('[data-claim-busy="true"]')) {
      setError('Дождитесь загрузки чека и повторите отправку.');
      return;
    }
    const jobs: { id: number; save: () => Promise<void> }[] = [];
    let currentId = forms[0];
    setError('');
    try {
      for (const id of forms) {
        currentId = id;
        const editor = editors.current.get(id);
        if (!editor) throw Error('Форма ещё загружается');
        jobs.push({ id, save: editor.prepareSave(submit) });
      }
    } catch (caught) {
      setError(`Заявка ${currentId}: ${getErrorMessage(caught)}`);
      dialog.current?.querySelector<HTMLHeadingElement>(`[data-claim-heading="${currentId}"]`)?.focus();
      return;
    }

    saving.current = true;
    setBusy(true);
    setSaveMode(submit);
    try {
      for (const { id, save } of jobs) {
        currentId = id;
        await save();
        setSavedCount(count => count + 1);
        remove(id);
      }
    } catch (caught) {
      setError(`Заявка ${currentId}: ${getErrorMessage(caught)}`);
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLHeadingElement>(`[data-claim-heading="${currentId}"]`)?.focus());
    } finally {
      saving.current = false;
      setBusy(false);
      onSaved();
    }
  };

  return createPortal(<dialog ref={dialog} aria-labelledby="claim-forms-title"
    onCancel={event => { event.preventDefault(); close(); }}
    className="m-auto max-h-[94dvh] w-[calc(100%_-_1rem)] max-w-4xl overflow-hidden rounded-2xl border border-gray-700 bg-gray-900 p-0 text-gray-100 backdrop:bg-black/70">
    <div className="flex max-h-[94dvh] flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800 p-4">
        <div>
          <h2 id="claim-forms-title" className="text-lg font-semibold">{accountingClaimKinds.find(([value]) => value === kind)?.[1]}</h2>
          <p className="text-xs text-gray-400">Расчёт в BYN. Время — по Минску.</p>
        </div>
        <button type="button" aria-label="Закрыть окно заявок" disabled={busy} onClick={close} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-gray-800"><X className="h-5 w-5" /></button>
      </header>
      <div className="min-h-0 overflow-y-auto p-3 sm:p-4">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {forms.map(id => <ClaimEditor key={id} ref={editor => {
            if (editor) editors.current.set(id, editor);
            else editors.current.delete(id);
          }} claim={null} initialKind={kind} boot={boot} manager={manager}
            inlineId={id} onRepeat={() => repeat(id)} onClose={() => remove(id)} onSaved={() => remove(id)} />)}
        </fieldset>
      </div>
      <footer className="shrink-0 space-y-2 border-t border-gray-800 p-3 sm:p-4">
        {savedCount > 0 && <p role="status" className="text-sm text-gray-300">Сохранено форм: {savedCount}. Осталось: {forms.length}.</p>}
        {error && <p role="alert" className="break-words text-sm text-red-300">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={busy || !forms.length || saveMode === true} className={secondary}
            onClick={() => void saveAll(false)}>Сохранить все черновики</button>
          <button type="button" disabled={busy || !forms.length || saveMode === false} className={primary}
            onClick={() => void saveAll(true)}>{busy && saveMode ? 'Отправляем…' : manager && (isExpenseKind(kind) || kind === 'trip') ? 'Сохранить и утвердить все' : 'Отправить все заявки'}</button>
        </div>
      </footer>
    </div>
  </dialog>, document.body);
}

const ClaimEditor = forwardRef<ClaimEditorHandle, {
 claim: EmployeeClaim | null; initialKind?: ClaimKind; boot: ClaimBootstrap; manager: boolean;
 onClose: () => void; onSaved: () => void; inlineId?: number; onRepeat?: () => void;
}>(function ClaimEditor({ claim, initialKind, boot, manager, onClose, onSaved, inlineId, onRepeat }, ref) {
 const eventWorkKind = initialKind === 'time' || initialKind === 'trip' ? initialKind : undefined;
 const originalKind = claim?.lines[0]?.kind;
 const expenseKind = isExpenseKind(initialKind) ? initialKind
   : isExpenseKind(originalKind) && claim?.lines.every(line => line.kind === originalKind) ? originalKind : undefined;
 const {user}=useAuth();const dialog=useRef<HTMLDialogElement>(null);const requestIds = useRef(new Map<string, string>());
 const savedPeople = useRef(new Set<string>());
 const batchSubmit = useRef<boolean | null>(null);
 const [eventId,setEventId]=useState(claim?.event_id||''),[personIds,setPersonIds]=useState(() => { const id = claim?.personnel_id || (manager && initialKind ? '' : boot.personnel?.id); return id ? [id] : []; }),[works,setWorks]=useState<string[]>([]),[fixedRates,setFixedRates]=useState<Record<string,number>>({}),[loadingWorks,setLoadingWorks]=useState(false);
 const [lines,setLines]=useState<ClaimDraftLine[]>(()=>claim?claim.lines.map(line=>({...line,starts_at:line.starts_at?minskInput(line.starts_at):undefined,ends_at:line.ends_at?minskInput(line.ends_at):undefined})):initialKind&&!eventWorkKind?[{kind:initialKind,work_name:initialKind==='warehouse'?'Работа на складе':undefined,description:'',amount:'',receipt_path:''}]:[]);
 const [note,setNote]=useState(claim?.review_note||''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[history,setHistory]=useState<Awaited<ReturnType<typeof claimHistory>>|null>(null),[receiptPreview,setReceiptPreview]=useState('');
 const [personPickerOpen, setPersonPickerOpen] = useState(false);
 const [vehiclePickerIndex, setVehiclePickerIndex] = useState<number | null>(null);
 const personId = personIds[0] || '';
 const person=boot.people.find(row=>row.id===personId)||(boot.personnel?.id===personId?boot.personnel:null)||(manager&&claim?{id:claim.personnel_id,full_name:claim.employee_name,installation_rate:0,warehouse_rate:0}:null);
 const people = boot.personnel && !boot.people.some(row => row.id === boot.personnel?.id)
   ? [...boot.people, boot.personnel] : boot.people;
 const selectedPeople = people.filter(candidate => personIds.includes(candidate.id));
 const isBatch = manager && !claim && selectedPeople.length > 1;
 const [savedCount, setSavedCount] = useState(0);
 const changePerson = (ids: string[]) => {
   setPersonIds(ids);
   setDirty(true);
   setLines(current => current.map(line => ({
     ...line, rate: line.kind === 'warehouse' ? undefined : line.rate,
   })));
 };
 const selectedEvent=boot.events.find(row=>row.id===eventId);
 const today = minskToday();
 const currentDay = dayNumber(today);
 const withinEventSelectionWindow = (event: ClaimBootstrap['events'][number] | undefined) => {
   const day = dayNumber(event?.event_date ?? '');
   return currentDay !== null && day !== null && day >= currentDay - 30 && day <= currentDay + 7;
 };
 const eventOptions = claim ? (selectedEvent ? [selectedEvent] : []) : boot.events.filter(row => {
   if (row.status === 'Отменено') return false;
   return manager || row.id === eventId || withinEventSelectionWindow(row);
 });
 const expired = Boolean(eventId && !withinEventSelectionWindow(selectedEvent));
 const ownClaim=!claim||claim.user_id===user?.id;
 const [proposing, setProposing] = useState(false);
 const mayPropose = !manager && ownClaim && claim?.state === 'approved';
 const editable=proposing || claim?.state!=='paid'&&(manager||(ownClaim&&!expired&&(!claim||claim.state==='draft'||claim.state==='rejected')));
 const close=()=>{if(busy)return;if(!dirty||window.confirm('Закрыть без сохранения оставшихся изменений?')){if(savedPeople.current.size)onSaved();else onClose();}};
 useEffect(()=>{const node=dialog.current;node?.showModal();return()=>{node?.close();};},[]);
 useEffect(()=>{if(!eventId || expenseKind){setWorks([]);setFixedRates({});setLoadingWorks(false);return;}let active=true;setLoadingWorks(true);claimWorks(eventId).then(data=>{if(active){setWorks(data.works);setFixedRates(data.fixed_rates);}}).catch(caught=>{if(active)setError(getErrorMessage(caught));}).finally(()=>{if(active)setLoadingWorks(false);});return()=>{active=false;};},[eventId, expenseKind]);
 const patch=(index:number,updates:Partial<ClaimDraftLine>)=>{setDirty(true);setLines(current=>current.map((line,i)=>i===index?{...line,...updates}:line));};
 const siteWorks = works.filter(name => !/доставк/i.test(name));
 const deliveryWorks = works.filter(name => Boolean(deliveryCategory(name)));
 const add = (kind: ClaimKind) => {
   setDirty(true);
   const workName = kind === 'warehouse' ? 'Работа на складе' : kind === 'trip' ? deliveryWorks[0] : kind === 'time' ? siteWorks[0] : undefined;
   setLines(current => current.length >= maxClaimLines ? current : [...current, {
     kind, work_name: workName, break_minutes: 0, kilometers: '', description: '', amount: '',
   }]);
 };
 const isFixed=(line:ClaimLine)=>line.kind==='time'&&!isHourlyClaimWork(line.work_name||'');
 const estimate=(line:ClaimLine, employee = person)=>{const calculated=lineEstimate(line,employee,boot.settings,!editable||((manager||proposing)&&(isFixed(line)?line.calculation==='fixed':line.rate!==undefined)),fixedRates);return !editable&&line.amount!==undefined?{...calculated,amount:Number(line.amount),minutes:line.minutes??calculated.minutes}:calculated;};
 const recipients = manager && !claim ? selectedPeople : [person];
 const workTotal = sumClaimAmounts(recipients.flatMap(employee => lines.filter(line => ['time','trip','warehouse'].includes(line.kind)).map(line => estimate(line, employee).amount)));
 const expenseTotal = sumClaimAmounts(recipients.flatMap(employee => lines.filter(line => ['expense','allowance'].includes(line.kind)).map(line => estimate(line, employee).amount)));
 const perform=async(action:()=>Promise<unknown>)=>{if(busy)return;setBusy(true);setError('');try{await action();onSaved();}catch(caught){setError(getErrorMessage(caught));}finally{setBusy(false);}};
 const prepareSave = (submit: boolean) => {
   if (busy) throw Error('Дождитесь завершения загрузки');
   if (!editable) throw Error('Заявка недоступна для редактирования');
   if (loadingWorks) throw Error('Дождитесь загрузки работ мероприятия');
   if (batchSubmit.current !== null && batchSubmit.current !== submit) throw Error('Завершите сохранение оставшихся заявок в том же режиме.');
   if (!person || !recipients.length) throw Error('Выберите сотрудника');
   if (!lines.length) throw Error('Добавьте работу, поездку или расход');
   if (lines.length > maxClaimLines) throw Error(`В одной заявке может быть не больше ${maxClaimLines} позиций`);
   const payloads = recipients.flatMap(employee => {
     const id = employee?.id ?? '';
     if (savedPeople.current.has(id)) return [];
     const employeeLines = lines.map(({ employeeReceipts, ...line }) => ({
       ...line, receipt_path: manager && !claim ? employeeReceipts?.[id] : line.receipt_path,
     }));
     for (const line of employeeLines) {
       const invalid = claimLineError(line);
       if (invalid) throw Error(isBatch && employee ? `${employee.full_name}: ${invalid}` : invalid);
       if (isFixed(line) && fixedRates[line.work_name || ''] === undefined && !(manager && line.calculation === 'fixed')) {
         throw Error(`В основной смете нет однозначной цены для работы «${line.work_name}». Обратитесь к администратору.`);
       }
     }
     return [{ employee, id, employeeLines }];
   });
   return async () => {
     for (const { employee, id, employeeLines } of payloads) {
       const requestId = requestIds.current.get(id) ?? crypto.randomUUID();
       requestIds.current.set(id, requestId);
       try {
         await saveClaim(claim, eventId, employeeLines, submit, manager ? id : undefined, note, requestId);
       } catch (caught) {
         const saved = claim ? null : await findClaimById(requestId).catch(() => null);
         if (!saved || saved.personnel_id !== id || saved.state !== (submit ? manager && employeeLines.every(line => isExpenseKind(line.kind) || line.kind === 'trip') ? 'approved' : 'submitted' : 'draft')) {
           throw Error(isBatch && employee ? `${employee.full_name}: ${getErrorMessage(caught)}` : getErrorMessage(caught));
         }
       }
       if (isBatch) {
         batchSubmit.current = submit;
         savedPeople.current.add(id);
         setSavedCount(savedPeople.current.size);
       }
     }
   };
 };
 useImperativeHandle(ref, () => ({ prepareSave }));
 const save = (submit: boolean) => void perform(async () => {
   if (proposing && claim) {
     for (const line of lines) {
       const invalid = claimLineError(line);
       if (invalid) throw Error(invalid);
     }
     await submitClaimCorrection(claim, lines);
     return;
   }
   await prepareSave(submit)();
 });
 const receipt = async (index: number, file: File, employee?: ClaimPerson) => {
   if (busy) return;
   setBusy(true); setError('');
   try {
     const owner = claim ? claim.user_id ?? `personnel/${claim.personnel_id}`
       : employee ? employee.account_user_id ?? `personnel/${employee.id}`
       : user?.id;
     if (!owner) throw Error('Не выбран сотрудник');
     const path = await uploadClaimReceipt(file, owner);
     if (manager && !claim && employee) {
       patch(index, { employeeReceipts: { ...lines[index].employeeReceipts, [employee.id]: path } });
     } else patch(index, { receipt_path: path });
   } catch (caught) { setError(getErrorMessage(caught)); }
   finally { setBusy(false); }
 };
 const receiptField = (line: ClaimDraftLine, index: number, employee?: ClaimPerson) => {
   const path = employee ? line.employeeReceipts?.[employee.id] : line.receipt_path;
   const label = `Фото чека позиции ${index + 1}${isBatch && employee ? ` — ${employee.full_name}` : ''}`;
   return <div key={employee?.id ?? 'receipt'} className="space-y-1">
     {!proposing && editable && <label className="block space-y-1.5 text-sm text-gray-300">{isBatch && employee ? `Фото чека — ${employee.full_name}` : 'Фото чека'}
       <input aria-label={label} disabled={manager && !claim && !employee} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
         onChange={event => { const file = event.target.files?.[0]; if (file) void receipt(index, file, employee); event.target.value = ''; }}
         className={`${input} text-xs`} />
     </label>}
     {path && <button type="button" className={secondary} disabled={busy}
       onClick={() => { void openClaimReceipt(path).then(setReceiptPreview).catch(caught => setError(getErrorMessage(caught))); }}>
       Чек позиции {index + 1}
     </button>}
   </div>;
 };
 const hasWarehouseLine = lines.some(line => line.kind === 'warehouse');
 const canModerate = manager && claim && ['submitted', 'approved'].includes(claim.state);
 const primaryReviewAction = canModerate && !dirty;
 const contents = <>
  <div className={inlineId ? 'space-y-5 p-3 sm:p-5' : 'min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-3 sm:p-5'}>
   {savedCount > 0 && <p role="status" className="text-sm text-gray-300">Сохранено заявок: {savedCount} из {selectedPeople.length}. При повторном сохранении будут отправлены оставшиеся.</p>}
   {error&&<p role="alert" className="rounded-lg border border-red-900 p-3 text-sm text-red-300">{error}</p>}
   <fieldset disabled={busy||Boolean(claim&&!editable)} className="grid min-w-0 gap-4 md:grid-cols-2">
    {manager && <div className="space-y-1 text-sm text-gray-300">
      <span className="block">Сотрудник</span>
      {claim ? <p className="min-h-11 rounded-lg border border-gray-700 bg-gray-800 px-3 py-2">{person?.full_name}</p>
        : <button type="button" aria-label={person ? 'Сменить сотрудников' : 'Выберите сотрудников'} disabled={savedCount > 0}
          aria-haspopup="dialog" onClick={() => setPersonPickerOpen(true)} className={`${input} flex items-center justify-between gap-2 text-left`}>
          <span className="min-w-0 break-words">{selectedPeople.map(employee => employee.full_name).join(', ') || 'Выберите сотрудников'}</span>
          <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" />
        </button>}
    </div>}
    <label className="block min-w-0 space-y-1 text-sm text-gray-300">Мероприятие<select aria-label="Мероприятие" disabled={Boolean(claim)||initialKind==='warehouse'||lines.some(line=>line.kind==='warehouse')} value={eventId} onChange={event=>{if(lines.some(line=>line.kind==='time'||line.kind==='trip')&&!window.confirm('При смене мероприятия строки работ будут удалены. Продолжить?'))return;setEventId(event.target.value);setLines(current => eventWorkKind && event.target.value
      ? [{ kind: eventWorkKind }]
      : current.filter(line => line.kind === 'expense' || line.kind === 'allowance'));setDirty(true);}} className={input}><option value="">{eventWorkKind ? 'Выберите мероприятие' : 'Без мероприятия'}</option>{claim?.event_id && !selectedEvent && <option value={claim.event_id}>{claim.event_name}</option>}{eventOptions.map(row => <option key={row.id} value={row.id}>{eventLabel(row.venue, row.name, row.event_date)}</option>)}</select></label>
   </fieldset>
   {!manager && !claim && eventWorkKind && !eventId &&
     <p className="text-xs text-gray-400">Доступны мероприятия за последние 30 дней и на 7 дней вперёд.</p>}
   {isBatch && <p className="text-xs text-gray-400">Для каждого выбранного сотрудника будет создана отдельная заявка с указанными данными.</p>}
   {lines.some(line=>line.kind==='warehouse')&&<p className="text-xs text-gray-400">Укажите время и выполненную работу. Сумма рассчитывается по складской ставке сотрудника.</p>}
   {expired && !manager && <p className="text-sm text-accent-300">Мероприятие вне периода подачи заявок. Обратитесь в бухгалтерию.</p>}
   {loadingWorks&&<p role="status" className="text-xs text-gray-400">Загрузка работ мероприятия…</p>}
   {eventWorkKind === 'trip' && eventId && !loadingWorks && !deliveryWorks.length && <p className="text-sm text-accent-300">Для мероприятия не указаны работы по доставке.</p>}
   <div className="space-y-3">{lines.map((line,index)=>{
    const calc = estimate(line);
    const workChoices = line.kind === 'trip' ? deliveryWorks : siteWorks;
    return <fieldset key={index} disabled={!editable||busy} className="min-w-0 space-y-4 rounded-2xl border border-gray-800 bg-gray-900 p-4 sm:p-5">
    <div className="flex items-center justify-between"><h3 className="font-semibold">{lineNames[line.kind]}{lines.length > 1 && ` · ${index + 1}`}</h3>{editable&&!proposing&&(!expenseKind||lines.length>1)&&<button type="button" aria-label={`Удалить позицию ${index+1}`} onClick={()=>{setLines(current=>current.filter((_,i)=>i!==index));setDirty(true);}} className="flex h-11 w-11 items-center justify-center rounded-lg text-red-400 hover:bg-red-900/20"><Trash2 className="h-4 w-4"/></button>}</div>
    {(line.kind==='time'||line.kind==='trip')&&<label className="block space-y-1.5 text-sm text-gray-300">{line.kind === 'trip' ? 'Вид доставки' : 'Работа'}<select aria-label={`Работа позиции ${index+1}`} disabled={proposing} value={line.work_name||''} onChange={event => {
      const work_name = event.target.value;
      patch(index, { work_name, rate: undefined, amount: undefined, calculation: undefined,
        ...(deliveryCategory(work_name) === 'cargo' ? {} : { vehicle_id: undefined, vehicle_name: undefined }) });
    }} className={input}><option value="">{line.kind === 'trip' ? 'Выберите вид доставки' : 'Выберите работу'}</option>{line.work_name&&!workChoices.includes(line.work_name)&&<option value={line.work_name}>{accountingWorkLabel(line.work_name)}</option>}{workChoices.map(name=><option key={name} value={name}>{accountingWorkLabel(name)}</option>)}</select></label>}
    {(line.kind === 'time' || line.kind === 'warehouse') && <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <ClaimDateTime label="Начало работы" position={index + 1} value={line.starts_at}
        onChange={starts_at => patch(index, { starts_at })} />
      <ClaimDateTime label="Окончание работы" position={index + 1} value={line.ends_at}
        onChange={ends_at => patch(index, { ends_at })} />
    </div>}
    {line.kind==='warehouse'&&<label className="block space-y-1.5 text-sm text-gray-300">Выполненная работа<textarea aria-label={`Выполненная работа на складе ${index+1}`} required maxLength={2000} value={line.description||''} onChange={event=>patch(index,{description:event.target.value})} className={input}/></label>}
    {line.kind === 'trip' && deliveryCategory(line.work_name || '') === 'cargo' && <>
      {line.vehicle_name && <p className="text-sm text-gray-200">Автомобиль: {line.vehicle_name}</p>}
      {editable && !proposing && <div className="flex flex-wrap gap-2">
        <button type="button" className={`${secondary} inline-flex items-center gap-2`} onClick={() => setVehiclePickerIndex(index)}>
          <Plus aria-hidden="true" className="h-4 w-4" />{line.vehicle_id ? 'Сменить автомобиль' : 'Добавить автомобиль'}
        </button>
        {line.vehicle_id && <button type="button" className={secondary}
          onClick={() => patch(index, { vehicle_id: undefined, vehicle_name: undefined, rate: undefined })}>Убрать автомобиль</button>}
      </div>}
    </>}
    {line.kind==='trip'&&proposing&&<label className="block text-xs text-gray-400">Километраж, км<input className={input} type="number" min="0.01" step="any" value={line.kilometers??''} onChange={event=>patch(index,{kilometers:event.target.value})} /></label>}
    {line.kind==='trip'&&!proposing&&<TripFields value={line} kilometersLabel={`Километраж позиции ${index+1}`} inputClass={input} onChange={updates=>patch(index,{...updates,...('kilometers' in updates?{}:{rate:undefined})})}/>}
    {(line.kind==='expense'||line.kind==='allowance')&&<><label className="block space-y-1.5 text-sm text-gray-300">Назначение<textarea aria-label={`Назначение расхода ${index+1}`} value={line.description||''} onChange={event=>patch(index,{description:event.target.value})} className={input}/></label><label className="block space-y-1.5 text-sm text-gray-300">Сумма, BYN<input aria-label={`Сумма расхода ${index+1}`} type="number" min="0" step="0.01" value={line.amount??''} onChange={event=>patch(index,{amount:event.target.value})} className={input}/></label>{manager && !claim && selectedPeople.length
      ? selectedPeople.filter(employee => !savedPeople.current.has(employee.id)).map(employee => receiptField(line, index, employee))
      : receiptField(line, index)}</>}
    {(manager||proposing)&&isFixed(line)&&<label className="block space-y-1.5 text-sm text-gray-300">Сумма за работу, BYN<input type="number" min="0" step="0.01" value={line.calculation==='fixed'?line.amount??'':calc.amount} onChange={event=>patch(index,{amount:event.target.value,calculation:'fixed'})} className={input}/></label>}
    {editable&&isFixed(line)&&fixedRates[line.work_name||'']===undefined&&!(manager&&line.calculation==='fixed')&&<p role="alert" className="text-xs text-accent-300">В основной смете нет однозначной цены за эту работу. Администратор должен указать её в смете или бухгалтерии.</p>}
    {(manager||proposing)&&!isFixed(line)&&(line.kind==='time'||line.kind==='trip'||line.kind==='warehouse')&&<label className="block space-y-1.5 text-sm text-gray-300">Ставка {line.kind==='trip'?'BYN/км':'BYN/час'}<input type="number" min="0" step="0.01" value={line.rate??calc.rate} onChange={event=>patch(index,{rate:event.target.value})} className={input}/></label>}
    {isBatch ? <ul className="space-y-1 text-sm tabular-nums text-gray-300">
      {selectedPeople.map(employee => <li key={employee.id} className="flex justify-between gap-2">
        <span>{employee.full_name}</span><strong>{money(estimate(line, employee).amount)} BYN</strong>
      </li>)}
    </ul> : <p className="border-t border-gray-800 pt-3 text-right text-sm tabular-nums text-gray-300">{(line.kind==='time'||line.kind==='warehouse')?`${Math.floor(Math.max(0,calc.minutes)/60)} ч ${Math.round(Math.max(0,calc.minutes)%60)} мин${isFixed(line)?(manager?` · ${money(calc.rate)} BYN/час · фиксированно `:' · за работу '):` × ${money(calc.rate)} BYN/час = `}`:line.kind==='trip'?manager?`${line.kilometers||0} км × ${money(calc.rate)} BYN/км = `:`${line.kilometers||0} км · Итого `:''}<strong>{money(calc.amount)} BYN</strong></p>}
   </fieldset>;})}</div>
   {editable && !proposing && expenseKind && <button type="button" disabled={busy || lines.length >= maxClaimLines}
     className={`${secondary} inline-flex items-center gap-2`} onClick={() => add(expenseKind)}>
     <Plus aria-hidden="true" className="h-4 w-4" />{expenseKind === 'expense' ? 'Добавить хозрасход' : 'Добавить расход'}
   </button>}
   {editable && !proposing && !expenseKind && <div className="flex flex-wrap gap-2">
     {!eventWorkKind && <button type="button" disabled={busy || Boolean(eventId)} className={secondary} onClick={() => add('warehouse')}>Склад</button>}
     {initialKind !== 'warehouse' && !hasWarehouseLine && eventWorkKind !== 'trip' && <button type="button" disabled={busy || !eventId || loadingWorks || !siteWorks.length}
       className={secondary} onClick={() => add('time')}>+ Работа</button>}
     {initialKind !== 'warehouse' && !hasWarehouseLine && eventWorkKind !== 'time' && <button type="button" disabled={busy || !eventId || loadingWorks || !deliveryWorks.length}
       className={secondary} onClick={() => add('trip')}>+ Поездка</button>}
   </div>}
   {manager && claim && ['approved', 'paid'].includes(claim.state) && !dirty &&
     claim.lines.map((line, index) => line.kind === 'trip' && line.vehicle_id &&
       <ClaimVehicleAccrual key={index} claim={claim} index={index} />)}
   {(manager||claim?.review_note)&&<label className="block space-y-1 text-sm text-gray-300">Комментарий бухгалтера<textarea aria-label="Комментарий бухгалтера" disabled={!manager||busy||claim?.state==='paid'} value={note} onChange={event=>{setNote(event.target.value);if(inlineId)setDirty(true);}} placeholder="Причина исправления, отклонения или подтверждение проведённой выплаты" className={input}/></label>}
   {canModerate && <details className="rounded-lg border border-gray-800">
     <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 [&::-webkit-details-marker]:hidden">
       Действия по заявке <ChevronDown aria-hidden="true" className="h-4 w-4 text-gray-400" />
     </summary>
     <div className="flex flex-wrap gap-2 border-t border-gray-800 p-3">
       <button type="button" disabled={busy || dirty} className={secondary} onClick={() => void perform(() => reviewClaim(claim, 'return', note))}>На исправление</button>
       <button type="button" disabled={busy || dirty} className={`${secondary} text-red-400`} onClick={() => void perform(() => reviewClaim(claim, 'reject', note))}>Отклонить</button>
     </div>
   </details>}
   {claim&&<><button type="button" className={secondary} onClick={()=>{void claimHistory(claim.id).then(setHistory).catch(caught=>setError(getErrorMessage(caught)));}}><History className="mr-1 inline h-4 w-4"/>История изменений</button>{history&&<ol className="space-y-2 text-xs text-gray-400">{history.map(row=><li key={row.id}>{date(row.created_at)} · {({save:'Сохранение',report_expense:'Изменение расхода в отчёте',approve:'Утверждение',pay:'Отметка выплаты',reject:'Отклонение',return:'Возврат',withdraw:'Возврат в черновик'} as Record<string,string>)[row.action]||row.action}{row.after_value?.total!==undefined&&` · ${money(row.after_value.total)} BYN`}{row.after_value?.review_note&&` · ${row.after_value.review_note}`}</li>)}</ol>}</>}
      {ownClaim && claim?.state === 'draft' && <button type="button" disabled={busy}
        className={`${secondary} inline-flex items-center gap-2 text-red-400`}
        onClick={() => {
          if (window.confirm('Удалить черновик заявки?')) void perform(() => deleteClaimDraft(claim));
        }}><Trash2 aria-hidden="true" className="h-4 w-4" />Удалить черновик</button>}
  </div>
  <footer className="shrink-0 space-y-3 border-t border-gray-800 bg-gray-900 p-3 sm:px-5 sm:py-4">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 tabular-nums">
      <p className="text-xs text-gray-400">Работы {money(workTotal)} · Расходы {money(expenseTotal)}</p>
      <p className="text-sm text-gray-300">{dirty || !claim ? 'Предварительно' : 'Итого'} <strong className="ml-1 text-base font-semibold text-gray-100">{money(sumClaimAmounts([workTotal, expenseTotal]))} BYN</strong></p>
    </div>
    <div className="flex flex-wrap justify-end gap-2 empty:hidden">
      {onRepeat && <button type="button" disabled={busy} className={`${secondary} inline-flex items-center gap-2`} onClick={onRepeat}>
        <Copy aria-hidden="true" className="h-4 w-4" />{manager ? 'Повторить форму' : 'Добавить ещё заявку'}
      </button>}
      {inlineId && <button type="button" disabled={busy} className={secondary} onClick={close}>Убрать форму</button>}
      {mayPropose && !proposing && <button type="button" className={primary} onClick={() => setProposing(true)}>Предложить правку</button>}
      {proposing && <button type="button" disabled={busy || !dirty} className={primary} onClick={() => save(true)}>Отправить правку на проверку</button>}
      {!inlineId && editable && !proposing && !primaryReviewAction && <>
        {(!manager || !claim || claim.state === 'draft') && <button type="button" disabled={busy || (manager && !person) || batchSubmit.current === true}
          className={secondary} onClick={() => save(false)}>Сохранить черновик</button>}
        <button type="button" disabled={busy || (manager && !person) || batchSubmit.current === false}
          className={primary} onClick={() => save(true)}>{manager && (!claim || claim.state === 'draft') && lines.every(line => isExpenseKind(line.kind) || line.kind === 'trip') ? 'Сохранить и утвердить' : manager && claim ? 'Сохранить исправления' : lines.some(line => line.kind === 'warehouse') ? 'Сохранить работу' : 'Отправить на проверку'}</button>
      </>}
      {!manager && ownClaim && claim && ['submitted', 'rejected'].includes(claim.state) && !expired &&
        <button type="button" className={secondary} disabled={busy} onClick={() => void perform(() => reviewClaim(claim, 'withdraw'))}>Вернуть в черновик</button>}
      {primaryReviewAction && (claim.state === 'submitted'
        ? <button type="button" disabled={busy} className={primary} onClick={() => void perform(() => reviewClaim(claim, 'approve', note))}>Утвердить</button>
        : <button type="button" disabled={busy} className={primary} onClick={() => void perform(() => reviewClaim(claim, 'pay', note.trim() || 'Выплата подтверждена бухгалтером'))}>Отметить выплату</button>)}
    </div>
  </footer>
  {vehiclePickerIndex !== null && <ClaimDeliveryVehiclePicker inputClass={input} onClose={() => setVehiclePickerIndex(null)}
    onSelect={vehicle => {
      patch(vehiclePickerIndex, { vehicle_id: vehicle.id, vehicle_name: [vehicle.name, vehicle.plate_number].filter(Boolean).join(' · '),
        own_car: false, own_fuel: false, rate: undefined });
      setVehiclePickerIndex(null);
    }} />}
  {personPickerOpen && <ClaimPersonPicker people={people} currentIds={personIds} onSelect={changePerson} onClose={() => setPersonPickerOpen(false)} />}
  {receiptPreview&&<div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-gray-950/95 p-4"><button type="button" autoFocus className={secondary} onClick={()=>setReceiptPreview('')}>Закрыть фото чека</button><img src={receiptPreview} alt="Фото чека" className="max-h-[75dvh] max-w-full object-contain"/></div>}
 </>;
 if (inlineId) return <section className="overflow-hidden rounded-xl border border-gray-700"
   aria-labelledby={`accounting-claim-heading-${inlineId}`}
   data-claim-busy={busy} data-claim-dirty={dirty || savedCount > 0}
   onKeyDown={event => {
     if (event.key === 'Escape' && receiptPreview) {
       event.preventDefault();
       event.stopPropagation();
       setReceiptPreview('');
     }
   }}>
   <h3 id={`accounting-claim-heading-${inlineId}`} data-claim-heading={inlineId} tabIndex={-1}
     className="border-b border-gray-800 px-4 py-3 text-sm font-semibold">Заявка {inlineId}</h3>
   {contents}
 </section>;
 return createPortal(<dialog ref={dialog} aria-labelledby="claim-title" onCancel={event=>{event.preventDefault();if(receiptPreview)setReceiptPreview('');else close();}} className="m-auto max-h-[94dvh] w-[calc(100%_-_1rem)] max-w-4xl overflow-hidden rounded-2xl border border-gray-700 bg-gray-900 p-0 text-gray-100 backdrop:bg-black/70"><div className="flex max-h-[94dvh] flex-col">
  <header className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800 p-4"><div><h2 id="claim-title" className="text-lg font-semibold">{claim?`Заявка · ${CLAIM_STATES[claim.state]}`:(accountingClaimKinds.find(([kind]) => kind === initialKind)?.[1] ?? 'Подать данные')}</h2><p className="text-xs text-gray-400">Расчёт в BYN. Время — по Минску.</p></div><button type="button" disabled={busy} aria-label="Закрыть заявку" onClick={close} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-gray-800"><X className="h-5 w-5"/></button></header>
  {contents}
 </div></dialog>,document.body);
});
function RatesDialog({rates,onClose,onSaved}:{rates:ClaimRates;onClose:()=>void;onSaved:()=>void;}){
 const dialog=useRef<HTMLDialogElement>(null);const [draft,setDraft]=useState({driver_rate:String(rates.driver_rate),car_rate:String(rates.car_rate),fuel_rate:String(rates.fuel_rate)}),[busy,setBusy]=useState(false),[error,setError]=useState('');useEffect(()=>{const node=dialog.current;node?.showModal();return()=>{node?.close();};},[]);
 return createPortal(<dialog ref={dialog} aria-label="Тарифы поездок" onCancel={onClose} className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl border border-gray-700 bg-gray-900 p-5 text-gray-100 backdrop:bg-black/70"><h2 className="mb-4 text-lg font-semibold">Тарифы будущих поездок</h2><p className="mb-4 text-sm text-gray-400">Утверждённые заявки сохраняют свои тарифы.</p>{error&&<p role="alert" className="text-sm text-red-300">{error}</p>}{([['driver_rate','Водитель'],['car_rate','Своя машина'],['fuel_rate','Своё топливо']] as const).map(([key,label])=><label key={key} className="mb-3 block space-y-1 text-sm text-gray-300">{label}, BYN/км<input type="number" min="0" step="0.01" value={draft[key]} onChange={event=>setDraft({...draft,[key]:event.target.value})} className={input}/></label>)}<div className="mt-4 flex justify-end gap-2"><button type="button" disabled={busy} className={secondary} onClick={onClose}>Отмена</button><button type="button" disabled={busy} className={primary} onClick={()=>{setBusy(true);setError('');void (async()=>{const parse=(value:string)=>{const parsed=Number(value.replace(',','.'));if(!value.trim()||!Number.isFinite(parsed)||parsed<0||parsed>100)throw Error('Укажите тарифы от 0 до 100 BYN/км');return parsed;};await saveClaimRates({driver_rate:parse(draft.driver_rate),car_rate:parse(draft.car_rate),fuel_rate:parse(draft.fuel_rate)});onSaved();})().catch(caught=>setError(getErrorMessage(caught))).finally(()=>setBusy(false));}}>Сохранить</button></div></dialog>,document.body);
}


function ClaimDateTime({ label, position, value, onChange }: {
  label: string; position: number; value?: string; onChange: (value: string) => void;
}) {
  const [day, time] = (value || '').split('T');
  return <label className="block min-w-0 space-y-1 text-sm text-gray-300">
    <span>{label}</span>
    <span className="relative block min-w-0 rounded-lg focus-within:outline focus-within:outline-2 focus-within:outline-accent-500">
      <span aria-hidden="true" className={`${input} pointer-events-none hidden items-center supports-[-webkit-touch-callout:none]:flex`}>
        {time ? `${day.split('-').reverse().join('.')} · ${time.slice(0, 5)}` : 'Дата и время'}
      </span>
      <input type="datetime-local" aria-label={`${label} ${position}`} value={value || ''} onChange={event => onChange(event.target.value)}
        className={`${input} block max-w-full appearance-none [color-scheme:dark] [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left supports-[-webkit-touch-callout:none]:absolute supports-[-webkit-touch-callout:none]:inset-0 supports-[-webkit-touch-callout:none]:h-full supports-[-webkit-touch-callout:none]:opacity-0`} />
    </span>
  </label>;
}

function ClaimVehicleAccrual({ claim, index }: { claim: EmployeeClaim; index: number }) {
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const created = await accrueClaimVehicle(claim, index, Number(price));
      setResult(created ? 'Начисление владельцу добавлено.' : 'Поездка уже есть в бухгалтерии. Проверьте владельца и стоимость в карточке поездки.');
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  return <section className="space-y-2 rounded-xl border border-gray-700 p-3">
    <h3 className="text-sm font-semibold">Начисление владельцу · {claim.lines[index].vehicle_name || `Поездка ${index + 1}`}</h3>
    {result ? <p role="status" className="text-sm text-gray-300">{result}</p> : <>
      <label className="block space-y-1 text-sm text-gray-300">Стоимость поездки, BYN
        <input type="number" inputMode="decimal" min="0.01" max="10000000" step="0.01"
          className={input} value={price} disabled={busy} onChange={event => setPrice(event.target.value)} />
      </label>
      <button type="button" className={secondary} disabled={busy || Number(price) <= 0} onClick={() => void save()}>Начислить владельцу</button>
    </>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </section>;
}
