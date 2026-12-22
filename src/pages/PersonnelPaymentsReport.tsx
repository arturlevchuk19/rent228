import { Fragment, useMemo, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, Maximize, Pencil, X } from 'lucide-react';
import { Calendar } from './Calendar';
import { balances, ledgerLines, totalDue, type LedgerData } from '../lib/personnelLedger';
import { PersonnelLedger } from '../components/PersonnelLedger';
import { PersonnelReportPayouts } from '../components/PersonnelReportPayouts';
import { PeoplePicker } from '../components/PeoplePicker';
import { PersonnelPaymentsHistory } from '../components/PersonnelPaymentsHistory';
import { useAuth } from '../contexts/authContext';
import { minskToday, sumClaimAmounts } from '../lib/employeeClaimMath';
import type { PaymentsExportFormat } from '../lib/personnelPaymentsExport';
import { getErrorMessage } from '../lib/errors';
import { buildPersonnelReport, rateForReportAmount, reportWeeks, reportWorkKey, reportPaymentChannel, reportPaymentBalance, type PayoutRow, type PersonnelReportData, type ReportEvent } from '../lib/personnelPaymentsReport';
import { installationSubworks, installationWorkName, isInstallationGroupWork } from '../lib/installationWork';
import { canAccess } from '../lib/roles';
import { supabase } from '../lib/supabase';

type ReportColumn = { key: string; name: string; date?: string };

