import { LoadingSkeleton } from './LoadingSkeleton';
import { subcontractMatcher } from '../lib/subcontract';
import { personalAccrualTotals, personalVenueReport, type Assignment } from '../lib/personalAccruals';
import { accountingWorkLabel } from '../lib/installationWork';
import { useEffect, useState } from 'react';
import { ChevronDown, Pencil } from 'lucide-react';
import { accrualWorkComparator, type AccountingAccrualWorkLayout, driverMileagePayout, driverMileageRate, passengerMileageRate, personWorkAmount, personWorkHours, personWorkPeriod, personWorkQuantity, vehiclePayout } from '../lib/eventPeople';
import { getErrorMessage } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/authContext';
import { accountingMonth, AccountingExpenseGroups } from './AccountingExpenseGroups';
import { sumClaimAmounts, type ClaimEvent, type ClaimLine, type EmployeeClaim } from '../lib/employeeClaims';
import { dayNumber, eventOverlapsMonth } from '../lib/calendar';
import { PeoplePicker } from './PeoplePicker';

const input = 'block min-h-11 w-full rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-base text-gray-100';
const button = 'min-h-11 rounded-lg border border-gray-700 px-3 py-2 text-sm text-accent-300 hover:bg-gray-800 disabled:opacity-50';
const money = (amount: number) => amount.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
type Correction = {
  id: string; employee_name: string; event_name: string; work_name: string; review_note: string;
  state: 'submitted' | 'approved' | 'rejected'; created_at: string; archived_at: string | null;
  target_kind: Assignment['kind'] | 'claim'; original: { lines?: ClaimLine[] }; proposal: Record<string, string | number | ClaimLine[]>;
};
const amountFor = (row: Assignment) => row.kind === 'person' ? personWorkAmount(row.item)
  : row.kind === 'driver' ? driverMileagePayout(row.part.kilometers, row.part.payout) : vehiclePayout(row.item);

function workHoursLabel(hours: number) {
  const minutes = Math.round(hours * 60);
  const wholeHours = Math.floor(minutes / 60);
  return [wholeHours ? `${wholeHours} ч` : '', minutes % 60 ? `${minutes % 60} мин` : ''].filter(Boolean).join(' ') || '0 ч';
}

function unitCalculation(quantity: string, rate: number, unit: 'ч' | 'день' | 'км', amount: number) {
  return `${quantity} × ${money(rate)} BYN/${unit} = ${money(amount)} BYN`;
}

function mileageCalculation(kilometers: number, rate: number, amount: number) {
  return unitCalculation(`${kilometers.toLocaleString('ru-RU', { maximumFractionDigits: 4 })} км`, rate, 'км', amount);
}

function assignmentCalculation(row: Assignment) {
  const amount = amountFor(row);
  if ((row.kind === 'driver' && row.part.payout !== undefined) ||
    (row.kind === 'owner' && row.item.journey?.owner_payout !== undefined)) return 'По отчёту · ' + money(amount) + ' BYN';
  if (row.kind === 'driver') return mileageCalculation(row.part.kilometers, driverMileageRate, amount);
  if (row.kind === 'owner') {
    if (row.item.category === 'passenger' && row.item.journey) {
      return mileageCalculation(row.item.journey.kilometers ?? 0, passengerMileageRate(Boolean(row.item.journey.own_fuel)), amount);
    }
    return `${money(row.item.trip_price ?? 0)} BYN × ${row.item.employment_type === 'freelance' ? '100%' : '60%'} = ${money(amount)} BYN`;
  }
  const rate = Number(row.item.rate.replace(',', '.'));
  if (row.item.trip) return mileageCalculation(Number(row.item.trip.kilometers), rate, amount);
  if (row.item.days !== undefined) return unitCalculation(`${personWorkQuantity(row.item).toLocaleString('ru-RU')} дн.`, rate, 'день', amount);
  return unitCalculation(workHoursLabel(personWorkHours(row.item)), rate, 'ч', amount);
}

function claimCalculation(line: ClaimLine) {
  const amount = Number(line.amount ?? 0);
  if (line.kind === 'trip') return mileageCalculation(Number(line.kilometers ?? 0), Number(line.rate ?? 0), amount);
  const hours = typeof line.minutes === 'number' ? line.minutes / 60 : personWorkHours(line);
  const duration = workHoursLabel(hours);
  if (line.calculation === 'fixed') return `${duration} · фиксированная оплата ${money(amount)} BYN`;
  return unitCalculation(duration, Number(line.rate ?? 0), 'ч', amount);
}

