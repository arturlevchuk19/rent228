import { sumClaimAmounts as sum } from './employeeClaimMath';
import { buildPersonnelReport, type PersonnelReportData, type PersonnelReportPayout } from './personnelPaymentsReport';

export const kinds = { opening: 'Начальный остаток', transfer: 'Перенос', adjust: 'Корректировка', refund: 'Возврат от сотрудника' };
type Audit = { created_by: string; created_at: string; void_at?: string; void_by?: string };
type Movement = Audit & { id: string; personnel_id: string; period_date: string; kind: keyof typeof kinds; cash: number; card: number; note: string };
export type Payment = PersonnelReportPayout & Audit & { shifted: number; actual_date?: string; paid_by?: string; advance: boolean };
export interface LedgerData {
  personnel: { id: string; name: string }[];
  reports: Record<string, PersonnelReportData>;
  closed: string | null;
  payouts: Payment[];
  moves: Movement[];
}
interface Line {
  person: string; date: string; title: string; cash: number; card: number;
  opening?: boolean; accrued?: number; paid?: number; planned?: number;
  move?: Movement; payout?: Payment; audit?: Audit;
}
const pair = (cash: number, card: number) => ({ cash, card, total: sum([cash, card]) });
export function ledgerLines(data: LedgerData, current: PersonnelReportData, month: string) {
  const lines: Line[] = [];
  for (const [key, source] of Object.entries({ ...data.reports, [month]: current })) {
    for (const row of buildPersonnelReport(source, undefined, key).rows) {
      const amount = row.paid ? 0 : row.amount;
      lines.push({ person: row.personKey || row.name, date: row.date, title: row.work + (row.paid ? ' · оплачено' : ''),
        accrued: row.amount, paid: row.paid ? row.amount : 0,
        cash: row.payment === 'cash' ? amount : 0, card: row.payment === 'card' ? amount : 0 });
    }
  }
  for (const m of data.moves) lines.push({ person: m.personnel_id, date: m.period_date,
    title: kinds[m.kind] + (m.note ? ' · ' + m.note : ''), cash: m.cash, card: m.card,
    opening: m.kind === 'opening', move: m, audit: m });
  for (const p of data.payouts) {
    const paid = p.paid_at ? p.amount : 0;
    const cash = p.channel === 'cash';
    const base = { person: p.personnel_id, date: p.date, audit: p };
    if (p.shifted) lines.push({ ...base, title: 'Перенос при выплате', cash: cash ? p.shifted : -p.shifted, card: cash ? -p.shifted : p.shifted });
    lines.push({ ...base, payout: p, paid, planned: paid ? 0 : p.amount, cash: cash ? -paid : 0, card: cash ? 0 : -paid,
      title: (paid ? p.advance ? 'Аванс' : 'Выплата' : 'План') + (cash ? ' наличными' : ' безналом') + ' · ' + p.amount + ' BYN' });
  }
  return lines.sort((a,b) => a.date.localeCompare(b.date) || Number(!!b.opening)-Number(!!a.opening)
    || (a.audit?.created_at || '').localeCompare(b.audit?.created_at || ''));
}

export function balances(lines: Line[], start: string, end: string, personnel: LedgerData['personnel']) {
  const names = new Map(personnel.map(p => [p.id, p.name]));
  const grouped = new Map<string, Line[]>();
  for (const line of lines) {
    if (line.date > end) continue;
    if (!grouped.has(line.person)) grouped.set(line.person, []);
    grouped.get(line.person)!.push(line);
  }
  return [...grouped].map(([id, entries]) => {
    let due = pair(0,0), initial = due;
    let accrued = 0, paid = 0, planned = 0;
    const history = entries.map(line => {
      if (!line.audit?.void_at) {
        due = line.opening ? pair(line.cash,line.card) : pair(sum([due.cash,line.cash]),sum([due.card,line.card]));
        if (line.date < start || line.opening) initial = due;
        else {
          accrued = sum([accrued,line.accrued || 0]);
          paid = sum([paid,line.paid || 0]);
          planned = sum([planned,line.planned || 0]);
        }
      }
      return { ...line, due };
    });
    return { id, name: names.get(id) || id, initial, accrued, paid, planned, due, history };
  })
    .sort((a,b) => a.name.localeCompare(b.name,'ru'));
}
export type Balance = ReturnType<typeof balances>[number];
export function totalDue(rows: Balance[], id?: string) {
  const list = rows.filter(b => !id || b.id === id);
  return pair(sum(list.map(b => b.due.cash)), sum(list.map(b => b.due.card)));
}
export function suggestedShift(balance: Balance | undefined, channel: 'cash' | 'card', amount: number) {
  if (!balance) return 0;
  const other = channel === 'cash' ? 'card' : 'cash';
  return Math.max(0, Math.min(amount, sum([amount,-balance.due[channel]]), balance.due[other]));
}

// Use the same signed postings as balances(), including transfers and voids.
export function balanceBreakdown(accounts: Balance[], start: string, channel: 'cash' | 'card' | 'total', person?: string) {
  const groups = new Map<string, { name: string; date: string; title: string; amount: number }[]>();
  for (const account of accounts) {
    if (person && account.id !== person) continue;
    const add = (label: string, amount: number, title: string, date = '') => {
      if (!amount) return;
      const entries = groups.get(label) ?? [];
      entries.push({name: account.name, date, title, amount});
      groups.set(label, entries);
    };
    add('Входящий остаток', account.initial[channel], 'Остаток на начало периода');
    const history = account.history.filter(line => line.date >= start && !line.audit?.void_at);
    // An opening entry replaces all preceding postings for that employee.
    const from = history.map(line => !!line.opening).lastIndexOf(true) + 1;
    for (const line of history.slice(from)) {
      const amount = channel === 'total' ? sum([line.cash,line.card]) : line[channel];
      const label = line.move ? kinds[line.move.kind] : line.payout ? 'Выплаты и авансы'
        : line.accrued !== undefined ? 'Начисления без уже оплаченных работ' : 'Перенос при выплате';
      add(label, amount, line.title, line.date);
    }
  }
  const order = ['Входящий остаток', 'Начисления без уже оплаченных работ', kinds.adjust,
    kinds.refund, kinds.transfer, 'Перенос при выплате', 'Выплаты и авансы'];
  return [...groups].map(([label, entries]) => ({label, entries, amount: sum(entries.map(e=>e.amount))}))
    .sort((a,b)=>order.indexOf(a.label)-order.indexOf(b.label));
}

// Personal reports omit budget settings. Only the combined balance is meaningful;
// payment methods come directly from the actual payout records.
export type PersonalLedger = Pick<LedgerData, 'reports' | 'moves' | 'payouts'> & { personnel_id: string };
export function personalStatement(data: PersonalLedger, month: string) {
  const start = month + '-01';
  const lines = ledgerLines({ ...data, personnel: [], closed: null },
    data.reports[month] ?? { events: [], claims: [] }, month);
  const account = balances(lines, start, month + '-31', []).find(row => row.id === data.personnel_id);
  const history = (account?.history ?? []).filter(row => row.date >= start &&
    (row.payout || row.move || row.paid)).reverse();
  return {
    initial: account?.initial.total ?? 0, accrued: account?.accrued ?? 0,
    paid: account?.paid ?? 0, planned: account?.planned ?? 0, due: account?.due.total ?? 0,
    adjustments: sum(history.filter(row => row.move && !row.opening && !row.audit?.void_at)
      .map(row => sum([row.cash, row.card]))),
    history,
  };
}