const monthFormat = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const profitLabel = (balance: number | null) => `Прибыль: ${balance === null ? '—' : `${money.format(balance)} BYN`}`;
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const cell = 'border-r border-gray-800 px-3 py-2 text-left last:border-r-0';
const numericCell = cell + ' text-right tabular-nums whitespace-nowrap';
const minTableScale = 20;
const maxTableScale = 180;
const isVehicleExpense = (row: PayoutRow) => row.expense && row.work === 'Машина';
const isOtherExpense = (row: PayoutRow) => row.expense && !isVehicleExpense(row);
const control = 'min-h-11 rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm text-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500';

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
  const [editing, setEditing] = useState<{ row: PayoutRow; value: string }>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState('');
  const [history, setHistory] = useState(false);
  const [expenseIds, setExpenseIds] = useState<string[]>();
  const [expenseEdit, setExpenseEdit] = useState<{ row: PayoutRow; amount: string; description: string }>();
  const [expenseBusy, setExpenseBusy] = useState(false);
  const [expenseError, setExpenseError] = useState('');
  const [fullScreen, setFullScreen] = useState(false);
  const [tableScale, setTableScale] = useState(100);
  const [tableSize, setTableSize] = useState({ width: 0, height: 0 });
  const tableViewport = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(100);
  const fullScreenDialog = useRef<HTMLDialogElement>(null);
  const fullScreenTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!fullScreen) return;
    const dialog = fullScreenDialog.current;
    const trigger = fullScreenTrigger.current;
    const viewport = tableViewport.current;
    let pinch: { distance: number; scale: number } | undefined;
    const distance = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const startPinch = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        pinch = { distance: distance(event.touches), scale: scaleRef.current };
      }
    };
    const movePinch = (event: TouchEvent) => {
      if (event.touches.length !== 2 || !pinch?.distance) return;
      if (event.cancelable) event.preventDefault();
      setTableScale(Math.max(minTableScale, Math.min(maxTableScale, Math.round(pinch.scale * distance(event.touches) / pinch.distance))));
    };
    const endPinch = () => { pinch = undefined; };
    dialog?.showModal();
    const table = paymentsTable.current;
    const measureTable = () => {
      if (table) setTableSize({ width: table.offsetWidth, height: table.offsetHeight });
    };
    const observer = new ResizeObserver(measureTable);
    if (table) observer.observe(table);
    measureTable();
    viewport?.addEventListener('touchstart', startPinch, { passive: true });
    viewport?.addEventListener('touchmove', movePinch, { passive: false });
    viewport?.addEventListener('touchend', endPinch);
    viewport?.addEventListener('touchcancel', endPinch);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('touchstart', startPinch);
      viewport?.removeEventListener('touchmove', movePinch);
      viewport?.removeEventListener('touchend', endPinch);
      viewport?.removeEventListener('touchcancel', endPinch);
      dialog?.close();
      trigger?.focus();
    };
  }, [fullScreen]);
  const syncFrozenColumn = (viewport: HTMLDivElement) => {
    viewport.style.setProperty('--report-frozen-offset', `${Math.max(0, viewport.scrollLeft) / (scaleRef.current / 100)}px`);
  };
  useEffect(() => {
    scaleRef.current = tableScale;
    if (fullScreen && tableViewport.current) syncFrozenColumn(tableViewport.current);
  }, [fullScreen, tableScale]);

  const paymentsTable = useRef<HTMLTableElement>(null);
  const eventsTable = useRef<HTMLTableElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    let current = true;
    setData(undefined);
    setPayoutData(undefined);
    setError('');
    setEditing(undefined);
    setSaveError('');
    setPerson('');
    const args = { p_month: month + '-01' };
    void supabase.rpc('personnel_ledger', args).then(result => {
      if (!current) return;
      if (result.error) setError(getErrorMessage(result.error));
      else {
        const ledger = result.data as LedgerData;
        setData(ledger.reports[month] ?? { claims: [], events: [] });
        setPayoutData(ledger);
      }
    });
    return () => { current = false; };
  }, [month, reload, user?.id]);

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
        downloadPersonnelPaymentsWord(report, periodLabel, person, people.get(person), reportPayouts, amountDue);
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
  const personName = (key: string, entries: PayoutRow[]) => entries[0]?.name || people.get(key) || key;
  const warehouseDates = [...new Set(rows.filter(row => row.warehouse && !row.eventId).map(row => row.workDate || row.date))].sort();
  const groups = (report?.events ?? []).map(({ event, metrics, balance }) => {
    const work = new Map<string, string>();
    const eventRows = rows.filter(row => row.eventId === event.id && !row.expense);
    for (const metric of metrics) {
      if (metric.name === installationWorkName) {
        const parts = new Map(eventRows.filter(row => isInstallationGroupWork(row.work)).map(row => [reportWorkKey(row.work), row.work]));
        if (parts.size) {
          for (const part of installationSubworks) {
            const key = reportWorkKey(part.name);
            if (parts.delete(key)) work.set(key, part.name);
          }
          for (const [key, name] of parts) work.set(key, name);
          continue;
        }
      }
      work.set(reportWorkKey(metric.name), metric.name);
    }
    for (const row of eventRows) {
      const key = reportWorkKey(row.work);
      if (!work.has(key)) work.set(key, row.work);
    }
    const columns = [...work].flatMap<ReportColumn>(([key, name]) => {
      const matches = eventRows.filter(row => reportWorkKey(row.work) === key);
      const dates = [...new Set(matches.map(row => row.workDate ?? ''))].sort();
      return dates.length > 1 ? dates.map(date => ({ key, name, date })) : [{ key, name, date: undefined }];
    });
    const hasVehicleExpense = rows.some(row => row.eventId === event.id && isVehicleExpense(row) && row.amount !== 0);
    return { event, columns, balance, hasVehicleExpense };
  });
  const hasStandalone = rows.some(row => !row.eventId && !row.warehouse && !isOtherExpense(row));
  const orderedPeople = [...byPerson].sort((a, b) => personName(...a).localeCompare(personName(...b), 'ru'));
  const detailColumns = warehouseDates.length + Number(hasStandalone) +
    groups.reduce((count, group) => count + group.columns.length + (group.hasVehicleExpense ? 4 : 3), 0);
  const totalColumns = ['Иные расходы', 'Итого расходы', 'Итого работы', 'Склад', 'Всего',
    'Оплачено нал.', 'Оплачено на карту', 'Остаток нал.', 'Остаток на карту', 'Остаток к выплате'];
  const totalColors = ['bg-[#fff2cc]', 'bg-[#f4cccc]', 'bg-white', 'bg-[#fff2cc]', 'bg-[#ffe599]',
    'bg-[#d9ead3]', 'bg-[#cfe2f3]', 'bg-[#d9ead3]', 'bg-[#cfe2f3]', 'bg-[#ffe599]'];
  const sum = (entries: PayoutRow[]) => sumClaimAmounts(entries.map(row => row.amount));
  const summary = (entries: PayoutRow[], personKey?: string) => {
    const due = totalDue(accounts, personKey || person);
    const { accrued, paid } = reportPaymentBalance(entries, reportPayouts.filter(row => !personKey || row.personnel_id === personKey));
    return [
      sum(entries.filter(isOtherExpense)),
      sum(entries.filter(row => row.expense)),
      sum(entries.filter(row => !row.expense && !row.warehouse)),
      sum(entries.filter(row => row.warehouse)),
      accrued.total,
      paid.cash, paid.card, due.cash, due.card, due.total,
    ];
  };
  const shortDate = (date: string) => date.slice(5, 10).split('-').reverse().join('.');
  const moneyCell = (value: number) => value ? money.format(value) : '—';

  const openExpenses = (entries: PayoutRow[]) => {
    setExpenseIds(entries.map(row => row.id));
    setExpenseEdit(undefined);
    setExpenseError('');
  };
  const renderExpenseTotal = (entries: PayoutRow[]) => entries.length
    ? <button type="button" className="min-h-8 rounded px-1 text-[#705000] underline underline-offset-2 hover:bg-[#fff2cc]"
      aria-label={`Показать иные расходы, ${money.format(sum(entries))} BYN`} onClick={() => openExpenses(entries)}>{money.format(sum(entries))}</button>
    : moneyCell(0);
  const saveExpense = async () => {
    const source = expenseEdit?.row.expenseClaim;
    if (!expenseEdit || !source || source.revision === undefined || !canEdit || expenseBusy || expenseEdit.row.paid) return;
    const raw = expenseEdit.amount.trim().replace(',', '.');
    const amount = /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
    const description = expenseEdit.description.trim();
    if (!(amount > 0 && amount <= 10000000) || !description || description.length > 2000) {
      setExpenseError('Укажите назначение и положительную сумму с точностью до копеек.');
      return;
    }
    setExpenseBusy(true);
    setExpenseError('');
    try {
      const { data: revision, error } = await supabase.rpc('personnel_report_update_expense', {
        p_claim: source.id, p_revision: source.revision, p_line: source.index, p_amount: amount, p_description: description,
      });
      if (error) throw error;
      setData(current => current && { ...current, claims: current.claims.map(claim => claim.id !== source.id ? claim : {
        ...claim, revision, lines: claim.lines.map((line, index) => index === source.index ? { ...line, amount, description } : line),
      }) });
      setExpenseEdit(undefined);
    } catch (caught) {
      setExpenseError(getErrorMessage(caught));
    } finally {
      setExpenseBusy(false);
    }
  };
  const expenseEntries = expenseIds ? rows.filter(row => expenseIds.includes(row.id)) : [];

  const save = async () => {
    if (!data || !editing?.row.assignment || savingRef.current || !canEdit) return;
    const raw = editing.value.trim().replace(',', '.');
    const value = /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
    const rate = rateForReportAmount(editing.row.assignment, value);
    if (rate === null) {
      setSaveError('Укажите сумму в BYN с точностью до копеек и проверьте количество часов или дней.');
      return;
    }
    const event = data.events.find(row => row.id === editing.row.eventId);
    if (!event) return;
    const assignmentId = editing.row.assignment.id;
    const original = event.details;
    const people = Array.isArray(original.people) ? original.people as { id: string; rate?: string }[] : [];
    if (people.filter(row => row.id === assignmentId).length !== 1) {
      setSaveError('Назначение изменилось. Обновите отчёт.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const { data: updated, error } = await supabase.rpc('accounting_event_save', {
        p_event: event.id, p_previous: original,
        p_details: {
          ...original,
          people: people.map(row => row.id === assignmentId ? { ...row, rate } : row),
          transport: original.transport ?? [],
          people_works: original.people_works ?? [],
        },
      });
      if (error) throw error;
      setData(current => current && ({
        ...current, events: current.events.map(row => row.id === event.id ? { ...row, details: updated as ReportEvent['details'] } : row),
      }));
      setEditing(undefined);
    } catch (error) {
      setSaveError(getErrorMessage(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const renderWork = (entry: PayoutRow) => {
    const isEditing = !exportOpen && editing?.row.eventId === entry.eventId && editing?.row.id === entry.id;
    const quantity = entry.days ?? entry.hours;
    const editable = canEdit && entry.assignment && (quantity ?? 0) > 0;
    return <div key={entry.id} className="flex flex-col items-end py-0.5">
      {isEditing ? <div className="inline-flex items-center gap-0.5">
        <input autoFocus inputMode="decimal" aria-label={`Сумма за ${entry.work}, ${entry.name}`} value={editing.value} disabled={saving}
          onChange={event => setEditing({ row: entry, value: event.target.value })}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); void save(); }
            if (event.key === 'Escape' && !saving) { setEditing(undefined); setSaveError(''); }
          }} className="min-h-10 w-20 rounded border border-[#967018] bg-white px-1.5 text-right text-base tabular-nums text-[#202124]" />
        <button type="button" disabled={saving} aria-label="Сохранить сумму" onClick={() => void save()} className="inline-grid h-9 w-8 place-items-center rounded text-[#176338] hover:bg-[#e4efdf]"><Check className="h-4 w-4" /></button>
        <button type="button" disabled={saving} aria-label="Отменить редактирование" onClick={() => { setEditing(undefined); setSaveError(''); }} className="inline-grid h-9 w-8 place-items-center rounded hover:bg-[#efefef]"><X className="h-4 w-4" /></button>
      </div> : editable ? <button type="button" disabled={saving} aria-label={`Изменить сумму за ${entry.work}, ${entry.name}`}
        onClick={() => { setEditing({ row: entry, value: String(entry.amount) }); setSaveError(''); }}
        className="inline-flex min-h-8 items-center gap-1 rounded px-1 font-medium text-[#705000] hover:bg-[#fff2cc]">
        {money.format(entry.amount)}<Pencil aria-hidden="true" className="h-3 w-3" />
      </button> : <span className="font-medium">{money.format(entry.amount)}</span>}
      {entry.expense && entry.vehicle && <span className="text-[11px] text-[#4e5054]">{entry.vehicle}</span>}
      {quantity !== undefined && <span className="text-[11px] text-[#4e5054]">{number.format(quantity)} {entry.days === undefined ? 'ч' : 'дн.'} × {entry.rate ? number.format(Number(entry.rate.replace(',', '.'))) : '—'}</span>}
    </div>;
  };
  const sheetCell = 'border border-[#c9cbd0] px-1.5 py-1 sm:px-2.5 sm:py-1.5';
  const sheetNumber = sheetCell + ' whitespace-nowrap text-right tabular-nums';
  const frozen = `${sheetCell} z-10 min-w-[6rem] max-w-[8rem] text-left sm:min-w-[8rem] sm:max-w-[11rem] ${fullScreen
    ? 'relative [transform:translateX(var(--report-frozen-offset,0px))]' : 'sticky left-0'}`;
  const gridScale = tableScale / 100;

  const paymentGrid = orderedPeople.length ? <div ref={tableViewport} onScroll={fullScreen ? event => syncFrozenColumn(event.currentTarget) : undefined} className={fullScreen ? 'min-h-0 flex-1 overflow-auto overscroll-contain [touch-action:pan-x_pan-y]' : 'overflow-x-auto'} role="region" aria-label="Таблица выплат по сотрудникам и мероприятиям" tabIndex={0}>
    <div className={fullScreen ? 'relative overflow-hidden' : 'min-w-full'}
      style={fullScreen ? { width: Math.ceil(tableSize.width * gridScale), height: Math.ceil(tableSize.height * gridScale) } : undefined}>
      <table ref={paymentsTable} className={`w-max border-separate border-spacing-0 bg-white text-[11px] leading-tight text-[#202124] sm:text-xs ${fullScreen
        ? 'absolute left-0 top-0 origin-top-left [text-size-adjust:100%] [-webkit-text-size-adjust:100%]' : 'min-w-full'}`}
        style={fullScreen ? { transform: `scale(${gridScale})` } : undefined}>
        <thead>
          <tr>
            <th rowSpan={2} scope="col" className={frozen + ' bg-[#efefef]'}>Сотрудник</th>
            {warehouseDates.length > 0 && <th colSpan={warehouseDates.length} scope="colgroup" className={sheetCell + ' bg-[#fff2cc] text-center'}>Склад</th>}
            {groups.map(({ event, columns, balance, hasVehicleExpense }) => {
              return <th key={event.id} colSpan={columns.length + (hasVehicleExpense ? 4 : 3)} scope="colgroup"
                className={sheetCell + (reportPaymentChannel(event) === 'card' ? ' bg-[#cfe2f3]' : ' bg-[#d9ead3]') + ' text-left font-semibold'}>
                {shortDate(event.event_date)}
                {event.venue && <span className="block font-normal">{event.venue}</span>}
                <span className={`block font-medium ${balance !== null && balance < 0 ? 'text-red-700' : ''}`}>{profitLabel(balance)}</span>
              </th>;
            })}
            {hasStandalone && <th rowSpan={2} scope="col" className={sheetCell + ' bg-[#f4cccc]'}>Без мероприятия</th>}
            <th colSpan={totalColumns.length} scope="colgroup" className={sheetCell + ' bg-[#efefef] text-center'}>{week === null ? 'Итого за месяц' : 'Итого за неделю'}</th>
          </tr>
          <tr>
            {warehouseDates.map(date => <th key={date} scope="col" className={sheetCell + ' bg-[#fff2cc]'}>{shortDate(date)}</th>)}
            {groups.map(({ event, columns, hasVehicleExpense }) => <ReportColumns key={event.id} columns={columns} hasVehicleExpense={hasVehicleExpense} cellClass={sheetCell} />)}
            {totalColumns.map((label, index) => <th key={label} scope="col" className={`${sheetCell} ${totalColors[index]} max-w-28`}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {orderedPeople.map(([key, entries]) => <tr key={key} className="even:bg-[#f8f9fa] hover:bg-[#fffaf0]">
            <th scope="row" className={frozen + ' bg-[#f4f4f5] font-semibold'}>{personName(key, entries)}</th>
            {warehouseDates.map(date => <td key={date} className={sheetNumber}>{entries.filter(row => !row.eventId && row.warehouse && (row.workDate || row.date) === date).map(renderWork)}</td>)}
            {groups.map(({ event, columns, hasVehicleExpense }) => {
              const eventEntries = entries.filter(row => row.eventId === event.id);
              return <ReportGroupCells key={event.id}
                work={columns.map(({ key, date }) => eventEntries.filter(row => !row.expense && reportWorkKey(row.work) === key && (date === undefined || (row.workDate ?? '') === date)))}
                vehicles={hasVehicleExpense ? eventEntries.filter(isVehicleExpense) : undefined}
                otherExpenses={renderExpenseTotal(eventEntries.filter(isOtherExpense))}
                expenses={sum(eventEntries.filter(row => row.expense))} total={sum(eventEntries.filter(row => !row.expense))}
                cellClass={sheetNumber} renderWork={renderWork} format={moneyCell} />;
            })}
            {hasStandalone && <td className={sheetNumber}>{entries.filter(row => !row.eventId && !row.warehouse && !isOtherExpense(row)).map(renderWork)}</td>}
            {summary(entries, key).map((value, index) => <td key={totalColumns[index]} className={`${sheetNumber} ${totalColors[index]} font-medium`}>{index === 0 ? renderExpenseTotal(entries.filter(isOtherExpense)) : moneyCell(value)}</td>)}
          </tr>)}
        </tbody>
        <tfoot className="bg-[#efefef] font-semibold"><tr>
          <th scope="row" className={frozen + ' bg-[#efefef]'}>Итого</th>
          {warehouseDates.map(date => <td key={date} className={sheetNumber}>{moneyCell(sum(rows.filter(row => !row.eventId && row.warehouse && (row.workDate || row.date) === date)))}</td>)}
          {groups.map(({ event, columns, hasVehicleExpense }) => {
            const entries = rows.filter(row => row.eventId === event.id);
            return <ReportGroupTotals key={event.id} values={[
              ...columns.map(({ key, date }) => sum(entries.filter(row => !row.expense && reportWorkKey(row.work) === key && (date === undefined || (row.workDate ?? '') === date)))),
              ...(hasVehicleExpense ? [sum(entries.filter(isVehicleExpense))] : []),
              renderExpenseTotal(entries.filter(isOtherExpense)),
              sum(entries.filter(row => row.expense)), sum(entries.filter(row => !row.expense)),
            ]} cellClass={sheetNumber} format={moneyCell} />;
          })}
          {hasStandalone && <td className={sheetNumber}>{moneyCell(sum(rows.filter(row => !row.eventId && !row.warehouse && !isOtherExpense(row))))}</td>}
          {summary(rows).map((value, index) => <td key={totalColumns[index]} className={`${sheetNumber} ${totalColors[index]}`}>{index === 0 ? renderExpenseTotal(rows.filter(isOtherExpense)) : moneyCell(value)}</td>)}
        </tr>
        <tr>
          <th scope="row" className={frozen + ' bg-[#efefef]'}>Начислено</th>
          {detailColumns > 0 && <td colSpan={detailColumns} />}
          <td colSpan={5} className={sheetNumber + ' bg-[#d9ead3]'}>Итого наличными {money.format(periodAccrued.cash)}</td>
          <td colSpan={5} className={sheetNumber + ' bg-[#cfe2f3]'}>Итого безналичными {money.format(periodAccrued.card)}</td>
        </tr></tfoot>
      </table>
    </div>
  </div> : <p className="px-3 py-4 text-sm text-gray-400">За выбранный период записей нет.</p>;

  return <div className="space-y-4">
    <Calendar monthFilter selectedPeriod={{ year: Number(month.slice(0, 4)), month: Number(month.slice(5)) - 1 }}
      onPeriodChange={period => {
        if (saving || expenseBusy || exporting) return;
        setMonth(`${String(period.year).padStart(4, '0')}-${String(period.month + 1).padStart(2, '0')}`);
        setWeek(null);
      }}
      toolbarActions={<label className="grid gap-1 text-xs text-gray-400">Неделя
        <select className={control} disabled={saving || expenseBusy || exporting} value={week ?? ''} onChange={event => {
          setWeek(event.target.value === '' ? null : Number(event.target.value));
          setEditing(undefined);
          setSaveError('');
        }}>
          <option value="">Весь месяц</option>
          {weeks.map(({ start, end }, index) => <option key={start} value={index}>{start}–{end}</option>)}
        </select>
      </label>} />
    <nav aria-label="Разделы отчёта по выплатам" className="flex flex-wrap gap-2">
      {([['report', 'Начисления'], ['payouts', 'Выплаты'], ['moves', 'Переносы и корректировки'], ['balance', 'Остатки'], ['history', 'История операций']] as const).map(([key, label]) =>
        <button key={key} type="button" aria-pressed={tab === key} className={`${control} ${tab === key ? '!border-accent-500 text-accent-300' : ''}`}
          onClick={() => setTab(key)}>{label}</button>)}
    </nav>
    {closed && <p className="text-sm text-amber-300">Период закрыт. Корректировки доступны в открытом месяце.</p>}
    {tab === 'report' && <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-xs font-medium text-gray-400">Сотрудник
        <select value={person} disabled={saving} onChange={event => { setPerson(event.target.value); setEditing(undefined); }} className={control}>
          <option value="">Все сотрудники</option>
          {[...people].sort((a, b) => a[1].localeCompare(b[1], 'ru')).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <button type="button" className={control} disabled={saving} onClick={() => setReload(value => value + 1)}>Обновить</button>
      <button type="button" disabled={!report || saving} aria-haspopup="dialog"
        className={`${control} inline-flex items-center gap-2 disabled:opacity-50`}
        onClick={() => { setExportError(''); setExportOpen(true); }}>
        <Download aria-hidden="true" className="h-4 w-4" />Скачать отчёт
      </button>
    </div>}
    {expenseIds && <PeoplePicker title="Иные расходы" closeLabel="Закрыть список расходов"
      onClose={() => { if (!expenseBusy) setExpenseIds(undefined); }}>
      <div className="space-y-3">
        <ul className="divide-y divide-gray-800">
          {expenseEntries.map(row => <li key={row.id} className="space-y-2 py-3">
            <div className="flex flex-wrap items-start justify-between gap-x-3 text-sm">
              <div className="min-w-0 break-words">
                <p className="font-medium">{row.expenseClaim?.description || row.work}</p>
                <p className="text-xs text-gray-400">{row.name} · {shortDate(row.date)}{row.paid ? ' · Выплачено' : ''}</p>
              </div>
              <strong className="tabular-nums">{money.format(row.amount)} BYN</strong>
            </div>
            {expenseEdit?.row.id === row.id ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void saveExpense(); }}>
              <label className="grid gap-1 text-sm">Назначение
                <input value={expenseEdit.description} maxLength={2000} disabled={expenseBusy} className={control}
                  onChange={event => setExpenseEdit({ ...expenseEdit, description: event.target.value })} />
              </label>
              <label className="grid gap-1 text-sm">Сумма, BYN
                <input inputMode="decimal" value={expenseEdit.amount} disabled={expenseBusy} className={control}
                  onChange={event => setExpenseEdit({ ...expenseEdit, amount: event.target.value })} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={expenseBusy} className={control}>Сохранить</button>
                <button type="button" disabled={expenseBusy} className={control} onClick={() => { setExpenseEdit(undefined); setExpenseError(''); }}>Отмена</button>
              </div>
              {expenseError && <p role="alert" className="text-sm text-red-300">{expenseError}</p>}
            </form> : canEdit && !row.paid && row.expenseClaim?.revision !== undefined && <button type="button" disabled={expenseBusy}
              className="min-h-11 text-sm text-accent-300 hover:underline"
              onClick={() => { setExpenseError(''); setExpenseEdit({ row, amount: String(row.amount), description: row.expenseClaim?.description || '' }); }}>
              Изменить расход
            </button>}
          </li>)}
        </ul>
        <p className="border-t border-gray-800 pt-3 text-right text-sm font-semibold">Итого {money.format(sum(expenseEntries))} BYN</p>
      </div>
    </PeoplePicker>}
    {exportOpen && <PeoplePicker title="Скачать отчёт" closeLabel="Закрыть выбор формата"
      onClose={() => { if (!exporting) setExportOpen(false); }}>
      <div className="grid gap-2">
        <button type="button" disabled={exporting} onClick={() => void download('pdf')} className={control}>PDF</button>
        <button type="button" disabled={exporting} onClick={() => void download('docx')} className={control}>Word (.docx)</button>
        {exporting && <p role="status" className="text-sm text-gray-400">Готовим отчёт…</p>}
        {exportError && <p role="alert" className="text-sm text-red-300">{exportError}</p>}
      </div>
    </PeoplePicker>}
    {error ? <p role="alert" className="rounded-lg border border-red-800 bg-gray-900 px-3 py-2 text-sm text-red-300">{error}</p> :
      !report || !payoutData ? <p role="status" className="text-sm text-gray-400">Загрузка отчёта…</p> :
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
        <section aria-labelledby="payouts-summary" className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
          <h2 id="payouts-summary" className="border-b border-gray-800 px-3 py-2.5 text-base font-semibold">К выплате, BYN</h2>
          <dl className="grid grid-cols-3 divide-x divide-gray-800">
            {([['Наличными', amountDue.cash], ['На карту', amountDue.card], ['Всего', amountDue.total]] as const).map(([label, value]) =>
              <div key={label} className="px-2.5 py-2 sm:px-3"><dt className="text-xs text-gray-400">{label}</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-gray-100">{money.format(value)}</dd></div>)}
          </dl>
        </section>
        {saveError && <p role="alert" className="text-sm text-red-300">{saveError}</p>}
        <section aria-labelledby="work-report-title" className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-3 py-2">
            <h2 id="work-report-title" className="text-sm font-semibold sm:text-base">Работы и выплаты, BYN</h2>
            {orderedPeople.length > 0 && <button ref={fullScreenTrigger} type="button" aria-haspopup="dialog"
              className={`${control} inline-flex items-center gap-2`} onClick={() => setFullScreen(true)}>
              <Maximize className="h-4 w-4" aria-hidden="true" />На весь экран
            </button>}
          </header>
          {fullScreen ? createPortal(
            <dialog ref={fullScreenDialog} aria-label="Таблица выплат на весь экран"
              onCancel={event => { event.preventDefault(); setFullScreen(false); }}
              className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden bg-gray-900 p-0 text-gray-100">
              <div className="flex h-full flex-col pb-[env(safe-area-inset-bottom)]">
                <header className="flex shrink-0 justify-end border-b border-gray-700 px-1 pt-[env(safe-area-inset-top)]">
                  <button type="button" aria-label="Закрыть полноэкранный отчёт"
                    className="grid h-11 w-11 place-items-center rounded-lg hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                    onClick={() => setFullScreen(false)}>
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </header>
                {saveError && <p role="alert" className="px-3 py-2 text-sm text-red-300">{saveError}</p>}
                {paymentGrid}
              </div>
            </dialog>, document.body) : paymentGrid}

        </section>
        <section aria-labelledby="event-report-title" className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900">
          <h2 id="event-report-title" className="border-b border-gray-800 px-3 py-2.5 font-semibold">Результат по мероприятиям, BYN</h2>
          {report.events.length ? <div className="overflow-x-auto"><table ref={eventsTable} className="w-full min-w-[42rem] text-xs sm:text-sm">
            <thead className="bg-gray-800 text-xs text-gray-300"><tr>
              {['Мероприятие', 'Работа', 'По смете', 'Затраты', 'Остаток'].map((label, index) =>
                <th key={label} scope="col" className={index >= 2 ? numericCell : cell}>{label}</th>)}
            </tr></thead>
            {report.events.map(({ event, balance, metrics }) => {
              const workBudget = sumClaimAmounts(metrics.map(metric => metric.budget));
              const workCost = sumClaimAmounts(metrics.map(metric => metric.cost));
              const workBalance = sumClaimAmounts([workBudget, -workCost]);
              return <tbody key={event.id} className="border-b border-gray-800 last:border-b-0">
                <tr className="bg-gray-800/50 font-semibold">
                  <th scope="row" className={cell}>
                    {event.event_date.split('-').reverse().join('.')}
                    {event.venue && <span className="block font-normal">{event.venue}</span>}
                    <span className={`block text-xs ${balance === null ? 'text-gray-400' : balance < 0 ? 'text-red-400' : 'text-green-400'}`}>{profitLabel(balance)}</span>
                  </th>
                  <td className={cell}>Итого по работам</td>
                  <td className={numericCell}>{money.format(workBudget)}</td>
                  <td className={numericCell}>{money.format(workCost)}</td>
                  <td className={numericCell}>{money.format(workBalance)}</td>
                </tr>
                {metrics.map(metric => <tr key={metric.name}>
                  <td className={cell}></td><td className={cell + ' capitalize'}>{metric.name}</td><td className={numericCell}>{money.format(metric.budget)}</td>
                  <td className={numericCell}>{money.format(metric.cost)}</td><td className={numericCell}>{money.format(metric.budget - metric.cost)}</td>
                </tr>)}
              </tbody>;
            })}
          </table></div> : <p className="px-3 py-4 text-sm text-gray-400">За выбранный период мероприятий нет.</p>}
        </section>
        <p className="text-xs leading-relaxed text-gray-400">Мероприятие относится к периоду по дате начала. Прибыль — сумма по наличным ценам выбранной в бухгалтерии сметы за вычетом затрат, вошедших в отчёт. Работы, дорога и вождение грузовой машины оплачиваются по способу расчёта мероприятия. Водитель и машина для доставки техперсонала оплачиваются безналично только при безналичном расчёте и наличии этой доставки в выбранной смете. Склад и прочие расходы оплачиваются наличными.</p>
      </>}
    {tab === 'payouts' && <details className="rounded-xl border border-gray-800 bg-gray-900" onToggle={event => setHistory(event.currentTarget.open)}>
      <summary className="cursor-pointer px-3 py-3 text-sm font-medium">История выплат</summary>
      {history && <PersonnelPaymentsHistory />}
    </details>}
  </div>;
}


function ReportColumns({ columns, hasVehicleExpense, cellClass }: { columns: ReportColumn[]; hasVehicleExpense: boolean; cellClass: string }) {
  return <Fragment>
    {columns.map(({ key, name, date }) => <th key={key + date} scope="col" className={cellClass + ' min-w-24 max-w-36 bg-[#f3f3f3] text-left capitalize'}>
      {name}{date && <span className="block font-normal">{date.slice(5).split('-').reverse().join('.')}</span>}
    </th>)}
    {hasVehicleExpense && <th scope="col" className={cellClass + ' bg-[#f3f3f3]'}>Машина</th>}
    <th scope="col" className={cellClass + ' bg-[#f3f3f3]'}>Иные расходы</th>
    <th scope="col" className={cellClass + ' bg-[#fff2cc]'}>Итого расходы</th>
    <th scope="col" className={cellClass + ' bg-[#ffe599]'}>Итого работы</th>
  </Fragment>;
}

function ReportGroupCells({ work, vehicles, otherExpenses, expenses, total, cellClass, renderWork, format }: {
  work: PayoutRow[][]; vehicles?: PayoutRow[]; otherExpenses: ReactNode; expenses: number; total: number; cellClass: string;
  renderWork: (row: PayoutRow) => ReactNode; format: (value: number) => string;
}) {
  return <Fragment>
    {work.map((entries, index) => <td key={index} className={cellClass}>{entries.map(renderWork)}</td>)}
    {vehicles && <td className={cellClass}>{vehicles.filter(row => row.amount !== 0).map(renderWork)}</td>}
    <td className={cellClass}>{otherExpenses}</td>
    <td className={cellClass + ' bg-[#fff2cc]'}>{format(expenses)}</td>
    <td className={cellClass + ' bg-[#ffe599] font-medium'}>{format(total)}</td>
  </Fragment>;
}

function ReportGroupTotals({ values, cellClass, format }: { values: (number | ReactNode)[]; cellClass: string; format: (value: number) => string }) {
  return <Fragment>{values.map((value, index) => <td key={index} className={cellClass}>{typeof value === 'number' ? format(value) : value}</td>)}</Fragment>;
}
