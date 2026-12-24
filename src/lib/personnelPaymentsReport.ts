import { subcontractMatcher } from './subcontract';
import { getEffectiveBudgetItems } from './budgetCoefficientGroups';
import { budgetLineAmount, calcCombinedUnitPrice, ceilCurrencyUnit, roundBudgetPrice, roundBudgetTotalDown } from './budgetPricing';
import { minskInput, minskInstant, sumClaimAmounts } from './employeeClaimMath';
import type { ClaimLine, EmployeeClaim } from './employeeClaims';
import { deliveryCategory, isRoadWork, driverMileagePayout, driverMileageRate, personWorkAmount, personWorkHours, personWorkQuantity, rateForWorkAmount, vehiclePayout } from './eventPeople';
import { journeyDrivers, normalizeProjectDetails, type ProjectPerson } from './eventProject';
import type { EventBudget } from './eventBudgets';
import type { BudgetItem, Event } from './events';
import { accountingWorkLabel, installationWorkName, isCombinedInstallationWork, isInstallationBudgetWork, isInstallationGroupWork, workNameKey } from './installationWork';

type ReportBudget = Pick<EventBudget, 'id' | 'is_primary' | 'settings' | 'budget_personnel_delivery_markup'>;
export interface ReportEvent {
  id: string;
  name: string;
  event_date: string;
  venue?: string | null;
  settings: Partial<Event>;
  details: Record<string, unknown>;
  budgets: ReportBudget[];
  items: BudgetItem[];
}
export type ReportClaim = Pick<EmployeeClaim, 'id' | 'personnel_id' | 'employee_name' | 'event_id' | 'state' | 'lines'> & { date: string; revision?: number };
export interface PersonnelReportData { events: ReportEvent[]; claims: ReportClaim[]; driver_rate?: number }

export interface PayoutRow {
  id: string;
  eventId: string | null;
  date: string;
  personKey: string;
  name: string;
  work: string;
  amount: number;
  hours?: number;
  kilometers?: number;
  ownCar?: boolean;
  driver?: boolean;
  vehicle?: string;
  days?: number;
  warehouse?: boolean;
  warehouseReference?: number;
  workDate?: string;
  rate?: string;
  payment: 'cash' | 'card';
  paid: boolean;
  expense: boolean;
  assignment?: ProjectPerson;
  claimSource?: { id: string; index: number; revision?: number };
  transportSource?: { id: string; driver: number | null };
  tripTotal?: number;
  expenseClaim?: { id: string; index: number; revision?: number; description?: string };
}

export const reportWorkKey = (work: string) => isCombinedInstallationWork(work) ? workNameKey(installationWorkName) : workNameKey(work);
const amount = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function reportWeeks(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const weekday = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  const ranges = [{ start: 1, end: Math.min(days, ((7 - weekday) % 7) + 1) }];
  while (ranges[ranges.length - 1].end < days) {
    const start = ranges[ranges.length - 1].end + 1;
    ranges.push({ start, end: Math.min(start + 6, days) });
  }
  if (ranges.length === 6) {
    ranges[1].start = 1;
    ranges.shift();
  }
  return ranges;
}

function workDay(value?: string) {
  if (!value) return undefined;
  try { return minskInput(minskInstant(value)).slice(0, 10); }
  catch { return undefined; }
}

export function reportBudget(event: ReportEvent) {
  return event.budgets.find(budget => budget.id === event.details.people_budget_id) ??
    event.budgets.find(budget => budget.is_primary) ?? event.budgets[0];
}

export function reportPaymentChannel(event?: ReportEvent): PayoutRow['payment'] {
  const mode = event && (reportBudget(event)?.settings.budget_payment_mode ?? event.settings.budget_payment_mode);
  return mode === 'byn_noncash' ? 'card' : 'cash';
}

export function reportPaymentTotals(rows: Pick<PayoutRow, 'payment' | 'amount'>[]) {
  const cash = sumClaimAmounts(rows.filter(row => row.payment === 'cash').map(row => row.amount));
  const card = sumClaimAmounts(rows.filter(row => row.payment === 'card').map(row => row.amount));
  return { cash, card, total: sumClaimAmounts([cash, card]) };
}