export function PersonalAccountingWork({ children, ready, driverRate, refresh, month, search, claims, events, onOpenClaim }: {
  children: React.ReactNode;
  ready: boolean; driverRate?: number; refresh: number; month: string; search: string; claims: EmployeeClaim[]; events: ClaimEvent[]; onOpenClaim: (claim: EmployeeClaim) => void;
}) {
  const { user } = useAuth();
  const [accruals, setAccruals] = useState<{ assignments: Assignment[]; layouts: Record<string, AccountingAccrualWorkLayout> }>({ assignments: [], layouts: {} });
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Assignment>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    supabase.rpc('accounting_my_accruals').then(({ data, error }) => {
      if (!active) return;
      if (error) setError(getErrorMessage(error));
      else { setError(''); setAccruals(data ?? { assignments: [], layouts: {} }); }
      setLoading(false);
    });
    return () => { active = false; };
  }, [refresh]);
  const groups = new Map<string, { works: Assignment[]; confirmed: EmployeeClaim[] }>();
  const groupFor = (id: string) => {
    const existing = groups.get(id);
    if (existing) return existing;
    const group = { works: [], confirmed: [] };
    groups.set(id, group);
    return group;
  };
  const assignments = new Map<string, Extract<Assignment, { kind: 'person' }>['item'][]>();
  for (const row of accruals.assignments) {
    if (row.kind === 'person') {
      const people = assignments.get(row.event_id) ?? [];
      people.push(row.item);
      assignments.set(row.event_id, people);
      if (row.item.contract_amount !== undefined) continue;
    }
    groupFor(row.event_id).works.push(row);
  }
  for (const claim of claims) {
    if (user && claim.user_id === user.id && claim.event_id && ['approved', 'paid'].includes(claim.state)) {
      const excluded = subcontractMatcher(assignments.get(claim.event_id) ?? []);
      const lines = claim.lines.filter(line => line.kind !== 'time' || !excluded(line.work_name));
      if (lines.length) groupFor(claim.event_id).confirmed.push({ ...claim, lines });
    }
  }
  const eventsById = new Map(events.map(event => [event.id, event]));
  const query = search.trim().toLocaleLowerCase('ru-RU');
  const venues = [...groups].flatMap(([id, { works, confirmed }]) => {
    const event = eventsById.get(id);
    const name = event?.name ?? works[0]?.event_name ?? confirmed[0]?.event_name ?? '';
    const eventDate = event?.event_date ?? works[0]?.event_date ?? '';
    const venue = event?.venue?.trim();
    return eventOverlapsMonth(eventDate, event?.event_end_date, month)
      ? [{ id, works, confirmed, name, eventDate, venue }]
      : [];
  }).sort((a, b) => b.eventDate.localeCompare(a.eventDate) || a.name.localeCompare(b.name, 'ru'));
  const visible = venues.filter(({ venue, name }) =>
    `${venue ?? ''} ${name}`.toLocaleLowerCase('ru-RU').includes(query));
  const report = personalVenueReport(venues, driverRate, claims.filter(claim => user && claim.user_id === user.id && !claim.event_id), month);
  const amounts = new Map(report.events.map(entry => [entry.event.id, entry.cost]));
  const parts = personalAccrualTotals(report.rows);
  return <section className="space-y-2">
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-gray-300">{notice}</p>}
    {loading && !visible.length && <LoadingSkeleton shape="list" label="Загрузка начислений…" />}
    {!loading && !error && !visible.length && (query || !report.rows.length) && <p className="text-sm text-gray-400">За выбранный месяц начислений по этому запросу нет.</p>}
    {visible.map(({ id, works, confirmed, name, eventDate, venue }) => {
      const amount = amounts.get(id) ?? 0;
      const compare = accrualWorkComparator(accruals.layouts[id]);
      const ownDriverTrips = new Set(works.filter(row => row.kind === 'driver').map(row => row.target_id));
      const rows = [
        ...works.map(row => ({ row, work_id: row.kind === 'person' ? row.item.work_id : undefined,
          work_name: row.kind === 'owner' && !ownDriverTrips.has(row.target_id) ? 'Доставка оборудования' : (row.work_name || (row.kind === 'person' ? '' : 'Доставка оборудования')) })),
        ...confirmed.flatMap(claim => claim.lines.flatMap((line, index) => ['time', 'warehouse', 'trip'].includes(line.kind)
          ? [{ claim, line, index, work_id: undefined, work_name: line.work_name ?? '' }] : [])),
      ].sort(compare);
      return <details key={id} className="group rounded-xl border border-gray-800 bg-gray-900">
        <summary className="grid min-h-12 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
          <time dateTime={eventDate} className="text-xs tabular-nums text-gray-300">{dayNumber(eventDate) === null ? '—' : eventDate.split('-').reverse().join('.')}</time>
          <span className="min-w-0 break-words font-semibold">{venue || name}
            {venue && venue !== name && <span className="block text-xs font-normal text-gray-400">{name}</span>}
          </span>
          <span className="flex items-center justify-end gap-1 whitespace-nowrap text-xs font-semibold tabular-nums sm:text-sm">{money(amount)} BYN
            <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 -rotate-90 text-gray-400 group-open:rotate-0" />
          </span>
        </summary>
        <div className="space-y-2 border-t border-gray-800 px-3 pb-3">
          <ul className="divide-y divide-gray-800">
            {rows.map(entry => {
              if ('row' in entry) {
                const { row } = entry;
                return <li key={`${row.kind}:${row.target_id}`} className="flex items-center gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1 break-words">{accountingWorkLabel(row.work_name || 'Работа')}{row.kind !== 'person' && ` · ${row.kind === 'owner' ? 'Автомобиль' : 'Водитель'} · ${row.item.vehicle}`}
                    <p className="text-sm tabular-nums text-gray-300">{assignmentCalculation(row)}</p></div>
                  <button type="button" aria-label={`Предложить правку: ${accountingWorkLabel(row.work_name || 'Работа')}`} title="Предложить правку"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-accent-300 hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                    onClick={() => setEditing(row)}>
                    <Pencil aria-hidden="true" className="h-[18px] w-[18px]" />
                  </button>
                </li>;
              }
              const { claim, line, index } = entry;
              return <li key={`${claim.id}:${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0 break-words">{accountingWorkLabel(line.work_name || 'Работа')}{line.vehicle_name && ` · ${line.vehicle_name}`}
                  <p className="text-sm tabular-nums text-gray-300">{claimCalculation(line)}</p></div>
                <button type="button" className={button} onClick={() => onOpenClaim(claim)}>Открыть заявку</button>
              </li>;
            })}
          </ul>
          <AccountingExpenseGroups claims={confirmed} onOpen={onOpenClaim} />
        </div>
      </details>;
    })}
    {children}
    {ready && !loading && !error && report.rows.length > 0 && <section className="rounded-xl border border-gray-700 bg-gray-900 p-3 text-sm">
      <h3 className="font-semibold">Итого за месяц</h3>
      <ul className="mt-2 space-y-1 tabular-nums text-gray-300">
        {parts.map(({ label, amount, entries }) => {
          const total = <span className="flex flex-1 justify-between gap-2">
            <span>{label}</span><span className="whitespace-nowrap">{money(amount)} BYN</span>
          </span>;
          return <li key={label}>{entries.length ? <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-1 py-2">
              <span aria-hidden="true" className="group-open:rotate-90">›</span>{total}
            </summary>
            <ul className="space-y-1 pl-3 text-xs text-gray-400">
              {entries.map(row => <li key={row.id} className="flex justify-between gap-2">
                <span>{(row.workDate || row.date)?.slice(5, 10).split('-').reverse().join('.')} {row.work}
                  {row.hours ? ' · ' + workHoursLabel(row.hours) : row.days ? ' · ' + row.days + ' дн.' : row.kilometers ? ' · ' + row.kilometers + ' км' : ''}
                </span>
                <span className="whitespace-nowrap">{money(row.amount)} BYN</span>
              </li>)}
            </ul>
          </details> : <div className="py-2 pl-3">{total}</div>}</li>;
        })}
      </ul>
      <div className="mt-2 flex justify-between border-t border-gray-700 pt-2 font-semibold tabular-nums">
        <span>Всего</span><span>{money(sumClaimAmounts(report.rows.map(row => row.amount)))} BYN</span>
      </div>
    </section>}
    {editing && <ProposalForm assignment={editing} onClose={() => setEditing(undefined)} onSaved={() => {
      setEditing(undefined); setNotice('Правка отправлена. Её статус появится во вкладке «Модерация».');
    }} />}
  </section>;
}

function ProposalForm({ assignment: row, onClose, onSaved }: { assignment: Assignment; onClose: () => void; onSaved: () => void }) {
  const person = row.kind === 'person' ? row.item : undefined;
  const trip = row.kind === 'driver' || (row.kind === 'owner' && row.item.category === 'passenger') || Boolean(person?.trip);
  const daily = person?.days !== undefined;
  const timed = Boolean(person && !trip && !daily);
  const period = personWorkPeriod(person ?? {}, row.event_date);
  const initialKm = row.kind === 'driver' ? row.part.kilometers : row.kind === 'owner' ? row.item.journey?.kilometers : person?.trip?.kilometers;
  const [km, setKm] = useState(initialKm?.toString() ?? '');
  const [start, setStart] = useState(period.starts_at);
  const [end, setEnd] = useState(period.ends_at);
  const [quantity, setQuantity] = useState(person?.days ?? '');
  const [amount, setAmount] = useState(row.kind === 'owner' && !trip ? String(row.item.trip_price ?? 0) : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <PeoplePicker title="Предложить правку" onClose={busy ? () => {} : onClose}>
    <form className="space-y-3" onSubmit={async event => {
      event.preventDefault(); event.stopPropagation();
      if (busy) return;
      setBusy(true); setError('');
      try {
        const { error } = await supabase.rpc('accounting_submit_work_correction', {
          p_event: row.event_id, p_kind: row.kind, p_target: row.target_id,
          p_original: row.kind === 'driver' ? row.part : row.item,
          p_proposal: { ...(trip ? { kilometers: km } : timed ? { starts_at: start, ends_at: end } : person ? { days: quantity } : {}),
            ...(amount.trim() !== '' ? { amount } : {}) },
        });
        if (error) throw error;
        onSaved();
      } catch (caught) { setError(getErrorMessage(caught)); }
      finally { setBusy(false); }
    }}>
      <p className="text-sm text-gray-300">{row.event_name} · {accountingWorkLabel(row.work_name)}</p>
      {trip && <label className="block text-sm">Километраж, км<input type="number" min="0.01" step="any" required className={input} value={km} onChange={e => setKm(e.target.value)} /></label>}
      {timed && <><label className="block text-sm">С<input aria-label="С — начало работы" type="datetime-local" required className={input} value={start} onChange={e => setStart(e.target.value)} /></label>
        <label className="block text-sm">По<input aria-label="По — окончание работы" type="datetime-local" required className={input} value={end} onChange={e => setEnd(e.target.value)} /></label></>}
      {person && !trip && daily && <label className="block text-sm">Количество дней
        <input type="number" min="0.01" step="any" required className={input} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>}
      {(person || !trip) && <label className="block text-sm">{person ? 'Предлагаемая сумма, BYN (необязательно)' : 'Стоимость поездки, BYN'}
        <input type="number" min="0" step="0.01" required={!person} className={input} value={amount} onChange={e => setAmount(e.target.value)} /></label>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <button className={button} disabled={busy} type="submit">Отправить на проверку</button>
    </form>
  </PeoplePicker>;
}

const states = { submitted: 'На проверке', approved: 'Утверждена', rejected: 'Отклонена' };
const proposalLabels: Record<string, string> = { amount: 'Сумма', description: 'Назначение', starts_at: 'Начало', ends_at: 'Окончание', hours: 'Часы', days: 'Дни', kilometers: 'Километраж', rate: 'Ставка', trip_price: 'Стоимость поездки' };

export function AccountingWorkCorrections({ eventId, review, canReview = false, archived, month, search = '', onChanged }: {
  eventId?: string; review: boolean; canReview?: boolean; archived: boolean; month?: string; search?: string; onChanged: () => void;
}) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Correction[]>([]);
  const [selected, setSelected] = useState<Correction>();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const userId = user?.id;
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    if (!review && !userId) return;
    setLoading(true);
    const query = supabase.from('accounting_work_corrections').select('*');
    if (eventId) query.eq('event_id', eventId);
    (review ? query : query.eq('user_id', userId)).order('created_at', { ascending: false }).then(({ data, error }) => {
      if (!active) return;
      setLoading(false);
      if (error) setError(getErrorMessage(error));
      else { setError(''); setRows(data ?? []); }
    });
    return () => { active = false; };
  }, [version, archived, review, userId, eventId]);
  const query = search.trim().toLocaleLowerCase('ru-RU');
  const visible = rows.filter(row => (!month || accountingMonth(row.created_at) === month) &&
    `${row.event_name} ${accountingWorkLabel(row.work_name)}`.toLocaleLowerCase('ru-RU').includes(query) &&
    (archived ? row.state !== 'submitted' : row.state === 'submitted' || (!review && !row.archived_at)));
  const act = async (row: Correction, action: 'approve' | 'reject' | 'archive') => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { error } = await supabase.rpc('accounting_review_work_correction', { p_id: row.id, p_action: action, p_note: action === 'archive' ? '' : note });
      if (error) throw error;
      setSelected(undefined); setVersion(value => value + 1); onChanged();
    } catch (caught) { setError(getErrorMessage(caught)); }
    finally { setBusy(false); }
  };
  return <section className="space-y-2">
    <h2 className="font-semibold">Правки к начислениям</h2>
    {error && !selected && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {loading && !visible.length && <LoadingSkeleton label="Загрузка правок…" />}
    {!loading && !visible.length && !error && <p className="text-sm text-gray-400">Правок в этом списке пока нет.</p>}
    {visible.map(row => <button key={row.id} type="button" className={`${button} block w-full text-left`}
      onClick={() => { setSelected(row); setNote(''); setError(''); }}>
      {review && `${row.employee_name} · `}{row.event_name} · {accountingWorkLabel(row.work_name)}
      <span className="block text-xs text-gray-400">{states[row.state]}{row.review_note && ` · ${row.review_note}`}</span>
    </button>)}
    {selected && <PeoplePicker title={`Правка · ${states[selected.state]}`} onClose={busy ? () => {} : () => setSelected(undefined)}>
      <div className="space-y-3 text-sm">
        <p>{selected.employee_name} · {selected.event_name} · {accountingWorkLabel(selected.work_name)}</p>
        {selected.target_kind === 'claim' && Array.isArray(selected.proposal.lines) ? <ol className="space-y-2">
          {selected.proposal.lines.map((line, index) => <li key={index} className="rounded-lg border border-gray-800 p-2">
            <p>{(line.work_name && accountingWorkLabel(line.work_name)) || line.description || `Позиция ${index + 1}`}</p>
            <dl>{(['description','starts_at','ends_at','kilometers','amount','rate'] as const).filter(key =>
              line[key] !== selected.original.lines?.[index]?.[key] && line[key] !== undefined).map(key => <div key={key} className="flex flex-wrap gap-2">
                <dt className="text-gray-400">{proposalLabels[key] ?? key}</dt>
                <dd>{String(selected.original.lines?.[index]?.[key] ?? '—').replace('T',' ')} → {String(line[key]).replace('T',' ')}</dd>
              </div>)}</dl>
          </li>)}
        </ol> : <dl>{Object.entries(selected.proposal).map(([key, value]) => <div key={key} className="flex flex-wrap gap-2 py-1">
          <dt className="text-gray-400">{proposalLabels[key] ?? key}</dt><dd>{String(value).replace('T', ' ')}</dd>
        </div>)}</dl>}
        {selected.review_note && <p className="whitespace-pre-wrap">{selected.review_note}</p>}
        {canReview && selected.state === 'submitted' && <><label className="block">Комментарий<textarea className={input} value={note} onChange={e => setNote(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={() => void act(selected, 'approve')}>Утвердить</button>
            <button type="button" className={button} disabled={busy || !note.trim()} onClick={() => void act(selected, 'reject')}>Отклонить</button></div></>}
        {!review && selected.state !== 'submitted' && !selected.archived_at && <button type="button" className={button} disabled={busy} onClick={() => void act(selected, 'archive')}>Убрать в архив</button>}
        {error && <p role="alert" className="text-red-300">{error}</p>}
      </div>
    </PeoplePicker>}
  </section>;
}
