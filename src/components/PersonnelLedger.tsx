import { useRef, useState } from 'react';
import { kinds, type Balance, type LedgerData } from '../lib/personnelLedger';
import { minskToday, sumClaimAmounts as sum } from '../lib/employeeClaimMath';
import { getErrorMessage } from '../lib/errors';
import { supabase } from '../lib/supabase';

const field = 'min-h-11 rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm text-gray-100';
const button = 'min-h-11 rounded-lg bg-accent-500 px-4 text-sm font-semibold text-gray-950 disabled:opacity-50';
const money = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = money.format;
const display = (date: string) => date.split('-').reverse().join('.');
const parse = (s: string) => /^-?\d+(?:[.,]\d{1,2})?$/.test(s) ? Number(s.replace(',', '.')) : s ? NaN : 0;
const cell = 'whitespace-nowrap px-3 py-3 text-right tabular-nums';
const color = (n: number) => n > 0 ? 'text-amber-300' : n < 0 ? 'text-sky-300' : 'text-emerald-300';

export function PersonnelLedger({ data, accounts, start, end, tab, canEdit, refresh }: {
  data: LedgerData; accounts: Balance[]; start: string; end: string; tab: 'balance' | 'moves' | 'history';
  canEdit: boolean; refresh: () => void;
}) {
  const [person, setPerson] = useState('');
  const [kind, setKind] = useState<keyof typeof kinds>('opening');
  const [date, setDate] = useState(start);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');
  const [reverse, setReverse] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const table = useRef<HTMLTableElement>(null);
  const request = useRef(crypto.randomUUID());
  const month = start.slice(0,7);
  const first = month + '-01';
  const selected = accounts.find(b => b.id === person);
  const transfer = kind === 'transfer';
  const opening = kind === 'opening';
  const post = async (action: string, id: string, args = {}) => {
    if (busy || !canEdit) return;
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('personnel_post', { p_kind: action, p_id: id, ...args });
      if (result.error) throw result.error;
      refresh();
    } catch (e) {
      setError(getErrorMessage(e));
      setBusy(false);
    }
  };
  const submit = () => {
    const value = parse(cash);
    const a = transfer && !reverse ? -value : value;
    const b = transfer ? -a : parse(card);
    if (!Number.isFinite(a+b) || (transfer && value <= 0) || (!opening && !a && !b)
      || (kind === 'refund' && (a < 0 || b < 0)) || (kind === 'adjust' && !note.trim())) {
      setError('Проверьте суммы и комментарий. Допускается до двух знаков после запятой.');
      return;
    }
    if (opening && !window.confirm(`Установить остатки на ${display(first)} для ${data.personnel.find(p => p.id === person)?.name}? Наличные ${fmt(a)}, безнал ${fmt(b)} BYN. Операции до этой даты останутся в истории, но не войдут в новый остаток.`)) return;
    void post(kind, request.current, { p_person: person, p_date: opening ? first : date, p_cash: a, p_card: b, p_note: note });
  };
  const debt = sum(accounts.map(b => Math.max(0,b.due.total)));
  const over = sum(accounts.map(b => Math.max(0,-b.due.total)));
  const numbers = (b: Balance) => [b.initial.cash,b.initial.card,b.initial.total,b.accrued,b.paid,b.planned,
    sum([b.due.total,-b.initial.total,-b.accrued,b.paid]),b.due.cash,b.due.card,b.due.total];
  const headers = ['Начало нал.', 'Начало безнал', 'На начало', 'Начислено', 'Выплачено', 'План', 'Возвраты и корр.', 'Остаток нал.', 'Остаток безнал', 'Итого'];
  const history = accounts.filter(b => !person || b.id === person)
    .flatMap(b => b.history.filter(l => (tab === 'history' || l.date >= start) && (tab !== 'moves' || l.move))
      .map(l => ({ ...l, name: b.name }))).sort((a,b) => a.date.localeCompare(b.date));
  const showHistory = tab !== 'balance' || !!selected;
  return <section className="space-y-4 text-sm">
    {tab === 'moves' && canEdit && <form onSubmit={e => { e.preventDefault(); submit(); }} className="space-y-4 rounded-xl border border-gray-700 bg-gray-900 p-4">
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1">Операция<select className={field} value={kind} onChange={e => {
          setKind(e.target.value as typeof kind); setCash(''); setCard(''); setError('');
        }}>{Object.entries(kinds).map(([key,title]) => <option value={key} key={key}>{title}</option>)}</select></label>
        <label className="grid gap-1">Сотрудник<select required className={field} value={person} onChange={e => setPerson(e.target.value)}>
          <option value="">Выберите сотрудника</option>
          {data.personnel.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label className="grid gap-1">Дата<input type="date" required disabled={opening} className={field} min={start} max={end} value={opening ? first : date} onChange={e => setDate(e.target.value)} /></label>
        {transfer && <label className="grid gap-1">Направление<select className={field} value={Number(reverse)} onChange={e => setReverse(e.target.value === '1')}>
          <option value="0">Наличные → Безнал</option><option value="1">Безнал → Наличные</option>
        </select></label>}
        <label className="grid gap-1">{transfer ? 'Сумма' : 'Наличные'}, BYN<input className={field} placeholder="0,00" required={transfer} value={cash} onChange={e => setCash(e.target.value)} /></label>
        {!transfer && <label className="grid gap-1">Безнал, BYN<input className={field} placeholder="0,00" value={card} onChange={e => setCard(e.target.value)} /></label>}
        <label className="grid gap-1">Комментарий{kind === 'adjust' ? ' *' : ''}<input className={field} required={kind === 'adjust'} value={note} onChange={e => setNote(e.target.value)} /></label>
      </fieldset>
      {opening && <p>Один раз на начало месяца. Плюс — долг сотруднику, минус — переплата. Более ранние операции не суммируются с этим остатком.</p>}
      {selected && <p>На конец периода · Наличные {fmt(selected.due.cash)} · Безнал {fmt(selected.due.card)} BYN</p>}
      <button disabled={busy} className={button}>{transfer ? 'Перенести сумму' : 'Сохранить'}</button>
    </form>}
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {tab === 'balance' && <>
      <div className="grid gap-3 sm:grid-cols-3">
        {([['Долг сотрудникам',debt,'text-amber-300'],['Переплаты',over,'text-sky-300'],['Чистый остаток',sum([debt,-over]),'text-white']] as const).map(([label,n,tone]) =>
          <div className="rounded-xl border border-gray-800 bg-gray-900 p-4" key={label}>{label}<p className={'mt-1 text-xl font-semibold '+tone}>{fmt(n)} BYN</p></div>)}
      </div>
      <p className="text-gray-400">Выберите сотрудника для сверки. Плюс — долг, минус — переплата. План не меняет остаток.</p>
      <div className="overflow-auto rounded-xl border border-gray-800">
        <table className="w-full"><thead className="bg-gray-800"><tr><th className="p-3 text-left">Сотрудник</th>{headers.map(h => <th key={h} className={cell}>{h}</th>)}</tr></thead>
          <tbody>{accounts.map(b => <tr key={b.id} className="border-t border-gray-800">
            <th className="sticky left-0 bg-gray-900 p-3 text-left"><button className="text-accent-300 underline" onClick={() => setPerson(person === b.id ? '' : b.id)}>{b.name}</button></th>
            {numbers(b).map((v,i) => <td key={i} className={cell+' '+(i>=7 ? color(v) : '')}>{fmt(v)}</td>)}
          </tr>)}</tbody>
          <tfoot className="bg-gray-800 font-semibold"><tr><th>Итого</th>{headers.map((h,i) => <td className={cell} key={h}>{fmt(sum(accounts.map(b => numbers(b)[i])))}</td>)}</tr></tfoot>
        </table>
      </div>
      {canEdit && start===first && Number(end.slice(8))>=28 && month<minskToday().slice(0,7) && <button className={field} disabled={busy} onClick={() => {
        if (window.confirm(`Закрыть все месяцы по ${month} включительно для всех сотрудников? Изменить закрытые расчёты будет нельзя. Исправления вносятся в открытом месяце.`)) void post('close',request.current,{p_date:first});
      }}>Закрыть по {month} включительно</button>}
    </>}
    {tab === 'history' && <label className="flex flex-wrap items-center gap-2">История по {display(end)} включительно<select className={field} value={person} onChange={e => setPerson(e.target.value)}>
      <option value="">Все сотрудники</option>{accounts.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select></label>}
    {showHistory && <>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{selected?.name || 'Операции'} · BYN</h3>
        <button className={field} disabled={!history.length && !(selected && tab === 'balance')} onClick={async () => {
          try {
            const { downloadPersonnelPaymentsPdf } = await import('../lib/personnelPaymentsPdf');
            downloadPersonnelPaymentsPdf([{ title: 'Взаиморасчёты, BYN', table: table.current, empty: 'Нет записей' }], (tab === 'history' ? '' : display(start)+' — ')+display(end), selected?.name);
          } catch(e) { setError(getErrorMessage(e)); }
        }}>Скачать сверку PDF</button>
      </div>
      {selected && tab === 'balance' && <p>На начало · Наличные {fmt(selected.initial.cash)} · Безнал {fmt(selected.initial.card)} BYN</p>}
      {!history.length && !(selected && tab === 'balance') ? <p>Нет операций.</p> : <div className="overflow-auto"><table className="w-full" ref={table}>
        <thead className="bg-gray-800"><tr>{['Дата','Сотрудник','Операция','Нал.','Безнал','Ост. нал.','Ост. безнал','Баланс'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead>
        <tbody>
        {selected && tab === 'balance' && !history.some(l => l.opening && !l.audit?.void_at) && <tr>
          <td>{display(start)}</td><td>{selected.name}</td><td>На начало</td><td>—</td><td>—</td>
          {[selected.initial.cash,selected.initial.card,selected.initial.total].map((n,i) => <td className={cell} key={i}>{fmt(n)}</td>)}
        </tr>}
        {history.map((l,i) => <tr key={i} className="border-b border-gray-800">
          <td className="p-2">{display(l.date)}</td><td className="p-2">{l.name}</td>
          <td className="min-w-52 p-2"><span data-pdf-content>{l.audit?.void_at && 'Отменено · '}{l.title}
            {l.accrued !== undefined && ' · '+fmt(l.accrued)}
            {l.payout?.actual_date && ' · факт '+display(l.payout.actual_date)}
            </span>
            {l.audit && <details className="text-xs text-gray-400 print:hidden"><summary>Автор и время</summary>
              {l.audit.created_by} · {new Date(l.audit.created_at).toLocaleString('ru-RU')}
              {l.payout?.paid_at && <p>Провёл {l.payout.paid_by} · {new Date(l.payout.paid_at).toLocaleString('ru-RU')}</p>}
              {l.audit.void_at && <p>Отменил {l.audit.void_by} · {new Date(l.audit.void_at).toLocaleString('ru-RU')}</p>}
            </details>}
            {canEdit && l.move && !l.move.void_at && (!data.closed || l.date.slice(0,7)>data.closed.slice(0,7)) &&
              <button disabled={busy} className="py-2 text-red-300" onClick={() => {
                if (window.confirm(`Сторнировать операцию «${l.title}» для ${l.name}? Последующие остатки пересчитаются.`)) void post('cancel',l.move!.id);
              }}>Сторнировать</button>}
          </td>
          {[l.cash,l.card,l.due.cash,l.due.card,l.due.total].map((n,j) => <td className={cell} key={j}>{l.audit?.void_at && j<2 ? '—' : fmt(n)}</td>)}
        </tr>)}</tbody>
      </table></div>}
    </>}
  </section>;
}