export interface PersonnelReportPayout {
  id: string;
  personnel_id: string;
  date: string;
  channel: PayoutRow['payment'];
  amount: number;
  paid_at: string | null;
}

export function reportPaymentBalance(rows: PayoutRow[], payouts: PersonnelReportPayout[]) {
  const accrued = reportPaymentTotals(rows);
  const paid = reportPaymentTotals([
    ...rows.filter(row => row.paid),
    ...payouts.filter(row => row.paid_at).map(row => ({ payment: row.channel, amount: Number(row.amount) })),
  ]);
  const due = {
    cash: sumClaimAmounts([accrued.cash, -paid.cash]),
    card: sumClaimAmounts([accrued.card, -paid.card]),
    total: sumClaimAmounts([accrued.total, -paid.total]),
  };
  return { accrued, paid, due };
}

function budgetReport(event: ReportEvent, people: ProjectPerson[]) {
  const budget = reportBudget(event);
  const settings = { ...event.settings, ...budget?.settings };
  const exchange = settings.budget_exchange_rate || 3;
  const days = settings.budget_days || 1;
  const items = getEffectiveBudgetItems(event.items.filter(item =>
    budget ? item.budget_id === budget.id || (!item.budget_id && budget.is_primary) : !item.budget_id
  ), settings);
  const isSubcontract = subcontractMatcher(items.filter(item => item.item_type === 'work').map(item => ({
    id: item.work_item_id || item.id, name: item.work_item?.name || item.name || '',
    is_subcontract: item.work_item?.is_subcontract,
  })), people);
  const work = new Map<string, number>();
  let hasPassengerDelivery = false;
  let discountable = 0;
  let fixed = 0;
  let extras = 0;
  for (const item of items) {
    const line = budgetLineAmount(ceilCurrencyUnit(calcCombinedUnitPrice(item, days) * exchange), item.quantity);
    if (item.is_extra) extras += line;
    else if (item.item_type !== 'work' && item.equipment?.category?.trim().toLowerCase() !== 'расходные материалы') discountable += line;
    else fixed += line;
    if (item.item_type === 'work') {
      if (isSubcontract(item.work_item?.name || item.name, undefined, item.work_item_id || item.id)) continue;
      const name = reportWorkKey(item.work_item?.name || item.name || 'Работа');
      if (deliveryCategory(name) === 'passenger') hasPassengerDelivery = true;
      if (isRoadWork(name)) continue;
      work.set(name, roundBudgetPrice((work.get(name) ?? 0) + line));
    }
  }
  const installationKey = reportWorkKey(installationWorkName);
  if ([...work.keys()].some(isInstallationBudgetWork)) {
    for (const [name, value] of work) {
      if (name === installationKey || !isInstallationGroupWork(name)) continue;
      work.set(installationKey, roundBudgetPrice((work.get(installationKey) ?? 0) + value));
      work.delete(name);
    }
  }
  const discount = (settings.discount_enabled ? 1 - amount(settings.discount_percent) / 100 : 1) *
    (settings.discount2_enabled ? 1 - amount(settings.discount2_percent) / 100 : 1);
  const total = roundBudgetTotalDown(roundBudgetPrice(discountable * discount + fixed) + extras);
  return { revenue: items.length ? total : null, work, hasPassengerDelivery, isSubcontract };
}

