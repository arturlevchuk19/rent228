import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { personalStatement, type PersonalLedger } from '../lib/personnelLedger';
import { sumClaimAmounts } from '../lib/employeeClaimMath';

const currency = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value: number) => currency.format(value) + ' BYN';
const date = (value: string) => value.slice(0, 10).split('-').reverse().join('.');
type Statement = ReturnType<typeof personalStatement>;

export function PersonalPayments({ month, details, refresh, onOpen }: {
  month: string; details: boolean; refresh: number; onOpen: () => void;
}) {
  const [statement, setStatement] = useState<Statement>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let version = 0;
    const load = async () => {
      const current = ++version;
      try {
        const { data, error } = await supabase.rpc('my_payment_history', { p_month: month + '-01' });
        if (error || !data) throw error;
        if (active && version === current) { setStatement(personalStatement(data as PersonalLedger, month)); setFailed(false); }
      } catch {
        if (active && version === current) setFailed(true);
      }
    };
    void load();
    window.addEventListener('focus', load);
    return () => { active = false; window.removeEventListener('focus', load); };
  }, [month, refresh, retry, details]);

  if (failed) return <p role="alert" className="text-sm text-gray-300">Не удалось загрузить баланс.{' '}
    <button className="min-h-11 text-accent-300 underline" onClick={() => { setFailed(false); setRetry(n => n + 1); }}>Повторить</button>
  </p>;
  if (!statement) return <p role="status" className="text-sm text-gray-400">Загрузка баланса…</p>;
  const { initial, accrued, adjustments, paid, planned, due, history } = statement;
  const summary = [
    ['На начало месяца', initial], ['Начислено', accrued],
    ...(adjustments ? [['Корректировки и возвраты', adjustments] as const] : []),
    ['Выплачено', paid],
  ] as const;
  return <section aria-label="Баланс и выплаты" className="space-y-4 tabular-nums">
    <div className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-4">
      <h3 className="flex flex-wrap justify-between gap-2 font-semibold">
        <span>Баланс{due < 0 ? ' · переплата' : due > 0 ? ' к выплате' : ''}</span>
        <span className="text-accent-300">{money(due)}</span>
      </h3>
      {details ? <dl className="space-y-2 border-t border-gray-800 pt-3 text-sm">
        {summary.map(([label, amount]) => <div key={label} className="flex flex-wrap justify-between gap-1">
          <dt className="text-gray-400">{label}</dt><dd>{money(amount)}</dd>
        </div>)}
      </dl> : <button type="button" className="min-h-11 text-sm text-accent-300" onClick={onOpen}>История выплат →</button>}
      {planned > 0 && <p className="text-sm text-gray-400">Запланировано {money(planned)}. До выплаты баланс не меняется.</p>}
    </div>
    {details && <div>
      <h3 className="mb-2 font-semibold">История за расчётный месяц</h3>
      {!history.length ? <p className="text-sm text-gray-400">За этот месяц операций нет.</p> :
        <ul className="divide-y divide-gray-800 rounded-xl border border-gray-800 bg-gray-900">
          {history.map(({ payout, move, title, paid, audit, date: day, cash, card }, index) => {
            const label = payout ? (payout.advance ? 'Аванс' : 'Выплата') + (payout.channel === 'cash' ? ' наличными' : ' на карту') : title;
            const amount = payout?.amount ?? paid ?? sumClaimAmounts([cash, card]);
            return <li key={payout?.id ?? move?.id ?? index} className="space-y-1 p-4 text-sm">
              <div className="flex flex-wrap justify-between gap-1 font-medium">
                <span className="min-w-0 break-words">{label}</span>
                <span className={audit?.void_at ? 'text-gray-400 line-through' : ''}>{money(amount)}</span>
              </div>
              <p className="text-gray-400">{payout ? 'Расчётная дата · ' : ''}{date(day)}</p>
              {payout && <p className="text-gray-300">{payout.paid_at
                ? 'Выплачено · ' + date(payout.actual_date || payout.paid_at)
                : !audit?.void_at && 'Запланировано'}</p>}
              {move && <p className="text-gray-400">Наличные {money(cash)} · Карта {money(card)}</p>}
              {!!payout?.shifted && <p className="text-gray-400">Перенос между способами выплаты · {money(payout.shifted)}</p>}
              {audit?.void_at && <p className="text-amber-300">Отменено · {date(audit.void_at)}</p>}
            </li>;
          })}
        </ul>}
    </div>}
  </section>;
}
