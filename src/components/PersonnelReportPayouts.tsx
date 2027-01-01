import { useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../lib/errors';
import { balances, ledgerLines, suggestedShift, type LedgerData, type Balance } from '../lib/personnelLedger';
import { minskToday } from '../lib/employeeClaimMath';
import { supabase } from '../lib/supabase';

const field = 'block box-border h-11 min-w-0 w-full max-w-full rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm text-gray-100';
const dateField = field + ' appearance-none text-left [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left';
const button = 'min-h-11 rounded-lg bg-accent-500 px-4 text-sm font-semibold text-gray-950 disabled:opacity-50';
const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PersonnelReportPayouts({ data, accounts, start, end, canEdit, onChanged }: {
  data: LedgerData; accounts: Balance[]; start: string; end: string; canEdit: boolean; onChanged: (month?: string) => void;
}) {
  const request = useRef(crypto.randomUUID());
  const working = useRef(false);
  const [person, setPerson] = useState('');
  const [channel, setChannel] = useState<'cash' | 'card'>('cash');
  const [status, setStatus] = useState<'paid' | 'planned' | 'advance'>('paid');
  const [actual, setActual] = useState(minskToday);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => {
    const today = minskToday();
    return today >= start && today <= end ? today : end;
  });
  const calendar = useRef<HTMLDialogElement>(null);
  const [month, setMonth] = useState(start.slice(0, 7));
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  const sameMonth = month === start.slice(0, 7);
  const minDate = sameMonth ? start : month + '-01';
  const maxDate = sameMonth ? end : new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const names = new Map(data.personnel.map(row => [row.id, row.name]));
  const [alternate, setAlternate] = useState<{ month: string; accounts: Balance[] }>();
  useEffect(() => {
    if (sameMonth) return;
    let active = true;
    setAlternate(undefined);
    setError('');
    void supabase.rpc('personnel_ledger', { p_month: minDate }).then(result => {
      if (!active) return;
      if (result.error) {
        setError(getErrorMessage(result.error));
        return;
      }
      const ledger = result.data as LedgerData;
      if (ledger.closed && ledger.closed >= minDate) {
        setError('Расчётный период закрыт.');
        return;
      }
      const lines = ledgerLines(ledger, ledger.reports[month], month);
      setAlternate({ month, accounts: balances(lines, minDate, maxDate, ledger.personnel) });
    });
    return () => { active = false; };
  }, [sameMonth, month, minDate, maxDate]);
  const available = sameMonth ? accounts : alternate?.month === month ? alternate.accounts : undefined;
  const account = available?.find(b => b.id === person);
  const shift = status !== 'planned' ? suggestedShift(account,channel,Number(amount.replace(',', '.')) || 0) : 0;
  const run = async (action: () => PromiseLike<{ error: unknown }>, targetMonth?: string) => {
    if (!canEdit || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (result.error) throw result.error;
      onChanged(targetMonth);
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  return <section className="space-y-4">
    {canEdit && <form className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4" onSubmit={event => {
      event.preventDefault();
      if (!available) return;
      const raw = amount.trim().replace(',', '.');
      const value = /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
      if (!(value > 0 && value <= 10000000) || !person || date < minDate || date > maxDate) {
        setError('Проверьте сотрудника, дату и сумму выплаты.');
        return;
      }
      const transfer = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'shift';
      void run(() => supabase.rpc('personnel_post', {
        p_kind: status, p_id: request.current, p_person: person, p_date: date,
        p_actual: status === 'planned' ? null : actual, p_shift: transfer ? shift : 0,
        p_cash: channel === 'cash' ? value : 0, p_card: channel === 'card' ? value : 0,
      }), sameMonth ? undefined : month);
    }}>
      <h2 className="font-semibold">Добавить выплату</h2>
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">Сотрудник
          <select required className={field} value={person} onChange={event => setPerson(event.target.value)}>
            <option value="">Выберите сотрудника</option>
            {data.personnel.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">Способ выплаты
          <select className={field} value={channel} onChange={event => setChannel(event.target.value === 'card' ? 'card' : 'cash')}>
            <option value="cash">Наличными</option><option value="card">Безналом</option>
          </select>
        </label>
        <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">Статус выплаты
          <select className={field} value={status} onChange={event => setStatus(event.target.value as typeof status)}>
            <option value="paid">Выплачено</option><option value="advance">Аванс</option><option value="planned">Запланировано</option>
          </select>
        </label>
        <div className="grid min-w-0 grid-cols-1 gap-1 text-sm">
          <label htmlFor="payout-period">Период выплаты</label>
          <button id="payout-period" type="button" aria-haspopup="dialog" className={field + ' text-left capitalize max-sm:text-base'}
            onClick={() => {
              setYear(Number(month.slice(0, 4)));
              calendar.current?.showModal();
            }}>
            {new Date(month + '-01T00:00:00Z').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
            <span aria-hidden="true" className="float-right">▾</span>
          </button>
          <dialog ref={calendar} aria-label="Период выплаты" className="m-auto rounded-xl border border-gray-700 bg-gray-900 p-4 text-gray-100 backdrop:bg-black/60">
            <div className="flex items-center justify-between">
              <button type="button" className={button} aria-label="Предыдущий год" disabled={year <= 1000} onClick={() => setYear(year - 1)}>‹</button>
              <strong aria-live="polite">{year}</strong>
              <button type="button" className={button} aria-label="Следующий год" disabled={year >= 9999} onClick={() => setYear(year + 1)}>›</button>
            </div>
            <div className="my-3 grid grid-cols-3 gap-1">
              {['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'].map((name, index) => {
                const next = year + '-' + String(index + 1).padStart(2, '0');
                return <button key={name} type="button" aria-pressed={month === next}
                  className="min-h-11 rounded-lg px-2 hover:bg-gray-700 aria-pressed:bg-accent-500 aria-pressed:text-gray-950"
                  onClick={() => {
                    if (next !== month) {
                      setError('');
                      setMonth(next);
                      setDate(next === start.slice(0, 7) ? start : next + '-01');
                    }
                    calendar.current?.close();
                  }}>{name}</button>;
              })}
            </div>
            <button type="button" className={field} onClick={() => calendar.current?.close()}>Отмена</button>
          </dialog>
        </div>
        <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">Дата в расчётном периоде
          <input required type="date" min={minDate} max={maxDate} className={dateField} value={date} onChange={event => setDate(event.target.value)} />
        </label>
        <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">Сумма, BYN
          <input required inputMode="decimal" className={field} value={amount} onChange={event => setAmount(event.target.value)} />
        </label>
        {status !== 'planned' && <label className="grid min-w-0 grid-cols-1 gap-1 text-sm">Фактическая дата выплаты
          <input required type="date" max={minskToday()} className={dateField} value={actual} onChange={event => setActual(event.target.value)} />
        </label>}
      </fieldset>
      <p className="text-sm text-gray-400">Остаток меняется в расчётном периоде. Фактическая дата сохраняется в истории.</p>
      {account && <p>Остатки за выбранный период · Наличные {money.format(account.due.cash)} · Безнал {money.format(account.due.card)} BYN</p>}
      {shift > 0 && <div className="space-y-2 rounded-lg bg-gray-800 p-3">
        <p>Перенести {money.format(shift)} BYN {channel === 'cash' ? 'из безнала в наличные' : 'из наличных в безнал'}?</p>
        <button type="submit" value="shift" className={button} disabled={busy}>Перенести и выплатить</button>
      </div>}
      <button type="submit" className={button} disabled={busy || !available}>{status === 'planned' ? 'Запланировать выплату' : shift > 0 ? 'Выплатить без переноса' : 'Записать выплату'}</button>
    </form>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {data.payouts.length ? <ul className="divide-y divide-gray-800 rounded-xl border border-gray-800 bg-gray-900">
      {data.payouts.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
        <div>
          <p className="font-semibold">{names.get(row.personnel_id) || row.personnel_id}</p>
          <p className="text-gray-400">{row.date.split('-').reverse().join('.')} · {row.channel === 'cash' ? 'Наличными' : 'Безналом'} · {row.paid_at ? (row.advance ? 'Аванс' : 'Выплачено') + ' ' + row.actual_date?.split('-').reverse().join('.') : 'Запланировано'}</p>
        </div>
        <strong className="tabular-nums">{money.format(row.amount)} BYN</strong>
        {canEdit && !row.paid_at && <button type="button" className={button} disabled={busy} onClick={() => {
          const paidOn = window.prompt('Фактическая дата выплаты (ГГГГ-ММ-ДД)', minskToday());
          if (!paidOn) return;
          const possible = suggestedShift(accounts.find(b => b.id === row.personnel_id), row.channel, row.amount);
          const move = possible && window.confirm(`Перенести ${money.format(possible)} BYN на выбранный способ выплаты? При отказе выплата пройдёт без переноса.`);
          void run(() => supabase.rpc('personnel_post', { p_kind: 'pay', p_id: row.id, p_actual: paidOn, p_shift: move ? possible : 0 }));
        }}>Отметить выплату</button>}
        {canEdit && <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-red-800 px-3 text-red-300 hover:bg-red-950 disabled:opacity-50"
          onClick={() => {
            const details = [names.get(row.personnel_id), row.date.split('-').reverse().join('.'), money.format(row.amount) + ' BYN'].join(' · ');
            if (window.confirm(`Удалить выплату?\n${details}\nЗапись останется в истории как отменённая.`)) {
              void run(() => supabase.rpc('personnel_post', { p_kind: 'void', p_id: row.id }));
            }
          }}>Удалить выплату</button>}
      </li>)}
    </ul> : <p className="text-sm text-gray-400">За выбранный период выплат нет.</p>}
  </section>;
}