export function matchesAssignment(line: ClaimLine, assignment: ProjectPerson, personId: string) {
  if (assignment.personnel_id !== personId || reportWorkKey(assignment.work_name || '') !== reportWorkKey(line.work_name || '')) return false;
  if (line.kind === 'trip') return !line.vehicle_id && !!assignment.trip && amount(assignment.trip.kilometers) === amount(line.kilometers);
  if (line.kind !== 'time' || assignment.trip || assignment.days !== undefined) return false;
  if (assignment.starts_at || assignment.ends_at) {
    if (!assignment.starts_at || !assignment.ends_at || !line.starts_at || !line.ends_at) return false;
    try {
      return minskInput(minskInstant(assignment.starts_at)) === minskInput(minskInstant(line.starts_at)) &&
        minskInput(minskInstant(assignment.ends_at)) === minskInput(minskInstant(line.ends_at));
    } catch { return false; }
  }
  return amount(line.minutes) > 0 && Math.abs(personWorkHours(assignment) * 60 - amount(line.minutes)) < 0.01;
}

function splitTrip(row: PayoutRow, ownCar: boolean, ownFuel: boolean, driverRate: number, vehiclePayment: PayoutRow['payment']): PayoutRow[] {
  const driver = { ...row, tripTotal: row.amount, ownCar: undefined, driver: true };
  if ((!ownCar && !ownFuel) || !row.kilometers) return [driver];
  const driving = Math.max(0, Math.min(row.amount, roundBudgetPrice(row.kilometers * driverRate)));
  const expense = sumClaimAmounts([row.amount, -driving]);
  const vehicle: PayoutRow = {
    ...row, tripTotal: row.amount, id: `${row.id}:vehicle`, work: ownCar ? 'Машина' : 'Топливо', amount: expense, expense: true, payment: ownCar ? vehiclePayment : 'cash',
  };
  return expense === 0 ? [driver] : driving === 0 ? [vehicle] : [{ ...driver, amount: driving }, vehicle];
}

