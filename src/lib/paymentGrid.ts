import { accountingWorkLabel, installationSubworks, isInstallationGroupWork, usesHandlingRate, workNameKey } from './installationWork';
import { paymentCategory, type PayoutRow } from './personnelPaymentsReport';

export function paymentName(fullName: string) {
  const [surname, first] = fullName.trim().split(/\s+/);
  return first ? first + ' ' + surname : surname;
}

export const otherExpense = (row: PayoutRow) => paymentCategory(row) === 'Расходы';
export const deliveryPayment = (row: PayoutRow) => paymentCategory(row) === 'водитель';
export const workPayment = (row: PayoutRow) => paymentCategory(row) === 'работы';

// Garage selections are saved as "name · plate". Keep the full label as the row key.
export function reportVehicleName(label = '') {
  const separator = label.lastIndexOf(' · ');
  return (separator > 0 ? label.slice(0, separator) : label).trim();
}

export function deliveryDescription(row: PayoutRow) {
  const vehicle = !row.driver && (row.expense || /^машина(?:\s|$)/i.test(row.work));
  const role = vehicle ? 'Машина' : 'Водитель';
  return [role, reportVehicleName(row.vehicle)].filter(Boolean).join(' · ');
}

const workOrder = installationSubworks.map(work => workNameKey(accountingWorkLabel(work.name)));
const delivery = 'доставка';
const support = 'сопровождение';
function workGroup(work: string) {
  const name = accountingWorkLabel(work);
  return isInstallationGroupWork(work) || usesHandlingRate(work) || /^(разбор на складе|погрузка|сборка|разборка)$/i.test(name)
    ? workNameKey(name) : support;
}

export type GridColumn = {
  key: string;
  name: string;
  kind: 'work' | 'delivery' | 'expenses' | 'works';
  rows: PayoutRow[];
};

export function eventColumns(rows: PayoutRow[]): GridColumn[] {
  const columns: GridColumn[] = [];
  const work = rows.filter(workPayment);
  const trips = rows.filter(deliveryPayment);
  const expenses = rows.filter(otherExpense);
  const groups = new Map<string, PayoutRow[]>();
  if (trips.length) groups.set(delivery, trips);
  for (const row of work) {
    const key = workGroup(row.work);
    const entries = groups.get(key) ?? [];
    entries.push(row);
    groups.set(key, entries);
  }
  const rank = (key: string) => key === support ? Infinity : workOrder.includes(key) ? workOrder.indexOf(key) : workOrder.length;
  for (const [key, entries] of [...groups].sort(([a],[b]) => rank(a) - rank(b))) {
    if (key === delivery || key === support) {
      columns.push({ key, name: key === delivery ? 'Доставка' : 'Сопровождение', kind: 'work', rows: entries });
      continue;
    }
    const name = accountingWorkLabel(entries[0].work);
    columns.push({ key, name, kind: 'work', rows: entries });
  }
  const append = (kind: GridColumn['kind'], name: string, entries: PayoutRow[]) => {
    if (entries.length) columns.push({ key: 'total:' + kind, kind, name, rows: entries });
  };
  append('expenses', 'Итого расходы', expenses);
  append('delivery', 'Итого доставка', trips);
  append('works', 'Итого работы', work);
  return columns;
}

export function gridDescription(column: GridColumn, entry: PayoutRow) {
  if (column.key === delivery) return deliveryDescription(entry);
  if (column.key === support) return entry.work;
}

export function gridColumnTitle(column: GridColumn) {
  if (column.kind !== 'work') return column.name;
  const people = new Set<string>();
  for (const row of column.rows) {
    // A vehicle without an assigned owner gets its own table row.
    if (!row.personKey && row.vehicle && !row.driver && row.expense) continue;
    const key = row.personKey || row.name?.trim();
    if (key) people.add(key);
  }
  return `${column.name} (${people.size})`;
}

// Expanded columns also contain subtotals. A collapsed event must use the source entries once.
export function reportColumns(entries: PayoutRow[], collapsed: boolean): GridColumn[] {
  return collapsed && entries.length
    ? [{ key: 'event', name: 'За мероприятие', kind: 'works', rows: entries }]
    : eventColumns(entries);
}
