import { useEffect, useRef, useState } from 'react';
import { PeoplePicker } from './PeoplePicker';
import { EventDriverTrip } from './EventDriverTrip';
import { EventDeliveryVehicleForm } from './EventDeliveryVehicleForm';
import { addWorkPeople, deliveryCategory, peopleWorkRate, type PeopleDirectoryEntry, type PeopleWork } from '../lib/eventPeople';
import { minskInstant, minskToday, workDurationMinutes } from '../lib/employeeClaimMath';
import { claimWorks, saveClaim } from '../lib/employeeClaims';
import { installationSubworks, isCombinedInstallationWork, workNameKey } from '../lib/installationWork';
import { getErrorMessage } from '../lib/errors';
import { changeEntry, checkClaimOverlap, eventChange } from '../lib/reportEntries';
import type { PayoutRow, ReportClaim, ReportEvent } from '../lib/personnelPaymentsReport';
import type { ProjectTransport, ProjectTrip } from '../lib/eventProject';
import { supabase } from '../lib/supabase';

const labels = { work: 'Работа', expense: 'Расход', delivery: 'Доставка', warehouse: 'Склад' };
type Kind = keyof typeof labels;
export type EntrySelection = { event?: ReportEvent; person?: string; work?: string; kind: Kind; row?: PayoutRow; date?: string };
type Directory = { personnel: PeopleDirectoryEntry[]; catalog: PeopleWork[] };
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-gray-700 bg-gray-950 px-3 py-2.5 text-base text-gray-100';
const button = 'min-h-11 rounded-lg border border-gray-700 px-3 text-sm hover:bg-gray-800 disabled:opacity-50';
const primary = 'min-h-11 rounded-lg bg-accent-500 px-4 font-semibold text-gray-950 disabled:opacity-50';
const parse = (value: string) => Number(value.trim().replace(',', '.'));

