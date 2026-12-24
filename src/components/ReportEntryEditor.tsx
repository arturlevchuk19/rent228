import { useEffect, useRef, useState } from 'react';
import { PeoplePicker } from './PeoplePicker';
import type { PeopleDirectoryEntry, PeopleWork } from '../lib/eventPeople';
import { installationSubworks, isCombinedInstallationWork, workNameKey } from '../lib/installationWork';
import { getErrorMessage } from '../lib/errors';
import { changeEntry } from '../lib/reportEntries';
import type { PayoutRow, ReportClaim, ReportEvent } from '../lib/personnelPaymentsReport';
import { supabase } from '../lib/supabase';

type Directory = { personnel: PeopleDirectoryEntry[]; catalog: PeopleWork[] };
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-gray-700 bg-gray-950 px-3 py-2.5 text-base text-gray-100';
const button = 'min-h-11 rounded-lg border border-gray-700 px-3 text-sm hover:bg-gray-800 disabled:opacity-50';
const primary = 'min-h-11 rounded-lg bg-accent-500 px-4 font-semibold text-gray-950 disabled:opacity-50';
const parse = (value: string) => Number(value.trim().replace(',', '.'));

export function ReportEntryEditor({ row, events: initialEvents, claims: initialClaims, onClose, onSaved }: {
  row: PayoutRow; claims: ReportClaim[]; events: ReportEvent[];
  onClose: () => void; onSaved: () => void;
}) {
  // Keep the concurrency check tied to the version the accountant opened.
  const [events] = useState(initialEvents);
  const [claims] = useState(initialClaims);
  const reassign = !!row.assignment && !row.assignment.trip && !row.claimSource;
  const [eventId, setEventId] = useState(row.eventId ?? '');
  const event = events.find(e => e.id === eventId);
  const [personId, setPersonId] = useState(row.personKey);
  const [workName, setWorkName] = useState(row.work);
  const [directory, setDirectory] = useState<Directory>();
  const [description, setDescription] = useState(row.expenseClaim?.description ?? '');
  const [amount, setAmount] = useState(String(row.tripTotal ?? row.amount));
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    if (!reassign || !eventId) return;
    let active = true;
    setDirectory(undefined);
    supabase.rpc('accounting_event_open', { p_event: eventId }).then(result => {
      if (!active) return;
      if (result.error) setError(getErrorMessage(result.error));
      else setDirectory(result.data);
    });
    return () => { active = false; };
  }, [eventId, row, reassign]);

  const employee = directory?.personnel.find(p => p.id === personId);
  const options = new Map<string, PeopleWork>();
  const custom = (event?.details.people_works ?? []) as PeopleWork[];
  for (const work of [...installationSubworks, ...custom, ...(directory?.catalog ?? []),
    ...(event?.items ?? []).flatMap(item => item.item_type === 'work' && item.name ? [{ id: item.work_item_id || item.id, name: item.name }] : [])]) {
    const key = workNameKey(work.name);
    if (!isCombinedInstallationWork(work.name) && !options.has(key)) options.set(key, work);
  }
  if (reassign && !options.has(workNameKey(row.work))) options.set(workNameKey(row.work), { id: row.assignment?.work_id ?? row.id, name: row.work });
  const work = options.get(workNameKey(workName));
  const expense = !!row.expenseClaim;
  const moving = (eventId !== (row.eventId ?? '') || personId !== row.personKey || workName !== row.work);
  const close = () => { if (!pending.current) onClose(); };

  async function save(remove = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const input = amount.trim();
      const value = parse(input);
      if (!remove && (!/^\d+([.,]\d{1,2})?$/.test(input) || value > 10000000 || (expense && !value))) {
        throw Error('Укажите сумму в BYN с точностью до копеек.');
      }
      if (!remove && expense && !description.trim()) throw Error('Укажите назначение расхода.');
      if (!remove && reassign && personId !== row.personKey && !employee) throw Error('Выберите сотрудника.');
      const { error } = await supabase.rpc('personnel_report_edit', changeEntry(events, row, eventId, value, description.trim(), remove, {
        claims, employee: reassign && personId !== row.personKey ? employee : undefined,
        work: reassign && workName !== row.work ? work : undefined,
      }));
      if (error) throw error;
      onSaved();
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <PeoplePicker drawer title="Изменить начисление" onClose={close} closeLabel="Закрыть редактор">
    <form className="space-y-3 text-sm" onSubmit={e => {
      e.preventDefault();
      if (deleting || busy) return;
      void save();
    }}>
      <div className="rounded-lg bg-gray-800 p-3">
        <p className="font-semibold">{row.name} · {row.work}</p>
        <p className="text-gray-300">{[row.vehicle, row.kilometers && row.kilometers + ' км', row.hours && row.hours + ' ч', row.days && row.days + ' дн.'].filter(Boolean).join(' · ')}</p>
        {row.tripTotal !== undefined && row.tripTotal !== row.amount && <p>Водитель и автомобиль входят в одну поездку. Изменение, перенос и удаление относятся ко всей поездке.</p>}
      </div>
      {reassign && <details>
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
      {!row.warehouse && <label className="block">Мероприятие
        <select className={field} value={eventId} required={!!row.eventId} onChange={e => {
          setEventId(e.target.value); setError('');
          if (reassign) setWorkName(row.work);
        }}>
          {!row.eventId && <option value="">Без мероприятия</option>}
          {events.map(item => <option key={item.id} value={item.id}>{item.event_date.split('-').reverse().join('.')} · {[item.venue, item.name].filter(Boolean).join(' · ')}</option>)}
        </select>
      </label>}
      {moving && <p className="text-amber-300">Позиция будет перенесена. Даты работы сохранятся.</p>}
      {expense && <label className="block">Назначение расхода<textarea required className={field} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></label>}
      <label className="block">{row.tripTotal !== undefined ? 'Вся поездка' : 'Сумма'}, BYN
        <input className={field} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-red-300">{error}</p>}
      {deleting ? <div className="space-y-2 rounded-lg border border-red-800 p-3">
        <p>Удалить «{row.work}» из начислений? Сумма {(row.tripTotal ?? row.amount)?.toFixed(2)} BYN будет исключена из отчёта.</p>
        <div className="flex justify-between"><button type="button" className={button} onClick={() => setDeleting(false)}>Отмена</button>
          <button type="button" className={button + ' text-red-300'} disabled={busy} onClick={() => void save(true)}>Да, удалить</button></div>
      </div> : <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="mr-auto px-2 text-red-300" disabled={busy} onClick={() => setDeleting(true)}>Удалить</button>
        <button type="button" className={button} onClick={close}>Отмена</button>
        <button type="submit" className={primary} disabled={busy || (reassign && moving && !directory)}>
          {busy ? 'Сохранение…' : moving ? 'Перенести' : 'Сохранить'}
        </button>
      </div>}
    </form>
  </PeoplePicker>;
}
