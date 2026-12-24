import type { EmployeeClaim } from './employeeClaims';
import { sumClaimAmounts } from './employeeClaimMath';
import { journeyDrivers, type ProjectPerson, type ProjectTransport } from './eventProject';
import { personWorkAmount, transportCost } from './eventPeople';
import { matchesAssignment } from './personnelPaymentsReport';

// Consume a matching assignment only once, just as in the detailed work groups.
export function accountingLines(people: ProjectPerson[], transport: ProjectTransport[], claims: EmployeeClaim[]) {
  const matched = new Set<string>();
  const drivers = transport.flatMap(trip => journeyDrivers(trip.journey).map(driver => ({ trip, driver })));
  return claims.filter(c => c.state === 'approved' || c.state === 'paid').flatMap(claim =>
    claim.lines.flatMap((line, index) => {
      if (line.kind !== 'time' && line.kind !== 'trip') return [];
      const assignedPerson = people.find(p => !matched.has(p.id) && matchesAssignment(line, p, claim.personnel_id));
      const driver = line.kind === 'trip' && line.vehicle_id && drivers.find(({ trip, driver }) =>
        !matched.has(`${trip.id}:driver:${driver.id}`) && trip.vehicle_id === line.vehicle_id &&
        driver.id === claim.personnel_id && driver.kilometers === Number(line.kilometers));
      const assignmentId = assignedPerson?.id ?? (driver ? `${driver.trip.id}:driver:${driver.driver.id}` : undefined);
      if (assignmentId) matched.add(assignmentId);
      return [{ claim, line, index, assignmentId, assignedPerson, driver }];
    }));
}

export function accountingSummary(people: ProjectPerson[], transport: ProjectTransport[], claims: EmployeeClaim[]) {
  const ids = new Set(people.map(p => p.personnel_id || p.id));
  const labor = people.filter(p => !p.trip).map(personWorkAmount);
  const vehicles = [...transport.map(transportCost), ...people.filter(p => p.trip).map(personWorkAmount)];
  for (const row of transport) {
    for (const driver of journeyDrivers(row.journey)) ids.add(driver.id);
    if (row.journey?.owner) ids.add(row.journey.owner.id);
  }
  for (const { claim, line, assignmentId } of accountingLines(people, transport, claims)) {
    if (assignmentId) continue;
    ids.add(claim.personnel_id);
    (line.kind === 'trip' ? vehicles : labor).push(Number(line.amount) || 0);
  }
  const expenses = claims.filter(c => c.state === 'approved' || c.state === 'paid')
    .flatMap(c => c.lines.filter(l => l.kind === 'expense' || l.kind === 'allowance').map(l => Number(l.amount) || 0));
  return {
    staff: sumClaimAmounts(labor), transport: sumClaimAmounts(vehicles), expenses: sumClaimAmounts(expenses),
    total: sumClaimAmounts([...labor, ...vehicles, ...expenses]), peopleCount: ids.size,
    vehicleCount: new Set(transport.map(t => t.vehicle_id || t.id)).size,
  };
}
