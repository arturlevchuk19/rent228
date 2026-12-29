import './paymentsReport.css';
import { EmployeeFilter, GridControls } from '../components/ReportControls';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { EventWorkTotals } from '../components/EventWorkTotals';
import { watchAccountingChanges } from '../lib/accountingLive';
import { ReportEntryEditor } from '../components/ReportEntryEditor';
import { useLayoutEffect, useCallback, useMemo, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Maximize, Pencil, X, ChevronDown, Banknote, CreditCard, Wallet, RefreshCw } from 'lucide-react';
import { Calendar } from './Calendar';
import { balanceBreakdown, balances, ledgerLines, totalDue, type LedgerData } from '../lib/personnelLedger';
import { PersonnelLedger } from '../components/PersonnelLedger';
import { PersonnelReportPayouts } from '../components/PersonnelReportPayouts';
import { PeoplePicker } from '../components/PeoplePicker';
import { PersonnelPaymentsHistory } from '../components/PersonnelPaymentsHistory';
import { useAuth } from '../contexts/authContext';
import { minskToday, sumClaimAmounts } from '../lib/employeeClaimMath';
import type { PaymentsExportFormat } from '../lib/personnelPaymentsExport';
import { getErrorMessage } from '../lib/errors';
import { eventWorkTotals, buildPersonnelReport, reportWeeks, reportPaymentChannel, reportPaymentBalance, type PayoutRow, type PersonnelReportData } from '../lib/personnelPaymentsReport';
import { reportVehicleName, deliveryDescription, deliveryPayment, workPayment, reportColumns, gridColumnTitle, gridDescription, otherExpense as isOtherExpense, paymentName, type GridColumn } from '../lib/paymentGrid';
import { attachGridZoom } from '../lib/paymentGridZoom';
import { canAccess } from '../lib/roles';
import { supabase } from '../lib/supabase';

const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const cell = 'border-r border-gray-800 px-3 py-2 text-left last:border-r-0';
const numericCell = cell + ' text-right tabular-nums whitespace-nowrap';
const control = 'min-h-11 rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm text-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500';

const toggle = (current: Set<string>, id: string) => {
  const next = new Set(current);
  if (!next.delete(id)) next.add(id);
  return next;
};

function reportPreference(key: string) {
  try { return localStorage.getItem('report.' + key); } catch { return null; }
}
function remember(key: string, value: string) {
  try { localStorage.setItem('report.' + key, value); } catch { /* Storage is optional. */ }
}

