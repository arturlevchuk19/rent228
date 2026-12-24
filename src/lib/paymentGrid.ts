import { isPersonnelDeliveryWorkName } from './budgetPricing';
import { accountingWorkLabel, installationSubworks, isInstallationGroupWork, usesHandlingRate, workNameKey } from './installationWork';
import type { PayoutRow } from './personnelPaymentsReport';

export function paymentName(fullName: string) {
  const [surname, first] = fullName.trim().split(/\s+/);
  return first ? first + ' ' + surname : surname;
}

export const vehicleExpense = (row: PayoutRow) => row.expense && row.work === 'Машина';
export const otherExpense = (row: PayoutRow) => row.expense && !vehicleExpense(row);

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
  date?: string;
  kind: 'work' | 'vehicle' | 'other' | 'expenses' | 'works';
  rows: PayoutRow[];
};

export function eventColumns(rows: PayoutRow[]): GridColumn[] {
  const columns: GridColumn[] = [];
  const work = rows.filter(row => !row.expense);
  const groups = new Map<string, PayoutRow[]>();
  for (const row of work) {
    const key = row.personnelDelivery || isPersonnelDeliveryWorkName(row.work) ? delivery : workGroup(row.work);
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
    const dates = [...new Set(entries.map(row => row.workDate ?? ''))].sort();
    for (const date of dates) {
      columns.push({ key: key + ':' + date, name, kind: 'work', date: dates.length > 1 ? date : undefined,
        rows: entries.filter(row => (row.workDate ?? '') === date) });
    }
  }
  const append = (kind: GridColumn['kind'], name: string, entries: PayoutRow[]) => {
    if (entries.length) columns.push({ key: 'total:' + kind, kind, name, rows: entries });
  };
  append('vehicle', 'Машина', rows.filter(vehicleExpense));
  append('other', 'Иные расходы', rows.filter(otherExpense));
  append('expenses', 'Итого расходы', rows.filter(row => row.expense));
  append('works', 'Итого работы', work);
  return columns;
}

export function gridDescription(column: GridColumn, entry: PayoutRow) {
  if (column.key === delivery) return entry.vehicle?.trim() || undefined;
  if (column.key === support) return entry.work;
}