export function buildPersonnelReport({ events, claims, driver_rate = driverMileageRate }: PersonnelReportData, range?: { start: number; end: number }, month?: string) {
  const selected = (date: string) => (!month || date.startsWith(month + '-')) &&
    (!range || (+date.slice(8, 10) >= range.start && +date.slice(8, 10) <= range.end));
  const claimsByEvent = new Map<string | null, ReportClaim[]>();
  for (const claim of claims) {
    const list = claimsByEvent.get(claim.event_id) ?? [];
    list.push(claim);
    claimsByEvent.set(claim.event_id, list);
  }
  const claimRows = (claim: ReportClaim, event?: ReportEvent, matchedLines?: Set<number>,
    passengerPayment: PayoutRow['payment'] = 'cash', vehicles = new Map<string, string | undefined>()): PayoutRow[] =>
    claim.lines.flatMap((line, index) => {
      if (line.kind === 'expense' || matchedLines?.has(index)) return [];
      const allowance = line.kind === 'allowance';
      const road = isRoadWork(line.work_name || '');
      const transport = (line.vehicle_id && vehicles.get(line.vehicle_id)) || deliveryCategory(line.work_name || '');
      const passenger = transport === 'passenger' || (!transport && line.own_car);
      const payment = line.kind === 'warehouse' || (allowance && !road) ? 'cash'
        : passenger ? passengerPayment : reportPaymentChannel(event);
      const row: PayoutRow = {
        id: `claim:${claim.id}:${index}`, eventId: claim.event_id, date: event?.event_date ?? (line.kind === 'warehouse' ? workDay(line.starts_at) : undefined) ?? claim.date,
        personKey: claim.personnel_id, name: claim.employee_name,
        work: line.work_name || (line.kind === 'warehouse' ? 'Склад' : 'Расходы'),
        amount: amount(line.amount), payment,
        claimSource: { id: claim.id, index, revision: claim.revision },
        paid: claim.state === 'paid', expense: allowance || road,
        ...(allowance ? { expenseClaim: { id: claim.id, index, revision: claim.revision, description: line.description } } : {}),
        warehouse: line.kind === 'warehouse', workDate: workDay(line.starts_at),
        ...(line.kind === 'warehouse' && line.warehouse_reference_amount != null && amount(line.amount) === 0
          ? { warehouseReference: amount(line.warehouse_reference_amount) } : {}),
        ...(line.kind === 'trip' ? { kilometers: amount(line.kilometers), ownCar: line.own_car, vehicle: line.vehicle_name } : {}),
        ...(line.minutes ? { hours: line.minutes / 60, rate: String(line.rate ?? '') } : {}),
      };
      return line.kind === 'trip' ? splitTrip(row, Boolean(line.own_car), Boolean(line.own_fuel), driver_rate, passenger ? passengerPayment : 'cash') : [row];
    });

  const result = events.filter(event => selected(event.event_date)).map(event => {
    const project = normalizeProjectDetails(event.details);
    const payment = reportPaymentChannel(event);
    const totals = budgetReport(event, project.people);
    const passengerPayment = totals.hasPassengerDelivery ? payment : 'cash';
    const vehicles = new Map(project.transport.flatMap(trip => trip.vehicle_id ? [[trip.vehicle_id, trip.category] as const] : []));
    const related = claimsByEvent.get(event.id) ?? [];
    // Match one claim line to one assignment, prioritizing already-paid claims.
    const matchedPeople = new Set<string>();
    const paidPeople = new Set<string>();
    const matchedLines = new Map<string, Set<number>>();
    const transportDrivers = project.transport.flatMap(trip => journeyDrivers(trip.journey).map((driver, index) => ({
      id: `transport:${trip.id}:${index}`, vehicleId: trip.vehicle_id, driver,
    })));
    const links = new Map<string, PayoutRow['claimSource']>();
    const matchedDrivers = new Set<string>();
    const paidDrivers = new Set<string>();

    for (const claim of [...related].sort((a, b) => Number(b.state === 'paid') - Number(a.state === 'paid'))) {
      claim.lines.forEach((line, index) => {
        if (line.kind === 'time' && totals.isSubcontract(line.work_name, claim.personnel_id)) {
          const indices = matchedLines.get(claim.id) ?? new Set<number>();
          indices.add(index);
          matchedLines.set(claim.id, indices);
          return;
        }
        const transport = line.kind === 'trip' && line.vehicle_id && transportDrivers.find(row =>
          !matchedDrivers.has(row.id) && row.vehicleId === line.vehicle_id &&
          row.driver.id === claim.personnel_id && row.driver.kilometers === amount(line.kilometers));
        const source = { id: claim.id, index, revision: claim.revision };
        if (transport) {
          links.set(transport.id, source);
          matchedDrivers.add(transport.id);
          if (claim.state === 'paid') paidDrivers.add(transport.id);
        } else {
          const person = project.people.find(row => row.contract_amount === undefined && !matchedPeople.has(row.id) && matchesAssignment(line, row, claim.personnel_id));
          if (!person) return;
          links.set(person.id, source);
          matchedPeople.add(person.id);
          if (claim.state === 'paid') paidPeople.add(person.id);
        }
        if (claim.state !== 'paid') {
          const indices = matchedLines.get(claim.id) ?? new Set<number>();
          indices.add(index);
          matchedLines.set(claim.id, indices);
        }
      });
    }
    const rows: PayoutRow[] = project.people.flatMap(person => {
      if (paidPeople.has(person.id) || person.contract_amount !== undefined) return [];
      const work = person.work_name || 'Работа';
      const transport = deliveryCategory(work);
      const passenger = transport === 'passenger' || (!transport && person.trip?.own_car);
      const row: PayoutRow = {
        id: `person:${person.id}`, eventId: event.id, date: event.event_date, personKey: person.personnel_id || person.name,
        name: person.name, work, amount: personWorkAmount(person),
        payment: workNameKey(work) === 'склад' ? 'cash' : passenger ? passengerPayment : payment,
        paid: false, expense: isRoadWork(work), assignment: person, claimSource: links.get(person.id), workDate: workDay(person.starts_at),
        ...(person.trip ? { kilometers: amount(person.trip.kilometers), ownCar: person.trip.own_car } : {
          ...(person.days === undefined ? { hours: personWorkHours(person) } : { days: personWorkQuantity(person) }),
          rate: person.rate,
        }),
      };
      return person.trip ? splitTrip(row, person.trip.own_car, person.trip.own_fuel, driver_rate, passenger ? passengerPayment : 'cash') : [row];
    });
    for (const trip of project.transport) {
      const work = trip.journey?.work_name || 'Доставка';
      const passenger = (trip.category ?? deliveryCategory(work)) === 'passenger';
      const add = (id: string, name: string, cost: number, index: string, details: Pick<PayoutRow, 'vehicle' | 'kilometers' | 'driver' | 'expense'>) => rows.push({
        id: `transport:${trip.id}:${index}`, eventId: event.id, date: event.event_date, personKey: id,
        transportSource: { id: trip.id, driver: index === 'owner' ? null : Number(index) },
        claimSource: links.get(`transport:${trip.id}:${index}`),
        name, work: details.expense ? 'Машина' : work, amount: cost, payment: passenger ? passengerPayment : details.expense ? 'cash' : payment, paid: false, ...details,
      });
      const owner = trip.journey?.owner;
      const vehicleCost = vehiclePayout(trip);
      if (owner || vehicleCost) add(owner?.id || '', owner?.name || trip.vehicle, vehicleCost, 'owner', { expense: true, vehicle: trip.vehicle, kilometers: trip.journey?.kilometers });
      journeyDrivers(trip.journey).forEach((driver, index) => {
        if (paidDrivers.has(`transport:${trip.id}:${index}`)) return;
        add(driver.id, driver.name, driverMileagePayout(driver.kilometers, driver.payout), String(index),
          { expense: false, driver: true, kilometers: driver.kilometers, vehicle: trip.vehicle });
      });
    }
    rows.push(...related.flatMap(claim => claimRows(claim, event, matchedLines.get(claim.id), passengerPayment, vehicles)));
    const metrics = new Map<string, { name: string; budget: number; cost: number }>();
    const installationKey = reportWorkKey(installationWorkName);
    for (const [name, budget] of totals.work) metrics.set(name, { name: name === installationKey ? installationWorkName : name, budget, cost: 0 });
    for (const row of rows.filter(row => !row.expense)) {
      const key = totals.work.has(installationKey) && isInstallationGroupWork(row.work) ? installationKey : reportWorkKey(row.work);
      const metric = metrics.get(key) ?? { name: row.work, budget: 0, cost: 0 };
      metric.cost = sumClaimAmounts([metric.cost, row.amount]);
      metrics.set(key, metric);
    }
    const cost = sumClaimAmounts(rows.map(row => row.amount));
    return { event, rows, metrics: [...metrics.values()], cost, revenue: totals.revenue,
      balance: totals.revenue === null ? null : roundBudgetPrice(totals.revenue - cost) };
  });

  const rows = [...result.flatMap(event => event.rows),
    ...(claimsByEvent.get(null) ?? []).flatMap(claim => claimRows(claim)).filter(row => selected(row.date))];
  return { events: result, rows };
}

export function rateForReportAmount(person: ProjectPerson, value: number) {
  if (person.trip || value > 1_000_000_000) return null;
  return rateForWorkAmount(value, String(personWorkQuantity(person)));
}

function isDelivery(work: string) {
  return Boolean(deliveryCategory(work)) || /^(доставка|машина|водитель)(?:\s|$)/i.test(work.trim());
}

export function paymentCategory(row: PayoutRow) {
  const work = accountingWorkLabel(row.work);
  if (row.driver || (!row.expenseClaim && isDelivery(work))) return 'водитель';
  if (row.expense || workNameKey(work) === 'дорога') return 'Расходы';
  return row.warehouse ? 'Склад' : 'работы';
}

export function eventWorkTotals({ rows, metrics, revenue }: Pick<ReturnType<typeof buildPersonnelReport>['events'][number], 'rows' | 'metrics' | 'revenue'>) {
  const actual = sumClaimAmounts(rows.filter(row => paymentCategory(row) === 'работы').map(row => row.amount));
  const budget = revenue == null ? null : sumClaimAmounts(metrics
    .filter(metric => !isDelivery(metric.name)).map(metric => metric.budget));
  return { actual, budget };
}
