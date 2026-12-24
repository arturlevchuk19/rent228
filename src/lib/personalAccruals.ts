import type { ProjectPerson, ProjectTransport, TransportDriver } from './eventProject';
import { minskInput, sumClaimAmounts } from './employeeClaimMath';
import type { EmployeeClaim } from './employeeClaims';
import { accountingWorkLabel } from './installationWork';
import { buildPersonnelReport, paymentCategory, type PayoutRow } from './personnelPaymentsReport';

export type Assignment = { event_id: string; event_date: string; event_name: string; work_name: string; target_id: string } & (
  { kind: 'person'; item: ProjectPerson; part: ProjectPerson } |
  { kind: 'driver'; item: { vehicle: string }; part: TransportDriver } |
  { kind: 'owner'; item: ProjectTransport; part: { id: string; name: string } }
);

// Reassemble only the current employee's roles returned by accounting_my_accruals.
export function personalVenueReport(venues: {
  id: string; name: string; eventDate: string; works: Assignment[]; confirmed: EmployeeClaim[];
}[], driverRate?: number, standalone: EmployeeClaim[] = [], month?: string) {
  const events = venues.map(({ id, name, eventDate, works }) => {
    const people = works.flatMap(row => row.kind === 'person' ? [row.item] : []);
    const trips = new Map<string, ProjectTransport>();
    for (const row of works) {
      if (row.kind === 'person') continue;
      const existing = trips.get(row.target_id);
      const drivers = existing?.journey?.drivers ?? [];
      const trip = row.kind === 'owner' ? row.item : existing ?? {
        id: row.target_id, vehicle: row.item.vehicle, driver: '', notes: '',
      };
      trips.set(row.target_id, {
        ...trip,
        journey: {
          ...trip.journey, work_name: row.work_name || 'Доставка',
          drivers: row.kind === 'driver' ? [...drivers, row.part] : drivers,
        },
      });
    }
    return { id, name, event_date: eventDate, settings: {}, budgets: [], items: [],
      details: { people, transport: [...trips.values()] } };
  });
  const claims = venues.flatMap(venue => venue.confirmed.map(claim => ({ ...claim, date: venue.eventDate })));
  const otherClaims = standalone.filter(claim => !claim.event_id && ['approved', 'paid'].includes(claim.state))
    .map(claim => ({ ...claim, event_id: null, date: minskInput(claim.approved_at ?? claim.submitted_at ?? claim.created_at).slice(0, 10) }));
  const report = buildPersonnelReport({ events, claims: [...claims, ...otherClaims], driver_rate: driverRate });
  const rows = report.rows.filter(row => row.eventId || !month || row.date.startsWith(month + '-'));
  return { ...report, rows };
}

function accrualGroup(row: PayoutRow) {
  const category = paymentCategory(row);
  if (category === 'водитель') return 'Итого доставка';
  if (category === 'Расходы') return 'Итого расходы';
  if (category === 'Склад') return 'Склад';
  // Imported labels can include dates and multiple tasks, e.g. «Сборы+загрузка 18.11».
  const tasks = accountingWorkLabel(row.work).toLowerCase().split(/[^а-яё]+/);
  const technical = tasks.some(task =>
    /^(?:де)?монтаж(?:ные)?$/.test(task) ||
    /^(?:за|раз|по|вы)груз(?:ка|очные|очно)$/.test(task) ||
    ['сборы', 'сбор', 'сборка', 'разбор', 'разборка'].includes(task));
  return technical ? 'Итого работы' : 'Итого сопровождение';
}

export function personalAccrualTotals(rows: PayoutRow[]) {
  const groups = new Map<string, PayoutRow[]>([
    ['Итого работы', []], ['Итого сопровождение', []], ['Итого доставка', []], ['Итого расходы', []],
  ]);
  for (const row of rows) {
    if (!row.amount) continue;
    const label = accrualGroup(row);
    const entries = groups.get(label) ?? [];
    entries.push(row);
    groups.set(label, entries);
  }
  return [...groups].map(([label, entries]) => ({
    label, entries, amount: sumClaimAmounts(entries.map(row => row.amount)),
  }));
}
