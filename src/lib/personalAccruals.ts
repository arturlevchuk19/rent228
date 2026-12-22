import type { ProjectPerson, ProjectTransport, TransportDriver } from './eventProject';
import { minskInput } from './employeeClaimMath';
import type { EmployeeClaim } from './employeeClaims';
import { buildPersonnelReport } from './personnelPaymentsReport';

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
