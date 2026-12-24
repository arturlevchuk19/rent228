import { useRef, useState } from 'react';
import { getErrorMessage } from '../lib/errors';
import { reportPaymentBalance, type PayoutRow, type PersonnelReportPayout } from '../lib/personnelPaymentsReport';
import { minskToday, sumClaimAmounts } from '../lib/employeeClaimMath';
import { supabase } from '../lib/supabase';

export interface ReportPayoutData {
  personnel: { id: string; name: string }[];
  payouts: PersonnelReportPayout[];
}

const field = 'min-h-11 min-w-0 w-full rounded-xl border border-gray-700 bg-gray-950 focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 px-3 text-sm text-gray-100';
const button = 'min-h-11 rounded-lg bg-accent-500 px-4 text-sm font-semibold text-gray-950 disabled:opacity-50';
const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PersonnelReportPayouts({ data, start, end, canEdit, onChanged }: {
  data: ReportPayoutData; start: string; end: string; canEdit: boolean; onChanged: () => void;
}) {
  const request = useRef(crypto.randomUUID());
  const working = useRef(false);
  const [person, setPerson] = useState('');
  const [channel, setChannel] = useState<'cash' | 'card'>('cash');
  const [status, setStatus] = useState<'paid' | 'planned'>('paid');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => {
    const today = minskToday();
    return today >= start && today <= end ? today : end;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const names = new Map(data.personnel.map(row => [row.id, row.name]));
  const run = async (action: () => PromiseLike<{ error: unknown }>) => {
    if (!canEdit || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result.error) throw result.error;
      onChanged();
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  return <section className="space-y-4">
    {canEdit && <form className="space-y-5 rounded-2xl border border-gray-800 bg-gray-900 p-4 sm:p-6" onSubmit={event => {
      event.preventDefault();
      const raw = amount.trim().replace(',', '.');
      const value = /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
      if (!(value > 0 && value <= 10000000) || !person || date < start || date > end) {
        setError('Проверьте сотрудника, дату и сумму выплаты.');
        return;
      }
      const action = status === 'paid' ? 'personnel_report_record_payout' : 'personnel_report_schedule_payout';
      void run(() => supabase.rpc(action, {
        p_id: request.current, p_personnel: person, p_date: date, p_channel: channel, p_amount: value,
      }));
    }}>
      <h2 className="font-semibold">Добавить выплату</h2>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid min-w-0 gap-1.5 text-sm text-gray-300">Сотрудник
          <select required className={field} value={person} onChange={event => setPerson(event.target.value)}>
            <option value="">Выберите сотрудника</option>
            {data.personnel.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm text-gray-300">Способ выплаты
          <select className={field} value={channel} onChange={event => setChannel(event.target.value === 'card' ? 'card' : 'cash')}>
            <option value="cash">Наличными</option><option value="card">Безналом</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm text-gray-300">Статус выплаты
          <select className={field} value={status} onChange={event => setStatus(event.target.value === 'planned' ? 'planned' : 'paid')}>
            <option value="paid">Выплачено</option><option value="planned">Запланировано</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm text-gray-300">Дата в расчётном периоде
          <input required type="date" min={start} max={end} className={field} value={date} onChange={event => setDate(event.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1.5 text-sm text-gray-300">Сумма, BYN
          <input required inputMode="decimal" placeholder="0,00" className={field + ' font-semibold tabular-nums'} value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
      </fieldset>
      <button type="submit" className={button + ' w-full sm:w-auto'} disabled={busy}>{status === 'paid' ? 'Записать выплату' : 'Запланировать выплату'}</button>
    </form>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {data.payouts.length ? <ul className="divide-y divide-gray-800 rounded-xl border border-gray-800 bg-gray-900">
      {data.payouts.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
        <div>
          <p className="font-semibold">{names.get(row.personnel_id) || row.personnel_id}</p>
          <p className="text-gray-400">{row.date.split('-').reverse().join('.')} · {row.channel === 'cash' ? 'Наличными' : 'Безналом'} · {row.paid_at ? 'Выплачено' : 'Запланировано'}</p>
        </div>
        <strong className="tabular-nums">{money.format(row.amount)} BYN</strong>
        {canEdit && !row.paid_at && <button type="button" className={button} disabled={busy} onClick={() => {
          if (window.confirm('Отметить эту выплату как проведённую?')) void run(() => supabase.rpc('personnel_report_mark_payout_paid', { p_id: row.id }));
        }}>Отметить выплату</button>}
      </li>)}
    </ul> : <p className="text-sm text-gray-400">За выбранный период выплат нет.</p>}
  </section>;
}

export function PersonnelReportBalances({ rows, data }: { rows: PayoutRow[]; data: ReportPayoutData }) {
  const people = new Map<string, { name: string; rows: PayoutRow[]; payouts: PersonnelReportPayout[] }>();
  const get = (id: string, name: string) => {
    const person = people.get(id) ?? { name, rows: [], payouts: [] };
    people.set(id, person);
    return person;
  };
  const names = new Map(data.personnel.map(row => [row.id, row.name]));
  for (const row of rows) get(row.personKey || row.name, row.name).rows.push(row);
  for (const row of data.payouts) get(row.personnel_id, names.get(row.personnel_id) || row.personnel_id).payouts.push(row);
  if (!people.size) return <p className="text-sm text-gray-400">За выбранный период начислений и выплат нет.</p>;

  return <div className="overflow-x-auto rounded-xl border border-gray-800 bg-gray-900">
    <table className="w-full min-w-[36rem] text-sm">
      <thead className="bg-gray-800 text-gray-300"><tr>
        {['Сотрудник', 'Начислено', 'Выплачено', 'Запланировано', 'Остаток наличными', 'Остаток безналом', 'Общий остаток'].map((label, index) =>
          <th key={label} scope="col" className={`px-3 py-2 ${index ? 'text-right' : 'text-left'}`}>{label}</th>)}
      </tr></thead>
      <tbody className="divide-y divide-gray-800">
        {[...people].sort((a, b) => a[1].name.localeCompare(b[1].name, 'ru')).map(([id, person]) => {
          const { accrued, paid, due } = reportPaymentBalance(person.rows, person.payouts);
          const planned = sumClaimAmounts(person.payouts.filter(row => !row.paid_at).map(row => Number(row.amount)));
          return <tr key={id}>
            <th scope="row" className="px-3 py-2 text-left font-medium">{person.name}</th>
            {[accrued.total, paid.total, planned, due.cash, due.card, due.total].map((value, index) =>
              <td key={index} className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${value < 0 ? 'text-amber-300' : ''}`}>{money.format(value)}</td>)}
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