export default function PersonnelPaymentsReport() {
  const { user } = useAuth();
  const permitted = canAccess(user, 'personnel-report', 2) && canAccess(user, 'payments', 2);
  const [month, setMonth] = useState(() => minskToday().slice(0, 7));
  const [week, setWeek] = useState<number | null>(null);
  const [tab, setTab] = useState<'payouts' | 'balance' | 'moves' | 'history' | 'report'>('report');
  const [payoutData, setPayoutData] = useState<LedgerData>();
  const [data, setData] = useState<PersonnelReportData>();
  const [error, setError] = useState('');
  const closed = !!payoutData?.closed && payoutData.closed.slice(0,7) >= month;
  const canEdit = permitted && !closed;
  const [reload, setReload] = useState(0);
  const [person, setPerson] = useState('');
  const [selection, selectEntry] = useState<PayoutRow>();
  const [refreshing, setRefreshing] = useState(false);
  const previousPeriod = useRef('');
  const [history, setHistory] = useState(false);
  const [breakdown, setBreakdown] = useState<{channel:'cash'|'card'|'total'; id?:string}>();
  const [details, setDetails] = useState<{ title: string; ids: Set<string> }>();
  const [fullScreen, setFullScreen] = useState(false);
  const [staff, setStaff] = useState<Set<string>>(new Set());
  const tableViewport = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(() => reportPreference('density') === 'compact');
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const [expanded, setExpanded] = useState(new Set<string>());
  const [overOnly, setOverOnly] = useState(false);
  const [eventFilter, setEventFilter] = useState('');
  const scaleRef = useRef(1);
  useEffect(() => { remember('density', compact ? 'compact' : 'details'); }, [compact]);
  useEffect(() => { setEventFilter(''); setCollapsed(new Set()); setExpanded(new Set()); }, [month, week]);
  const fullScreenDialog = useRef<HTMLDialogElement>(null);
  const fullScreenTrigger = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!fullScreen) return;
    const dialog = fullScreenDialog.current;
    const trigger = fullScreenTrigger.current;
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorX;
    root.style.overscrollBehaviorX = 'none';
    dialog?.setAttribute('closedby', 'none');
    dialog?.showModal();
    return () => {
      root.style.overscrollBehaviorX = previous;
      dialog?.close();
      trigger?.focus();
    };
  }, [fullScreen]);

  const paymentsTable = useRef<HTMLTableElement>(null);
  const eventsTable = useRef<HTMLTableElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const requestId = useRef(0);
  const loadLedger = useCallback(async (background = false) => {
    const id = ++requestId.current;
    if (!background) setRefreshing(true);
    try {
      const [result, directory] = await Promise.all([
        supabase.rpc('personnel_ledger', { p_month: month + '-01' }),
        supabase.from('personnel').select('id').eq('employment_type', 'staff'),
      ]);
      if (id !== requestId.current) return;
      if (result.error) throw result.error;
      if (directory.data) setStaff(new Set(directory.data.map(row => row.id)));
      const ledger = result.data as LedgerData;
      setData(ledger.reports[month] ?? { claims: [], events: [] });
      setPayoutData(ledger);
      setError('');
    } catch (caught) {
      if (id === requestId.current) setError(getErrorMessage(caught));
    } finally {
      if (id === requestId.current) setRefreshing(false);
    }
  }, [month]);

  useEffect(() => {
    const period = user?.id + month;
    if (previousPeriod.current !== period) {
      previousPeriod.current = period;
      setData(undefined);
      setPayoutData(undefined);
      setPerson('');
      selectEntry(undefined);
      setDetails(undefined);
      setBreakdown(undefined);
    }
    void loadLedger();
    const sequence = requestId;
    return () => { sequence.current++; };
  }, [month, reload, user?.id, loadLedger]);

  useEffect(() => {
    if (user?.id) return watchAccountingChanges(() => loadLedger(true));
  }, [user?.id, loadLedger]);

  const weeks = reportWeeks(month);
  const selectedWeek = week === null ? undefined : weeks[week];
  const report = data && buildPersonnelReport(data, selectedWeek, month);
  const monthLabel = monthFormat.format(new Date(`${month}-01T00:00:00Z`));
  const periodLabel = selectedWeek ? `${monthLabel}, ${selectedWeek.start}–${selectedWeek.end}` : monthLabel;

  const periodStart = `${month}-${String(selectedWeek?.start ?? 1).padStart(2, '0')}`;
  const periodEnd = `${month}-${String(selectedWeek?.end ?? weeks[weeks.length - 1]?.end ?? 31).padStart(2, '0')}`;
  const lines = useMemo(() => data && payoutData ? ledgerLines(payoutData, data, month) : [], [data,payoutData,month]);
  const allAccounts = useMemo(() => balances(lines,periodStart,periodEnd,payoutData?.personnel ?? []), [lines,periodStart,periodEnd,payoutData]);
  const accounts = allAccounts.filter(b => b.initial.cash || b.initial.card || b.history.some(l => l.date >= periodStart));
  const periodPayouts = (payoutData?.payouts ?? []).filter(row => !row.void_at && row.date >= periodStart && row.date <= periodEnd);
  const reportPayouts = periodPayouts.filter(row => !person || row.personnel_id === person);

  const download = async (format: PaymentsExportFormat) => {
    if (!report || exporting) return;
    setExporting(true);
    setExportError('');
    try {
      if (format === 'pdf') {
        const { downloadPersonnelPaymentsPdf } = await import('../lib/personnelPaymentsPdf');
        downloadPersonnelPaymentsPdf([
          { title: 'Работы и выплаты, BYN', table: paymentsTable.current, empty: 'За выбранный период записей нет.', employeeSheet: true },
          { title: 'Результат по мероприятиям, BYN', table: eventsTable.current, empty: 'За выбранный период мероприятий нет.' },
        ], periodLabel, people.get(person));
      } else {
        const { downloadPersonnelPaymentsWord } = await import('../lib/personnelPaymentsExport');
        downloadPersonnelPaymentsWord(report, periodLabel, person, people.get(person), reportPayouts, amountDue, accounts);
      }
      setExportOpen(false);
    } catch (caught) {
      setExportError(getErrorMessage(caught));
    } finally {
      setExporting(false);
    }
  };

  const payoutRows = report?.rows ?? [];
  const people = new Map(payoutRows.filter(row => row.personKey).map(row => [row.personKey, row.name]));
  const rows = payoutRows.filter(row => !person || row.personKey === person);
  const amountDue = totalDue(accounts, person);
  const balanceTitles = {cash:'Остаток наличными к выплате',card:'Остаток безналичными к выплате',total:'Остаток к выплате'};
  const interval = week === null ? 'за месяц' : 'за неделю';
  const periodAccrued = reportPaymentBalance(rows, reportPayouts).accrued;
  const byPerson = new Map<string, PayoutRow[]>();
  for (const row of rows) {
    const key = row.personKey || row.name;
    const entries = byPerson.get(key) ?? [];
    entries.push(row);
    byPerson.set(key, entries);
  }
  for (const account of accounts) {
    people.set(account.id, account.name);
    if ((!person || person === account.id) && !byPerson.has(account.id)) byPerson.set(account.id, []);
  }
  for (const payout of reportPayouts) {
    if (!byPerson.has(payout.personnel_id)) byPerson.set(payout.personnel_id, []);
  }
  for (const entry of payoutData?.personnel ?? []) {
    if (periodPayouts.some(row => row.personnel_id === entry.id)) people.set(entry.id, entry.name);
  }
  const personName = (key: string, entries: PayoutRow[]) => {
    const label = people.get(key) || entries[0]?.name || key;
    return entries[0]?.vehicle && !entries[0].personKey ? reportVehicleName(label) : paymentName(label);
  };
  const warehouseDates = [...new Set(rows.filter(row => row.warehouse && !row.eventId).map(row => row.workDate || row.date))].sort();
  const events = report?.events ?? [];
  const selectedEvent = events.find(result => result.event.id === eventFilter)?.event.id;
  const groups = events.flatMap(result => {
    const { event } = result;
    const entries = rows.filter(row => row.eventId === event.id);
    return entries.length ? [{ event, totals: eventWorkTotals(result), entries }] : [];
  });
  const hasStandalone = rows.some(row => !row.eventId && !row.warehouse && !isOtherExpense(row));
  const orderedPeople = [...byPerson].sort((a, b) => Number(staff.has(b[0])) - Number(staff.has(a[0])) ||
    personName(...a).localeCompare(personName(...b), 'ru'));
  const visibleGroups = groups.filter(group => !selectedEvent || group.event.id === selectedEvent);
  const gridControls = <GridControls compact={compact} setCompact={setCompact} disabled={!visibleGroups.length}
    collapsed={visibleGroups.every(group => collapsed.has(group.event.id))}
    changeAll={collapse => setCollapsed(current => {
      const next = new Set(current);
      for (const { event } of visibleGroups) {
        if (collapse) next.add(event.id);
        else next.delete(event.id);
      }
      return next;
    })} />;
  const totalColumns = ['Итого расходы', 'Итого доставка', 'Итого работы', 'Склад', 'Всего',
    'Оплачено нал.', 'Оплачено на карту', 'Остаток нал.', 'Остаток на карту', 'Остаток к выплате'];
  const totalColors = ['bg-[#f4cccc]', 'bg-[#d9eaf7]', 'bg-white', 'bg-[#fff2cc]', 'bg-[#ffe599]',
    'bg-[#d9ead3]', 'bg-[#cfe2f3]', 'bg-[#d9ead3]', 'bg-[#cfe2f3]', 'bg-[#ffe599]'];
  const sum = (entries: PayoutRow[]) => sumClaimAmounts(entries.map(row => row.amount));
  const warehouseSum = (entries: PayoutRow[]) => sumClaimAmounts(entries.map(row => row.warehouseReference ?? row.amount));
  const detailFilters: ((row: PayoutRow) => boolean)[] = [
    isOtherExpense,
    deliveryPayment,
    workPayment,
  ];
  const summary = (entries: PayoutRow[], personKey?: string) => {
    const due = totalDue(accounts, personKey || person);
    const { accrued, paid } = reportPaymentBalance(entries, reportPayouts.filter(row => !personKey || row.personnel_id === personKey));
    return [
      ...detailFilters.map(matches => sum(entries.filter(matches))),
      warehouseSum(entries.filter(row => row.warehouse)),
      accrued.total,
      paid.cash, paid.card, due.cash, due.card, due.total,
    ];
  };
  const periodTotals = summary(rows);
  const personTotals = new Map(orderedPeople.map(([key, entries]) => [key, summary(entries, key)]));
  const visibleTotals = totalColumns.flatMap((label, index) =>
    index === 9 || periodTotals[index] || [...personTotals.values()].some(values => values[index]) ? [{ label, index }] : []);
  const hasGrid = orderedPeople.length > 0;
  useLayoutEffect(() => {
    if (!fullScreen || !hasGrid || !tableViewport.current) return;
    const saved = Number(reportPreference('zoom'));
    if (saved >= 0.2 && saved <= 1.8) scaleRef.current = saved;
    const detach = attachGridZoom(tableViewport.current, scaleRef);
    return () => { detach(); remember('zoom', String(scaleRef.current)); };
  }, [fullScreen, hasGrid]);
  const shortDate = (date: string) => date.slice(5, 10).split('-').reverse().join('.');
  const moneyCell = (value: number) => value ? money.format(value) : '—';

  const renderDetailTotal = (entries: PayoutRow[], title: string) => {
    if (!entries.length) return moneyCell(0);
    const amount = money.format(sum(entries));
    return <button type="button" aria-haspopup="dialog"
      className="min-h-8 rounded px-1 text-[#705000] underline underline-offset-2 hover:bg-[#fff2cc]"
      aria-label={`Показать ${title.toLowerCase()}, ${amount} BYN`}
      onClick={() => setDetails({ title, ids: new Set(entries.map(row => row.id)) })}>{amount}</button>;
  };
  const renderSummary = (entries: PayoutRow[], index: number, value: number, id?:string) => {
    if (index >= 7) {
      const channel = (['cash','card','total'] as const)[index-7];
      return <button type="button" aria-haspopup="dialog" className="min-h-8 underline underline-offset-2"
        aria-label={balanceTitles[channel] + ', ' + money.format(value)}
        onClick={()=>setBreakdown({channel,id:id || person})}>{moneyCell(value)}</button>;
    }
    const matches = detailFilters[index];
    return index < detailFilters.length && (index === 0 || week === null)
      ? renderDetailTotal(entries.filter(matches), totalColumns[index])
      : moneyCell(value);
  };
  const detailEntries = details ? rows.filter(row => details.ids.has(row.id)) : [];
  const venues = new Map(groups.map(({ event }) => [event.id, event.venue]));
  const interactive = canEdit && !exportOpen && !refreshing;
  const [deletingExpense, setDeletingExpense] = useState(false);
  const canDeleteExpense = interactive && canAccess(user, 'personnel-report', 3) && canAccess(user, 'payments', 3);
  const deletePaidExpense = async (row: PayoutRow) => {
    const source = row.expenseClaim;
    if (!canDeleteExpense || !row.paid || source?.revision === undefined || deletingExpense) return;
    if (!window.confirm(`Удалить выплаченный расход «${source.description || row.work}» на ${money.format(row.amount)} BYN (${row.name})? Сумма заявки уменьшится. Изменение сохранится в истории.`)) return;
    setDeletingExpense(true);
    try {
      const { error } = await supabase.rpc('personnel_report_delete_paid_expense', {
        p_claim: source.id, p_revision: source.revision, p_line: source.index,
      });
      if (error) throw error;
      setDetails(undefined);
      setReload(n => n + 1);
    } catch (caught) {
      window.alert(getErrorMessage(caught));
    } finally {
      setDeletingExpense(false);
    }
  };
  const edit = (row: PayoutRow) => {
    setDetails(undefined);
    selectEntry(row);
  };
  const renderWork = (entry: PayoutRow, compact = false) => {
    const quantity = compact ? undefined : entry.days ?? entry.hours;
    return <div key={entry.id} className="flex flex-col items-end py-0.5">
      {interactive && !entry.paid && entry.warehouseReference == null ? <button type="button" aria-label={`Изменить ${entry.work}, ${paymentName(entry.name)}`}
        onClick={() => edit(entry)}
        className="inline-flex min-h-8 items-center gap-1 rounded px-1 font-medium text-[#705000] hover:bg-[#fff2cc]">
        {money.format(entry.amount)}<Pencil aria-hidden="true" className="h-3 w-3" />
      </button> : <span className="font-medium">{money.format(entry.warehouseReference ?? entry.amount)}
        {entry.warehouseReference != null && <small className="block">Справочно · без начисления</small>}
      </span>}
      {!compact && entry.expense && entry.vehicle && <span className="text-[11px] text-[#4e5054]">{reportVehicleName(entry.vehicle)}</span>}
      {quantity !== undefined && <span className="text-[11px] text-[#4e5054]">{number.format(quantity)} {entry.days === undefined ? 'ч' : 'дн.'} × {entry.rate ? number.format(Number(entry.rate.replace(',', '.'))) : '—'}</span>}
    </div>;
  };
  const sheetCell = 'border border-[#c9cbd0] px-1.5 py-1 sm:px-2.5 sm:py-1.5';
  const sheetNumber = sheetCell + ' whitespace-nowrap text-right tabular-nums';
  const frozen = sheetCell + ' sticky left-0 z-10 min-w-[6rem] max-w-[8rem] text-left sm:min-w-[8rem] sm:max-w-[11rem]';
  const columnColor = (kind: GridColumn['kind']) => kind === 'delivery' ? ' bg-[#d9eaf7] font-medium' : kind === 'expenses' ? ' bg-[#fff2cc]' : kind === 'works' ? ' bg-[#ffe599] font-medium' : '';
  const renderColumn = (column: GridColumn, dense: boolean, personKey?: string) => {
    const entries = personKey === undefined ? column.rows : column.rows.filter(row => (row.personKey || row.name) === personKey);
    const detail = column.kind === 'work';
    const showDetails = column.key === 'event' || column.kind === 'expenses' || column.kind === 'delivery';
    return <td key={column.key} className={sheetNumber + columnColor(column.kind)}>
      {!entries.length ? '—' : showDetails ? renderDetailTotal(entries, column.name) : personKey !== undefined && detail ?
        entries.map(entry => {
          const description = gridDescription(column, entry);
          return <div key={entry.id} title={column.key === 'доставка' ? description : entry.work}>
            {!dense && description && <span className="block max-w-32 whitespace-normal text-[11px] text-gray-600">{description}</span>}
            {renderWork(entry, dense || column.key === 'доставка')}
          </div>;
        }) : moneyCell(sum(entries))}
    </td>;
  };
  const renderGrid = (print = false) => {
    const dense = compact && !print;
    const shown = (print ? groups : visibleGroups).map(group => ({
      ...group, columns: reportColumns(group.entries, !print && collapsed.has(group.event.id)),
    }));
    const dates = !print && selectedEvent ? [] : warehouseDates;
    const standalone = hasStandalone && (print || !selectedEvent);
    const detailColumns = dates.length + Number(standalone) + shown.reduce((count, group) => count + group.columns.length, 0);
    return hasGrid ? <div className={fullScreen ? 'relative min-h-0 flex-1 overflow-hidden overscroll-none' : ''}>
    <div tabIndex={print ? undefined : 0} ref={print ? undefined : tableViewport} className={fullScreen ? 'absolute inset-0 origin-top-left overflow-auto overscroll-none [touch-action:pan-x_pan-y] [will-change:transform]' : 'max-h-[65vh] overflow-auto'}
      role="region" aria-label="Таблица выплат по сотрудникам и мероприятиям">
      <table ref={print ? paymentsTable : undefined}
        onMouseOver={print ? undefined : event => {
          const table = event.currentTarget;
          const cell = (event.target as Element).closest('td');
          const column = cell?.closest('tbody') ? cell.cellIndex : -1;
          if (table.dataset.column === String(column)) return;
          table.dataset.column = String(column);
          table.querySelectorAll('.cross').forEach(el => el.classList.remove('cross'));
          if (column < 1) return;
          table.querySelectorAll(`tbody td:nth-child(${column + 1}), tfoot tr:first-child td:nth-child(${column + 1})`).forEach(el => el.classList.add('cross'));
          let offset = 0;
          let subColumn = column;
          for (const heading of table.tHead!.rows[0].cells) {
            if (column < offset + heading.colSpan) {
              heading.classList.add('cross');
              if (heading.rowSpan === 1) table.tHead!.rows[1].cells[subColumn]?.classList.add('cross');
              break;
            }
            if (heading.rowSpan === 2) subColumn -= heading.colSpan;
            offset += heading.colSpan;
          }
        }}
        onMouseLeave={event => {
          delete event.currentTarget.dataset.column;
          event.currentTarget.querySelectorAll('.cross').forEach(el => el.classList.remove('cross'));
        }}
        className={`${print ? '' : `pay-sheet ${dense ? 'dense' : ''}`} w-max min-w-full border-separate border-spacing-0 bg-white text-[11px] leading-tight text-[#202124] [text-size-adjust:100%] sm:text-xs`}>
        <thead>
          <tr>
            <th rowSpan={2} scope="col" className={frozen + ' bg-[#efefef]'}>Сотрудник</th>
            {dates.length > 0 && <th colSpan={dates.length} scope="colgroup" className={sheetCell + ' bg-[#fff2cc] text-center'}>Склад</th>}
            {shown.map(({ event, columns, totals }) => {
              return <th key={event.id} colSpan={columns.length} scope="colgroup"
                className={sheetCell + (reportPaymentChannel(event) === 'card' ? ' bg-[#cfe2f3]' : ' bg-[#d9ead3]') + ' text-left font-semibold'}>
                {print ? <>{shortDate(event.event_date)} {event.venue || event.name}</> :
                  <button type="button" title={event.name} className="flex min-h-9 w-full items-center justify-between gap-2 text-left"
                    aria-expanded={!collapsed.has(event.id)} onClick={() => setCollapsed(current => toggle(current, event.id))}>
                    <span className="max-w-44 whitespace-normal break-words">{shortDate(event.event_date)} · {event.venue || event.name}</span>
                    <ChevronDown size={15} className={collapsed.has(event.id) ? '-rotate-90' : ''} />
                  </button>}
                {(print || (!dense && !collapsed.has(event.id))) && <EventWorkTotals {...totals} showLabel={false} />}
              </th>;
            })}
            {standalone && <th rowSpan={2} scope="col" className={sheetCell + ' bg-[#f4cccc]'}>Без мероприятия</th>}
            {visibleTotals.length > 0 && <th colSpan={visibleTotals.length} scope="colgroup" className={sheetCell + ' bg-[#efefef] text-center'}>{week === null ? 'Итого за месяц' : 'Итого за неделю'}</th>}
          </tr>
          <tr>
            {dates.map(date => <th key={date} scope="col" className={sheetCell + ' bg-[#fff2cc]'}>{shortDate(date)}</th>)}
            {shown.flatMap(({ event, columns }) => columns.map(col =>
              <th key={event.id + col.key} scope="col" className={sheetCell + ' min-w-20 max-w-32 text-left ' + (columnColor(col.kind) || 'bg-[#f3f3f3]')}>
                {col.key === 'event' ? col.name : gridColumnTitle(col)}
              </th>))}
            {visibleTotals.map(({ label, index }) => <th key={label} scope="col" className={`${sheetCell} ${totalColors[index]} ${index === 9 ? 'font-semibold' : ''} max-w-28`}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {orderedPeople.map(([key, entries]) => <tr key={key} className="even:bg-[#f8f9fa] hover:bg-[#fffaf0]">
            <th scope="row" className={frozen + ' bg-[#f4f4f5] font-semibold'}>{personName(key, entries)}</th>
            {dates.map(date => {
              const shifts = entries.filter(row => !row.eventId && row.warehouse && (row.workDate || row.date) === date);
              return <td key={date} className={sheetNumber}>{shifts.length ? shifts.map(entry => renderWork(entry, dense)) : '—'}</td>;
            })}
            {shown.map(({ columns }) => columns.map(col => renderColumn(col, dense, key)))}
            {standalone && <td className={sheetNumber}>{entries.filter(row => !row.eventId && !row.warehouse && !isOtherExpense(row)).map(entry => renderWork(entry, dense))}</td>}
            {visibleTotals.map(({index}) => <td key={totalColumns[index]} className={`${sheetNumber} ${totalColors[index]} ${index === 9 ? 'font-semibold' : 'font-medium'}`} data-negative={personTotals.get(key)![index] < 0}>{renderSummary(entries, index, personTotals.get(key)![index], key)}</td>)}
          </tr>)}
        </tbody>
        <tfoot className="bg-[#efefef] font-semibold"><tr>
          <th scope="row" className={frozen + ' bg-[#efefef]'}>Итого</th>
          {dates.map(date => <td key={date} className={sheetNumber}>{moneyCell(warehouseSum(rows.filter(row => !row.eventId && row.warehouse && (row.workDate || row.date) === date)))}</td>)}
          {shown.map(({ columns }) => columns.map(col => renderColumn(col, dense)))}
          {standalone && <td className={sheetNumber}>{moneyCell(sum(rows.filter(row => !row.eventId && !row.warehouse && !isOtherExpense(row))))}</td>}
          {visibleTotals.map(({index}) => <td key={totalColumns[index]} className={`${sheetNumber} ${totalColors[index]} ${index === 9 ? 'font-semibold' : ''}`} data-negative={periodTotals[index] < 0}>{renderSummary(rows, index, periodTotals[index])}</td>)}
        </tr>
        {visibleTotals.length > 0 && <tr>
          <th scope="row" className={frozen + ' bg-[#efefef]'}>Сверка</th>
          {detailColumns > 0 && <td colSpan={detailColumns} />}
          <td colSpan={visibleTotals.length} className={sheetCell + ' text-right'}>
            <div className="grid gap-1 whitespace-normal text-left sm:grid-cols-2">
              {(['cash','card'] as const).map(channel=>{
                const title='Начислено '+(channel==='cash'?'наличными ':'безналичными ')+interval;
                return <div key={channel} className={channel==='cash'?'bg-[#d9ead3]':'bg-[#cfe2f3]'}>
                  <button type="button" aria-haspopup="dialog" className="block min-h-9 p-1 text-left underline underline-offset-2"
                    onClick={()=>setDetails({title,ids:new Set(rows.filter(row=>row.payment===channel).map(row=>row.id))})}>
                    {title} {money.format(periodAccrued[channel])}
                  </button>
                  <button type="button" aria-haspopup="dialog" className="block min-h-9 p-1 text-left underline underline-offset-2"
                    onClick={()=>setBreakdown({channel,id:person})}>{balanceTitles[channel]} {money.format(amountDue[channel])}</button>
                </div>;
              })}
            </div>
          </td>
        </tr>}</tfoot>
      </table>
    </div>
  </div> : <p className="px-3 py-4 text-sm text-gray-400">За выбранный период записей нет.</p>;

  };
  const paymentGrid = renderGrid();
  const renderResults = (print = false) => {
    const filtered = print ? events : events.filter(({ event, metrics }) =>
      (!selectedEvent || selectedEvent === event.id) && (!overOnly ||
        sumClaimAmounts(metrics.map(m => m.cost)) > sumClaimAmounts(metrics.map(m => m.budget))));
    return filtered.length ? <div className="overflow-x-auto"><table ref={print ? eventsTable : undefined} className="w-full min-w-[42rem] text-xs sm:text-sm">
            <thead className="bg-gray-800 text-xs text-gray-300"><tr>
              {['Мероприятие', 'Работа', 'По смете', 'Затраты', 'Остаток'].map((label, index) =>
                <th key={label} scope="col" className={index >= 2 ? numericCell : cell}>{label}</th>)}
            </tr></thead>
            {filtered.map(result => {
              const { event, metrics } = result;
              const totals = eventWorkTotals(result);
              const workBudget = sumClaimAmounts(metrics.map(metric => metric.budget));
              const workCost = sumClaimAmounts(metrics.map(metric => metric.cost));
              const workBalance = sumClaimAmounts([workBudget, -workCost]);
              return <tbody key={event.id} className="border-b border-gray-800 last:border-b-0">
                <tr className="bg-gray-800/50 font-semibold">
                  <th scope="row" className={cell}>
                    {print ? event.event_date.split('-').reverse().join('.') :
                      <button type="button" aria-expanded={expanded.has(event.id)} onClick={() => setExpanded(current => toggle(current, event.id))}
                        className="inline-flex min-h-10 items-center gap-2 text-left hover:text-accent-300">
                        <ChevronDown size={16} className={expanded.has(event.id) ? '' : '-rotate-90'} />
                        {shortDate(event.event_date)} · {event.name}
                      </button>}
                    {event.venue && <span className="block font-normal">{event.venue}</span>}
                    <EventWorkTotals {...totals} showLabel={false} />
                  </th>
                  <td className={cell}>Всего с доставкой</td>
                  <td className={numericCell}>{money.format(workBudget)}</td>
                  <td className={numericCell}>{money.format(workCost)}</td>
                  <td className={numericCell + (workBalance < 0 ? ' text-red-300' : ' text-emerald-300')}>{money.format(workBalance)}</td>
                </tr>
                {(print || expanded.has(event.id)) && metrics.map(metric => <tr key={metric.name}>
                  <td className={cell}></td><td className={cell + ' capitalize'}>{metric.name}</td><td className={numericCell}>{money.format(metric.budget)}</td>
                  <td className={numericCell}>{money.format(metric.cost)}</td><td className={numericCell}>{money.format(metric.budget - metric.cost)}</td>
                </tr>)}
              </tbody>;
            })}
          </table></div> : <p className="px-3 py-4 text-sm text-gray-400">Нет мероприятий по выбранным условиям.</p>;
  };

  return <div className="space-y-4">
    {exportOpen && <div aria-hidden="true" className="pointer-events-none fixed left-[-100000px] top-0 opacity-0">
      {renderGrid(true)}{renderResults(true)}
    </div>}
    <Calendar monthFilter selectedPeriod={{ year: Number(month.slice(0, 4)), month: Number(month.slice(5)) - 1 }}
      onPeriodChange={period => {
        if (exporting) return;
        setMonth(`${String(period.year).padStart(4, '0')}-${String(period.month + 1).padStart(2, '0')}`);
        setWeek(null);
      }}
      toolbarActions={<label className="report-week flex items-center gap-2 text-xs text-gray-400 sm:ml-3">Неделя
        <select className={control} disabled={exporting} value={week ?? ''} onChange={event => {
          setWeek(event.target.value === '' ? null : Number(event.target.value));

        }}>
          <option value="">Весь месяц</option>
          {weeks.map(({ start, end }, index) => <option key={start} value={index}>{start}–{end}</option>)}
        </select>
      </label>} />
    <nav aria-label="Разделы отчёта по выплатам" className="flex gap-x-4 overflow-x-auto whitespace-nowrap border-b border-gray-800">
      {([['report', 'Начисления'], ['payouts', 'Выплаты'], ['moves', 'Переносы и корректировки'], ['balance', 'Остатки'], ['history', 'История операций']] as const).map(([key, label]) =>
        <button key={key} type="button" aria-pressed={tab === key} className={`min-h-11 border-b-2 px-1 text-sm font-medium ${tab === key ? 'border-accent-500 text-white' : 'border-transparent text-gray-400 hover:text-gray-100'}`}
          onClick={() => setTab(key)}>{label}</button>)}
    </nav>
    {closed && <p className="text-sm text-amber-300">Период закрыт. Корректировки доступны в открытом месяце.</p>}
    {tab === 'report' && <div className="flex flex-wrap items-end gap-3">
      <EmployeeFilter people={people} value={person} onChange={setPerson} disabled={refreshing} />
      <select aria-label="Мероприятие" className={control + ' min-w-0 flex-1 basis-52'} value={selectedEvent || ''} onChange={e => setEventFilter(e.target.value)}>
        <option value="">Все мероприятия</option>
        {events.map(({ event }) => <option key={event.id} value={event.id}>{shortDate(event.event_date)} · {event.name} {event.venue}</option>)}
      </select>
      <button type="button" aria-label="Обновить" title="Обновить" className={control} disabled={refreshing} onClick={() => setReload(value => value + 1)}>
        <RefreshCw size={17} className={refreshing ? 'motion-safe:animate-spin' : ''} />
      </button>
      <button type="button" disabled={!report || refreshing} aria-haspopup="dialog"
        className={`${control} inline-flex items-center gap-2 disabled:opacity-50`}
        onClick={() => { setExportError(''); setExportOpen(true); }}>
        <Download aria-hidden="true" className="h-4 w-4" />Скачать отчёт
      </button>
    </div>}
    {selection && data && payoutData && canEdit && <ReportEntryEditor row={selection} events={data.events} claims={data.claims}
      onClose={() => selectEntry(undefined)}
      onSaved={() => { selectEntry(undefined); setReload(n => n + 1); }} />}
    {breakdown && <PeoplePicker drawer fixedHeader title={balanceTitles[breakdown.channel]} closeLabel="Закрыть расшифровку"
      onClose={()=>setBreakdown(undefined)}>
      <p className="text-sm text-gray-400">{periodLabel} · BYN</p>
      <p className="my-3 text-sm">Отрицательный остаток уменьшает сумму к выплате. Перенос между наличными и картой не меняет общий долг.</p>
      {balanceBreakdown(accounts,periodStart,breakdown.channel,breakdown.id).map(group=>
        <details key={group.label} className="border-t border-gray-800 py-3">
          <summary className="cursor-pointer"><strong className="float-right ml-2 tabular-nums">{money.format(group.amount)}</strong>{group.label}</summary>
          {group.entries.map((entry,i)=><div key={i} className="mt-2 flex justify-between gap-2 text-sm">
            <div>{entry.name}<p className="text-xs text-gray-400">{entry.date && shortDate(entry.date)+' · '}{entry.title}</p></div>
            <span className="whitespace-nowrap tabular-nums">{money.format(entry.amount)}</span>
          </div>)}
        </details>)}
      <p className="border-t border-gray-700 pt-3 text-right font-semibold">Итого {money.format(totalDue(accounts,breakdown.id)[breakdown.channel])} BYN</p>
    </PeoplePicker>}
    {details && <PeoplePicker drawer fixedHeader title={details.title} closeLabel="Закрыть детализацию"
      onClose={() => { setDetails(undefined); }}>
      <div className="space-y-3">
        <ul className="divide-y divide-gray-800">
          {detailEntries.map(row => <li key={row.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-start justify-between gap-x-3 text-sm">
              <div className="min-w-0 break-words">
                <p className="font-medium">{deliveryPayment(row) ? deliveryDescription(row) : row.expenseClaim?.description || row.work}</p>
                <p className="text-xs text-gray-400">{row.vehicle && !row.personKey ? reportVehicleName(row.name) : row.name} · {shortDate(row.workDate || row.date)}{row.paid ? ' · Выплачено' : ''}</p>
                <p className="text-xs text-gray-400">
                  {[row.eventId && venues.get(row.eventId), deliveryPayment(row) ? (row.payment === 'cash' ? 'Наличные' : 'Безналичные') : reportVehicleName(row.vehicle)].filter(Boolean).join(' · ')}
                </p>
              </div>
              <strong className="tabular-nums">{money.format(row.amount)} BYN</strong>
            </div>
            {canDeleteExpense && row.paid && row.expenseClaim?.revision !== undefined &&
              <button type="button" disabled={deletingExpense} onClick={() => void deletePaidExpense(row)}
                className="min-h-11 text-sm text-red-300 hover:underline">Удалить выплаченный расход</button>}
            {interactive && !row.paid && <button type="button" className="min-h-11 text-sm text-accent-300 hover:underline"
              onClick={() => edit(row)}>Изменить или удалить</button>}
          </li>)}
        </ul>
        <p className="border-t border-gray-800 pt-3 text-right text-sm font-semibold">Итого {money.format(sum(detailEntries))} BYN</p>
      </div>
    </PeoplePicker>}
    {exportOpen && <PeoplePicker title="Скачать отчёт" closeLabel="Закрыть выбор формата"
      onClose={() => { if (!exporting) setExportOpen(false); }}>
      <div className="grid gap-2">
        <p className="text-sm text-gray-400">Все мероприятия за выбранный период, с учётом выбора сотрудника. Свёрнутые разделы будут раскрыты.</p>
        <button type="button" disabled={exporting} onClick={() => void download('pdf')} className={control}>PDF</button>
        <button type="button" disabled={exporting} onClick={() => void download('docx')} className={control}>Word (.docx)</button>
        {exporting && <p role="status" className="text-sm text-gray-400">Готовим отчёт…</p>}
        {exportError && <p role="alert" className="text-sm text-red-300">{exportError}</p>}
      </div>
    </PeoplePicker>}
    {error ? <p role="alert" className="rounded-lg border border-red-800 bg-gray-900 px-3 py-2 text-sm text-red-300">{error}</p> :
      !report || !payoutData ? <LoadingSkeleton shape="summary" label="Загрузка отчёта…" /> :
      tab === 'payouts' ? <PersonnelReportPayouts accounts={accounts} key={periodStart + periodEnd + reload} data={{ ...payoutData, payouts: periodPayouts }}
        start={periodStart} end={periodEnd} canEdit={canEdit} onChanged={targetMonth => {
          if (targetMonth) {
            setMonth(targetMonth);
            setWeek(null);
          }
          setReload(value => value + 1);
        }} /> :
      tab !== 'report' ? <PersonnelLedger key={tab+periodStart+periodEnd+reload} tab={tab} data={payoutData}
        accounts={tab === 'history' ? allAccounts : accounts} start={periodStart} end={periodEnd} canEdit={canEdit}
        refresh={() => setReload(value => value + 1)} /> : <>
        <dl aria-label="К выплате за период" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {([{ label: 'К выплате', value: amountDue.total, Icon: Wallet },
            { label: 'Наличными', value: amountDue.cash, Icon: Banknote },
            { label: 'На карту', value: amountDue.card, Icon: CreditCard }]).map(({ label, value, Icon }, i) =>
            <div key={label} className={`rounded-xl border p-4 ${i ? 'border-gray-800 bg-gray-900' : 'col-span-2 border-accent-800 bg-accent-900 sm:col-span-1'}`}>
              <dt className="flex items-center gap-2 text-sm text-gray-300"><Icon size={17} className="text-accent-400" />{label}</dt>
              <dd className={`mt-2 break-words text-lg font-semibold tabular-nums lg:text-2xl ${value < 0 ? 'text-red-300' : i ? '' : 'text-accent-300'}`}>
                <button type="button" aria-haspopup="dialog" className="underline underline-offset-4"
                  onClick={()=>setBreakdown({channel:i===1?'cash':i===2?'card':'total',id:person})}>
                  {money.format(value)} <span className="text-xs font-medium text-gray-400">BYN</span></button></dd>
            </div>)}
        </dl>
        {selectedEvent && <p className="text-sm text-gray-300">Показано одно мероприятие. Суммы к выплате и итоговые столбцы относятся ко всему выбранному периоду.</p>}
        {selectedEvent && !visibleGroups.length && <p className="text-sm text-gray-400">По этому мероприятию нет начислений для выбранного сотрудника.</p>}
        <section aria-labelledby="work-report-title" className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-3 py-2">
            <h2 id="work-report-title" className="text-sm font-semibold sm:text-base">Работы и выплаты, BYN</h2>
            {hasGrid && gridControls}
            {orderedPeople.length > 0 && <button ref={fullScreenTrigger} type="button" aria-haspopup="dialog"
              className={`${control} inline-flex items-center gap-2`} onClick={() => setFullScreen(true)}>
              <Maximize className="h-4 w-4" aria-hidden="true" />На весь экран
            </button>}
          </header>
          {fullScreen ? createPortal(
            <dialog ref={fullScreenDialog} aria-label="Таблица выплат на весь экран"
              onCancel={event => event.preventDefault()}
              onKeyDown={event => {
                if (event.key === 'Escape' && event.target instanceof Element && event.target.closest('dialog') === event.currentTarget) {
                  event.preventDefault();
                  setFullScreen(false);
                }
              }}
              className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden bg-gray-900 p-0 text-gray-100">
              <div className="flex h-full flex-col pb-[env(safe-area-inset-bottom)]">
                <header className="flex shrink-0 items-center justify-between border-b border-gray-700 px-2 pt-[env(safe-area-inset-top)]">
                  {gridControls}
                  <button type="button" aria-label="Закрыть полноэкранный отчёт"
                    className="grid h-11 w-11 place-items-center rounded-lg hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                    onClick={() => setFullScreen(false)}>
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </header>
                {paymentGrid}
              </div>
            </dialog>, document.body) : paymentGrid}

        </section>
        <section aria-labelledby="event-report-title" className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-3 py-2">
            <h2 id="event-report-title" className="font-semibold">Результат по мероприятиям, BYN</h2>
            <label className="flex min-h-10 items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" checked={overOnly} onChange={e => setOverOnly(e.target.checked)} className="h-4 w-4 accent-accent-500" />
              Только с перерасходом
            </label>
          </header>
          {renderResults()}
        </section>
      </>}
    {tab === 'payouts' && <details className="rounded-xl border border-gray-800 bg-gray-900" onToggle={event => setHistory(event.currentTarget.open)}>
      <summary className="cursor-pointer px-3 py-3 text-sm font-medium">История выплат</summary>
      {history && <PersonnelPaymentsHistory />}
    </details>}
  </div>;
}
