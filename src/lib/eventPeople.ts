import { dateFromDay, dayNumber } from './calendar';
import { getEffectiveBudgetItems } from './budgetCoefficientGroups';
import { isAssignablePersonnel, type Personnel, type WorkItem } from './personnel';
import type { EventBudget } from './eventBudgets';
import type { BudgetItem, Event } from './events';
import { roundBudgetPrice, ceilCurrencyUnit, calcCombinedUnitPrice, calcDay1UnitPrice, isPersonnelDeliveryWorkName } from './budgetPricing';
import { workDurationMinutes } from './employeeClaimMath';
import { journeyDrivers, type PeopleWorkOrder, type ProjectPerson, type ProjectTransport } from './eventProject';
import { installationSubworks, installationWorkName, isCombinedInstallationWork, isInstallationBudgetWork, isInstallationGroupWork, usesHandlingRate, workNameKey } from './installationWork';

export type PeopleDirectoryEntry = Pick<Personnel, 'id' | 'full_name' | 'employment_type' | 'show_in_budgets' | 'warehouse_rate' | 'warehouse_work_rate' | 'installation_rate'>;

export interface PeopleWork { id: string; name: string; budgetAmount?: number; }
const normalized = (name: string) => name.trim().toLocaleLowerCase('ru-RU');
export const isRoadWork = (name: string) => normalized(name) === 'дорога';
export function orderedPeopleWorks(works: WorkItem[]): PeopleWork[] {
  const first = ['Монтаж', 'Демонтаж'].map((name, index) => works.find(work => normalized(work.name) === normalized(name)) || { id: `default-work-${index}`, name });
  return [...first, ...works.filter(work => !first.some(row => row.id === work.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru'))];
}
export function peopleWorkRate(person: PeopleDirectoryEntry, workName: string): string {
  if (isRoadWork(workName)) return '';
  return String(usesHandlingRate(workName) ? person.warehouse_rate ?? 0 : /склад/i.test(workName) ? person.warehouse_work_rate ?? 10 : person.installation_rate ?? 0);
}
type WorkPeriod = Pick<ProjectPerson, 'hours' | 'starts_at' | 'ends_at'>;
type WorkQuantity = WorkPeriod & Pick<ProjectPerson, 'days'>;
export function supportsWorkDates(name: string) {
  return !deliveryCategory(name) && !isRoadWork(name);
}

export function sameWorkDay(row: ProjectPerson, period: WorkPeriod, eventDate: string) {
  const start = personWorkPeriod(row, eventDate).starts_at;
  return start.slice(0, 10) === personWorkPeriod(period, eventDate).starts_at.slice(0, 10);
}

export function hasWorkAssignment(rows: ProjectPerson[], personId: string, work: PeopleWork, period: WorkPeriod, eventDate: string) {
  return rows.some(row => row.personnel_id === personId &&
    (row.work_id === work.id || workNameKey(row.work_name || '') === workNameKey(work.name)) &&
    (!supportsWorkDates(work.name) || sameWorkDay(row, period, eventDate)));
}

export function addWorkPeople(current: ProjectPerson[], selected: PeopleDirectoryEntry[], work: PeopleWork, id: () => string, calculation: WorkQuantity & { rate?: string; contract_amount?: string } = { hours: '' }, eventDate = ''): ProjectPerson[] {
  return [...current, ...selected.filter(person => isAssignablePersonnel(person) && !hasWorkAssignment(current, person.id, work, calculation, eventDate)).map(person => ({
    id: id(), personnel_id: person.id, name: person.full_name,
    group: person.employment_type === 'freelance' ? 'freelance' as const : 'team' as const,
    work_id: work.id, work_name: work.name, ...calculation, rate: calculation.rate ?? peopleWorkRate(person, work.name),
  }))];
}

export interface BudgetPeopleWork extends PeopleWork { budgetAmount: number; transportAmount?: number; }
export const moneyRound = roundBudgetPrice;
export function deliveryCategory(name: string): ProjectTransport['category'] {
  if (/доставка\s+оборудования/i.test(name)) return 'cargo';
  if (isPersonnelDeliveryWorkName(name)) return 'passenger';
}
export const driverMileageRate = 0.25;
export const passengerMileageRate = (ownFuel: boolean) => ownFuel ? 0.40 : 0.25;
export function vehiclePayout(row: ProjectTransport): number {
  if (row.journey?.owner_payout !== undefined) return row.journey.owner_payout;
  if (row.category === 'passenger' && row.journey) {
    return moneyRound((row.journey.kilometers ?? 0) * passengerMileageRate(Boolean(row.journey.own_fuel)));
  }
  return moneyRound((row.trip_price ?? 0) * (row.employment_type === 'freelance' ? 1 : 0.6));
}
export const driverMileagePayout = (kilometers: number, payout?: number) => payout ?? moneyRound(kilometers * driverMileageRate);
export function driverPayout(row: ProjectTransport): number {
  return moneyRound(journeyDrivers(row.journey).reduce((total, driver) => total + driverMileagePayout(driver.kilometers, driver.payout), 0));
}
export function transportCost(row: ProjectTransport): number {
  return moneyRound(vehiclePayout(row) + driverPayout(row));
}
export function deliveryWorksAfterTransport(works: BudgetPeopleWork[], transport: ProjectTransport[]): BudgetPeopleWork[] {
  const cargo = works.find(work => deliveryCategory(work.name) === 'cargo');
  const passenger = works.find(work => deliveryCategory(work.name) === 'passenger');
  const deductions = new Map<string, number>();
  for (const row of transport) {
    const source = row.journey?.work_name;
    const target = (source && works.find(work => normalized(work.name) === normalized(source))) ||
      (row.category === 'passenger' ? passenger ?? cargo : row.category === 'cargo' ? cargo : undefined);
    if (target) deductions.set(target.id, (deductions.get(target.id) ?? 0) + transportCost(row));
  }
  return works.map(work => deductions.has(work.id) ? { ...work, transportAmount: moneyRound(deductions.get(work.id)!) } : work);
}
export function personWorkHours(person: WorkPeriod): number {
  if (person.starts_at || person.ends_at) return workDurationMinutes(person.starts_at, person.ends_at) / 60;
  const hours = Number((person.hours || '').replace(',', '.'));
  return Number.isFinite(hours) && hours >= 0 ? hours : 0;
}
export function personWorkPeriod(person: WorkPeriod, eventDate: string): { starts_at: string; ends_at: string } {
  const starts_at = person.starts_at || '';
  const ends_at = person.ends_at || '';
  if (starts_at || ends_at) return { starts_at, ends_at };
  const day = dayNumber(eventDate);
  const minutes = Math.round(personWorkHours(person) * 60);
  if (day === null || minutes <= 0) return { starts_at: '', ends_at: '' };
  const end = new Date(dateFromDay(day).getTime() + minutes * 60_000);
  if (!Number.isFinite(end.getTime()) || end.getUTCFullYear() > 9999) return { starts_at: '', ends_at: '' };
  return { starts_at: `${eventDate}T00:00`, ends_at: end.toISOString().slice(0, 16) };
}
export function personWorkQuantity(person: WorkQuantity): number {
  if (person.days === undefined) return personWorkHours(person);
  const days = Number(person.days.replace(',', '.'));
  return Number.isFinite(days) && days >= 0 ? days : 0;
}
export function personWorkAmount(person: WorkQuantity & Pick<ProjectPerson, 'rate' | 'trip' | 'contract_amount'>): number {
  if (person.contract_amount !== undefined) {
    const fixed = Number(person.contract_amount.replace(',', '.'));
    return Number.isFinite(fixed) && fixed >= 0 ? moneyRound(fixed) : 0;
  }
  // The report derives the kilometre rate from the requested total. Round only the final payout.
  const rate = Number((person.rate || '').replace(',', '.'));
  const units = person.trip ? Number(person.trip.kilometers.replace(',', '.')) : personWorkQuantity(person);
  return Number.isFinite(rate) && rate >= 0 && Number.isFinite(units) && units >= 0 ? moneyRound(rate * units) : 0;
}
export function peopleWorkBalance(people: ProjectPerson[], budgetAmount: number, transportAmount = 0) {
  const amount = moneyRound(people.reduce((sum, person) => sum + personWorkAmount(person), transportAmount));
  return { amount, budgetAmount, difference: moneyRound(budgetAmount - amount) };
}
/** Value staffing against the estimate’s cash BYN price for the displayed period. */
export function budgetWorkAmountBYN(item: BudgetItem, settings: Partial<Event>): number {
  const rate = settings.budget_exchange_rate || item.exchange_rate || 3;
  const days = settings.budget_days || 1;
  const mode = settings.budget_totals_mode ?? (settings.budget_dynamic_coefficients ? 'combined_only' : 'day1_plus_combined');
  const unitUSD = mode === 'combined_only' ? calcCombinedUnitPrice(item, days) : calcDay1UnitPrice(item, days);
  return moneyRound(ceilCurrencyUnit(unitUSD * rate) * item.quantity);
}
export function groupBudgetPeopleWorks(works: BudgetPeopleWork[]): BudgetPeopleWork[] {
  const totals = new Map<string, BudgetPeopleWork>();
  const add = (id: string, name: string, amount: number) => {
    const key = normalized(name);
    const previous = totals.get(key);
    totals.set(key, { id: previous?.id || id, name: previous?.name || name, budgetAmount: moneyRound((previous?.budgetAmount || 0) + amount) });
  };
  for (const { id, name, budgetAmount } of works) {
    add(id, isCombinedInstallationWork(name) ? installationWorkName : name, budgetAmount);
  }
  const firstInstallationWork = totals.get(normalized(installationWorkName)) ??
    [...totals.values()].find(work => isInstallationBudgetWork(work.name));
  if (firstInstallationWork) {
    let budgetAmount = 0;
    for (const [key, work] of totals) {
      if (!isInstallationGroupWork(work.name)) continue;
      budgetAmount = moneyRound(budgetAmount + work.budgetAmount);
      totals.delete(key);
    }
    totals.set(normalized(installationWorkName), { id: firstInstallationWork.id, name: installationWorkName, budgetAmount });
  }
  return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export function budgetPeopleWorks(items: BudgetItem[], settings: Partial<Event>): BudgetPeopleWork[] {
  return groupBudgetPeopleWorks(getEffectiveBudgetItems(items, settings).filter(item => item.item_type === 'work').map(item => ({
    id: item.work_item_id || item.id, name: (item.work_item?.name || item.name || 'Работа').trim(),
    budgetAmount: budgetWorkAmountBYN(item, settings),
  })));
}

export const installationCategoryId = 'installation-work-category';

export function accountingWorkOptions(works: BudgetPeopleWork[], customWorks: PeopleWork[], includeCargo: boolean) {
  const options = [...works, ...customWorks.filter(custom => !works.some(work => workNameKey(work.name) === workNameKey(custom.name)))
    .map(work => ({ ...work, budgetAmount: work.budgetAmount ?? 0 }))];
  if (includeCargo && !options.some(work => deliveryCategory(work.name) === 'cargo')) {
    options.push({ id: 'delivery-equipment', name: 'Доставка оборудования', budgetAmount: 0 });
  }
  return options;
}

type WorkReference = Pick<ProjectPerson, 'work_id' | 'work_name'>;

export function accountingWorkGroupId(options: PeopleWork[], reference: WorkReference) {
  const { work_id, work_name } = reference;
  return options.find(work => work.id === work_id || workNameKey(work.name) === workNameKey(work_name || ''))?.id ||
    work_id || work_name || 'legacy';
}

export function accountingWorkOrder(groups: Iterable<[string, { name: string }]>, hasInstallation: boolean, saved?: PeopleWorkOrder) {
  const installation: string[] = [];
  const categories: [string, { name: string }][] = [];
  for (const entry of groups) {
    if (hasInstallation && isInstallationGroupWork(entry[1].name)) installation.push(entry[0]);
    else categories.push(entry);
  }
  categories.sort((a, b) => peopleWorkPriority(a[1].name) - peopleWorkPriority(b[1].name) || a[1].name.localeCompare(b[1].name, 'ru'));
  const category = orderWorkIds([
    ...(hasInstallation ? [installationCategoryId] : []), ...categories.map(([id]) => id),
  ], saved?.categories ?? []);
  const item = orderWorkIds(installation, saved?.installation ?? []);
  return { category, item };
}

export interface AccountingAccrualWorkLayout {
  budgetWorks: (PeopleWork & { is_subcontract?: boolean })[];
  customWorks: PeopleWork[];
  references: WorkReference[];
  order?: PeopleWorkOrder;
}

export function accrualWorkComparator(layout?: AccountingAccrualWorkLayout) {
  const available = accountingWorkOptions(groupBudgetPeopleWorks((layout?.budgetWorks ?? [])
    .map(work => ({ ...work, budgetAmount: 0 }))), layout?.customWorks ?? [], true);
  const hasInstallation = available.some(work => isCombinedInstallationWork(work.name));
  const options = withLoadingWorks(available);
  const groups = new Map(options.map(work => [work.id, work]));
  for (const reference of layout?.references ?? []) {
    const id = accountingWorkGroupId(options, reference);
    if (!groups.has(id)) groups.set(id, { id, name: reference.work_name || 'Ранее добавленные участники', budgetAmount: 0 });
  }
  const saved = layout?.order;
  const { category, item } = accountingWorkOrder(groups, hasInstallation, {
    categories: Array.isArray(saved?.categories) ? saved.categories : [],
    installation: Array.isArray(saved?.installation) ? saved.installation : [],
  });
  const ids = category.flatMap(id => id === installationCategoryId ? item : [id]);
  const ranks = new Map(ids.map((id, index) => [id, index]));
  const byName = new Map(ids.map((id, index) => [workNameKey(groups.get(id)?.name ?? ''), index]));
  const rank = ({ work_id, work_name }: WorkReference) => ranks.get(accountingWorkGroupId(options, { work_id, work_name })) ??
    byName.get(workNameKey(work_name ?? '')) ?? Infinity;
  return (a: WorkReference, b: WorkReference) => {
    const first = rank(a);
    const second = rank(b);
    if (first !== second) return first - second;
    if (first !== Infinity) return 0;
    return peopleWorkPriority(a.work_name ?? '') - peopleWorkPriority(b.work_name ?? '') ||
      (a.work_name ?? '').localeCompare(b.work_name ?? '', 'ru');
  };
}

export function documentPeopleWorks(items: BudgetItem[], budget: Pick<EventBudget, 'id' | 'is_primary' | 'settings'>): BudgetPeopleWork[] {
  return budgetPeopleWorks(items.filter(item => item.budget_id === budget.id || (!item.budget_id && budget.is_primary)), budget.settings);
}

/** Retain division precision so a manually entered total survives recomputation. */
export function rateForWorkAmount(amount: number, hours: string | undefined): string | null {
  const count = Number((hours || '').replace(',', '.'));
  if (!Number.isFinite(amount) || amount < 0 || !Number.isFinite(count) || count <= 0) return null;
  return String(amount / count);
}

export function peopleWorkPriority(name: string): number {
  const order = ['загрузка', 'монтаж', 'демонтаж', 'разгрузка'];
  const index = order.indexOf(normalized(name));
  return index < 0 ? order.length : index;
}

export function orderWorkIds(available: string[], saved: string[]): string[] {
  const remaining = new Set(available);
  return [...saved.filter(id => remaining.delete(id)), ...remaining];
}

export function moveWorkId(visible: string[], saved: string[], source: string, target: string): string[] {
  const from = visible.indexOf(source);
  const to = visible.indexOf(target);
  if (from < 0 || to < 0 || from === to) return saved;
  // Keep the positions of work from estimates that are not currently selected.
  const next = [...visible];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  const visibleIds = new Set(visible);
  let index = 0;
  return [...new Set([...saved, ...visible])].map(id => visibleIds.has(id) ? next[index++] : id);
}
/** Operational jobs have no estimate allowance unless explicitly quoted. */
export function withLoadingWorks(works: BudgetPeopleWork[]): BudgetPeopleWork[] {
  if (works.some(work => isCombinedInstallationWork(work.name))) {
    return [
      ...installationSubworks.map(work => ({ ...work, budgetAmount: 0 })),
      ...works.filter(work => !isInstallationGroupWork(work.name))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    ];
  }
  const result = [...works];
  if (works.some(work => normalized(work.name) === 'монтаж') && !works.some(work => normalized(work.name) === 'загрузка')) result.push({ id: 'operational-loading', name: 'Загрузка', budgetAmount: 0 });
  if (works.some(work => normalized(work.name) === 'демонтаж') && !works.some(work => normalized(work.name) === 'разгрузка')) result.push({ id: 'operational-unloading', name: 'Разгрузка', budgetAmount: 0 });
  return result.sort((a, b) => peopleWorkPriority(a.name) - peopleWorkPriority(b.name) || a.name.localeCompare(b.name, 'ru'));
}
export function copyPeopleToWork(current: ProjectPerson[], source: ProjectPerson[], target: PeopleWork, id: () => string, eventDate = ''): ProjectPerson[] {
  const result = [...current];
  for (const person of source) {
    const exists = result.some(row => (row.work_id === target.id || workNameKey(row.work_name || '') === workNameKey(target.name)) &&
      (!supportsWorkDates(target.name) || !supportsWorkDates(person.work_name || '') || sameWorkDay(row, person, eventDate)) &&
      (person.personnel_id ? row.personnel_id === person.personnel_id : !row.personnel_id && normalized(row.name) === normalized(person.name)));
    if (exists) continue;
    const copy = { ...person, id: id(), work_id: target.id, work_name: target.name };
    delete copy.contract_amount;
    result.push(copy);
  }
  return result;
}