export function ReportEntryEditor({ selection, events, claims, people, month, onClose, onSaved }: {
  selection: EntrySelection; claims: ReportClaim[]; events: ReportEvent[]; people: { id: string; name: string }[];
  month: string; onClose: () => void; onSaved: () => void;
}) {
  const { row } = selection;
  const reassign = !!row?.assignment && !row.assignment.trip && !row.claimSource;
  const [kind, setKind] = useState(selection.kind);
  const [eventId, setEventId] = useState(row ? row.eventId ?? '' : selection.event?.id ?? events[0]?.id ?? '');
  const event = events.find(e => e.id === eventId);
  const [personId, setPersonId] = useState(row?.personKey ?? selection.person ?? '');
  const [workName, setWorkName] = useState(row?.work ?? selection.work ?? '');
  const [directory, setDirectory] = useState<Directory>();
  const [description, setDescription] = useState(row?.expenseClaim?.description ?? '');
  const [amount, setAmount] = useState(row ? String(row.tripTotal ?? row.amount) : '');
  const [start, setStart] = useState((selection.date || event?.event_date || month + '-01') + 'T09:00');
  const [end, setEnd] = useState('');
  const [days, setDays] = useState('');
  const [daily, setDaily] = useState(false);
  const [tripWorks, setTripWorks] = useState<string[]>([]);
  const [driverForm, setDriverForm] = useState(false);
  const [garage, setGarage] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(crypto.randomUUID());
  const pending = useRef(false);
  useEffect(() => {
    if ((row && !reassign) || !eventId) return;
    let active = true;
    setDirectory(undefined);
    supabase.rpc('accounting_event_open', { p_event: eventId }).then(result => {
      if (!active) return;
      if (result.error) setError(getErrorMessage(result.error));
      else setDirectory(result.data);
    });
    return () => { active = false; };
  }, [eventId, row, reassign]);

  useEffect(() => {
    if (row || !eventId || kind !== 'delivery') return;
    let active = true;
    setTripWorks([]);
    claimWorks(eventId).then(({ works }) => {
      if (active) setTripWorks(works.filter(name => /доставк/i.test(name)));
    }).catch(caught => { if (active) setError(getErrorMessage(caught)); });
    return () => { active = false; };
  }, [eventId, kind, row]);

  const employee = directory?.personnel.find(p => p.id === personId);
  const options = new Map<string, PeopleWork>();
  const custom = (event?.details.people_works ?? []) as PeopleWork[];
  for (const work of [...installationSubworks, ...custom, ...(directory?.catalog ?? []),
    ...(event?.items ?? []).flatMap(item => item.item_type === 'work' && item.name ? [{ id: item.work_item_id || item.id, name: item.name }] : [])]) {
    const key = workNameKey(work.name);
    if (!isCombinedInstallationWork(work.name) && !options.has(key)) options.set(key, work);
  }
  if (reassign && row && !options.has(workNameKey(row.work))) options.set(workNameKey(row.work), { id: row.assignment?.work_id ?? row.id, name: row.work });
  const work = options.get(workNameKey(workName));
  const quantity = daily ? parse(days) : workDurationMinutes(start, end) / 60;
  const rate = employee && work ? peopleWorkRate(employee, work.name) : '';
  const suggested = quantity > 0 && rate && !daily ? (quantity * Number(rate)).toFixed(2) : '';
  const warehouse = !row && kind === 'warehouse';
  const addingWork = !row && kind === 'work';
  const addingTrip = !row && kind === 'delivery';
  const deliveryName = tripWorks.includes(workName) ? workName : tripWorks[0];
  const expense = row ? !!row.expenseClaim : kind === 'expense';
  const moving = !!row && (eventId !== (row.eventId ?? '') || personId !== row.personKey || workName !== row.work);
  const close = () => { if (!pending.current) onClose(); };

  async function save(remove = false, trip?: ProjectTransport, drive?: ProjectTrip & { rate: string }) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const input = amount.trim() || (addingWork ? suggested : '');
      const value = parse(input);
      if (!remove && !warehouse && !trip && !drive && (!/^\d+([.,]\d{1,2})?$/.test(input) || value > 10000000 || (expense && !value))) {
        throw Error('Укажите сумму в BYN с точностью до копеек.');
      }
      if (!remove && expense && !description.trim()) throw Error('Укажите назначение расхода.');
      if (row) {
        if (!remove && reassign && personId !== row.personKey && !employee) throw Error('Выберите сотрудника.');
        const { error } = await supabase.rpc('personnel_report_edit', changeEntry(events, row, eventId, value, description.trim(), remove, {
          claims, employee: reassign && personId !== row.personKey ? employee : undefined,
          work: reassign && workName !== row.work ? work : undefined,
        }));
        if (error) throw error;
      } else if (warehouse) {
        if (!start.startsWith(month) || quantity <= 0 || !description.trim()) throw Error('Укажите работу и время смены в выбранном месяце.');
        const { error } = await supabase.rpc('personnel_report_warehouse', {
          p_id: request.current, p_person: personId, p_start: minskInstant(start), p_end: minskInstant(end), p_description: description.trim(),
        });
        if (error) throw error;
      } else if (expense || drive) {
        if (!personId) throw Error('Выберите сотрудника.');
        const claim = await saveClaim(null, eventId, drive
          ? [{ kind: 'trip', work_name: deliveryName, ...drive }]
          : [{ kind: 'allowance', description: description.trim(), amount: value }],
          true, personId, drive ? 'Доставка из отчёта' : 'Расход из отчёта', request.current);
        if (claim.state !== 'approved') throw Error('Заявка сохранена, но не утверждена. Обновите отчёт.');
      } else {
        if (!event) throw Error('Выберите мероприятие.');
        const change = eventChange(event);
        if (trip) {
          checkClaimOverlap(claims, event.id, trip);
          change.details.transport.push(trip);
        }
        else {
          if (!employee || !work) throw Error('Выберите сотрудника и работу.');
          if (!(quantity > 0 && Number.isFinite(quantity))) throw Error('Проверьте длительность работы.');
          const current = change.details.people;
          change.details.people = addWorkPeople(current, [employee], work, () => request.current, {
            ...(daily ? { days: String(quantity) } : { starts_at: start, ends_at: end }), rate: String(value / quantity),
          }, event.event_date);
          if (current.length === change.details.people.length) throw Error('Такое назначение уже есть или сотрудник недоступен.');
          checkClaimOverlap(claims, event.id, change.details.people[current.length]);
        }
        const { error } = await supabase.rpc('personnel_report_edit', { p_events: [change], p_claim: null });
        if (error) throw error;
      }
      onSaved();
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <PeoplePicker title={row ? 'Изменить начисление' : 'Добавить начисление'} onClose={close} closeLabel="Закрыть редактор">
    <form className="space-y-3 text-sm" onSubmit={e => {
      e.preventDefault();
      if (deleting || busy) return;
      if (addingTrip) setGarage(true);
      else void save();
    }}>
      {!row && <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
        {(Object.keys(labels) as Kind[]).map(k => <button key={k} type="button" aria-pressed={kind === k}
          className={button + (kind === k ? ' border-accent-500 text-accent-300' : '')}
          onClick={() => { setKind(k); setDaily(false); if (k === 'work' && /доставк/i.test(workName)) setWorkName(''); setError(''); setAmount(''); if (!eventId && k !== 'expense') setEventId(events[0]?.id || ''); }}>{labels[k]}</button>)}
      </div>}
      {row ? <div className="rounded-lg bg-gray-800 p-3">
        <p className="font-semibold">{row.name} · {row.work}</p>
        <p className="text-gray-300">{[row.vehicle, row.kilometers && row.kilometers + ' км', row.hours && row.hours + ' ч', row.days && row.days + ' дн.'].filter(Boolean).join(' · ')}</p>
        {row.tripTotal !== undefined && row.tripTotal !== row.amount && <p>Водитель и автомобиль входят в одну поездку. Изменение, перенос и удаление относятся ко всей поездке.</p>}
      </div> : <label className="block">Сотрудник
        <select className={field} required={!addingTrip} value={personId} onChange={e => { setPersonId(e.target.value); setAmount(''); }}>
          <option value="">{addingTrip ? 'Выбрать в поездке' : 'Выберите сотрудника'}</option>
          {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>}
      {reassign && row && <details>
        <summary className="cursor-pointer py-2 text-accent-300">Сменить сотрудника или вид работы</summary>
        <label className="block">Сотрудник
          <select className={field} value={personId} onChange={e => setPersonId(e.target.value)}>
            <option value={row.personKey}>{row.name}</option>
            {directory?.personnel.filter(p => p.id !== row.personKey && p.show_in_budgets !== false)
              .map(p => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </label>
        <label className="mt-2 block">Вид работы
          <select className={field} value={workName} onChange={e => setWorkName(e.target.value)}>
            <option>{row.work}</option>
            {[...options.values()].filter(w => workNameKey(w.name) !== workNameKey(row.work) && !/доставк/i.test(w.name))
              .map(w => <option key={w.name}>{w.name}</option>)}
          </select>
        </label>
        <p className="mt-2 text-gray-400">При переносе сумма сохраняется. Её можно изменить ниже.</p>
      </details>}
      {!warehouse && !row?.warehouse && <label className="block">Мероприятие
        <select className={field} value={eventId} required={!expense || (!row && !minskToday().startsWith(month))} onChange={e => {
          setEventId(e.target.value); setError('');
          if (reassign && row) setWorkName(row.work);
          if (!row) {
            setStart((events.find(item => item.id === e.target.value)?.event_date ?? month + '-01') + 'T09:00');
            setEnd(''); setWorkName('');
          }
        }}>
          {(!row && expense && minskToday().startsWith(month) || row && !row.eventId) && <option value="">Без мероприятия</option>}
          {!eventId && !expense && <option value="">Выберите мероприятие</option>}
          {events.map(item => <option key={item.id} value={item.id}>{item.event_date.split('-').reverse().join('.')} · {[item.venue, item.name].filter(Boolean).join(' · ')}</option>)}
        </select>
      </label>}
      {!row && !warehouse && !event && !minskToday().startsWith(month) && <p className="text-amber-300">Для начисления за этот месяц выберите выполненное мероприятие.</p>}
      {moving && <p className="text-amber-300">Позиция будет перенесена. Даты работы сохранятся.</p>}
      {addingTrip && deliveryName && <>
        <label className="block">Вид доставки
          <select className={field} value={deliveryName} onChange={e => setWorkName(e.target.value)}>
            {tripWorks.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <button type="button" className={button + ' w-full'} disabled={!employee || busy}
          onClick={() => setDriverForm(true)}>Добавить поездку водителя по километражу</button>
      </>}
      {addingWork && <>
        <label className="block">Вид работы
          <select className={field} required value={work?.name ?? ''} onChange={e => { setWorkName(e.target.value); if (/доставк/i.test(e.target.value)) setKind('delivery'); setAmount(''); }}>
            <option value="">Выберите работу</option>
            {[...options.values()].map(w => <option key={w.name}>{w.name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={daily} onChange={e => { setDaily(e.target.checked); setAmount(''); }} />По дням</label>
      </>}
      {(addingWork || warehouse) && <>
        {daily ? <label className="block">Количество дней<input required inputMode="decimal" className={field} value={days} onChange={e => setDays(e.target.value)} /></label> :
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="min-w-0">Начало<input required type="datetime-local" className={field} value={start} onChange={e => setStart(e.target.value)} /></label>
            <label className="min-w-0">Окончание<input required type="datetime-local" className={field} value={end} onChange={e => setEnd(e.target.value)} /></label>
          </div>}
      </>}
      {(expense || warehouse) && <label className="block">{warehouse ? 'Работа на складе' : 'Назначение расхода'}<textarea required className={field} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></label>}
      {!addingTrip && !warehouse && <label className="block">{row?.tripTotal !== undefined ? 'Вся поездка' : 'Сумма'}, BYN
        <input className={field} inputMode="decimal" value={amount} placeholder={addingWork ? suggested : ''} onChange={e => setAmount(e.target.value)} />
        {addingWork && suggested && <span className="text-xs text-gray-400">По ставке {rate} BYN/ч · {suggested} BYN. Для другой суммы заполните поле.</span>}
      </label>}
      {!row && expense && <p className="text-gray-400">Заявка будет утверждена сразу.</p>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {deleting ? <div className="space-y-2 rounded-lg border border-red-800 p-3">
        <p>Удалить «{row?.work}» из начислений? Сумма {(row?.tripTotal ?? row?.amount)?.toFixed(2)} BYN будет исключена из отчёта.</p>
        <div className="flex justify-between"><button type="button" className={button} onClick={() => setDeleting(false)}>Отмена</button>
          <button type="button" className={button + ' text-red-300'} disabled={busy} onClick={() => void save(true)}>Да, удалить</button></div>
      </div> : <div className="flex flex-wrap justify-end gap-2">
        {row && <button type="button" className="mr-auto px-2 text-red-300" disabled={busy} onClick={() => setDeleting(true)}>Удалить</button>}
        <button type="button" className={button} onClick={close}>Отмена</button>
        <button type="submit" className={primary} disabled={busy || (reassign && moving && !directory) || (!row && !warehouse && !expense && (!directory || !event))}>
          {busy ? 'Сохранение…' : addingTrip ? 'Выбрать автомобиль' : moving ? 'Перенести' : row ? 'Сохранить' : expense || warehouse ? 'Добавить и утвердить' : 'Добавить'}
        </button>
      </div>}
    </form>
    {driverForm && <PeoplePicker title={deliveryName} onClose={() => setDriverForm(false)}>
      <EventDriverTrip showPrices saveLabel="Добавить и утвердить" onSave={(trip, rate) => {
        setDriverForm(false); void save(false, undefined, { ...trip, rate });
      }} />
    </PeoplePicker>}
    {garage && directory && <EventDeliveryVehicleForm workName={deliveryName || (deliveryCategory(workName) ? workName : 'Доставка оборудования')}
      defaultCategory={deliveryCategory(deliveryName || workName) ?? 'cargo'} allowPassenger people={directory.personnel}
      initialDriver={employee ? { id: employee.id, name: employee.full_name } : undefined}
      onClose={() => setGarage(false)} onSave={trip => { setGarage(false); void save(false, trip); }} />}
  </PeoplePicker>;
}
