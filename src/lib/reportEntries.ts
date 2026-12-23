import { hasWorkAssignment, personWorkQuantity, vehiclePayout, type PeopleDirectoryEntry, type PeopleWork } from './eventPeople';
import { journeyDrivers, type ProjectPerson, type ProjectTransport } from './eventProject';
import { matchesAssignment, type PayoutRow, type ReportEvent, type ReportClaim } from './personnelPaymentsReport';

export function eventChange(event: ReportEvent) {
  const d = event.details;
  return { id: event.id, previous: d, details: {
    ...d, people: [...(d.people ?? []) as ProjectPerson[]], transport: [...(d.transport ?? []) as ProjectTransport[]],
    people_works: d.people_works ?? [],
  } };
}

function uniqueIndex(rows: { id: string }[], id: string) {
  if (rows.filter(row => row.id === id).length !== 1) throw Error('Запись изменилась. Обновите отчёт.');
  return rows.findIndex(row => row.id === id);
}

export function checkClaimOverlap(claims: ReportClaim[], eventId: string, entry: ProjectPerson | ProjectTransport) {
  const overlap = claims.some(c => c.event_id === eventId && c.lines.some(line => {
    if ('personnel_id' in entry) return matchesAssignment(line, entry, c.personnel_id);
    return line.kind === 'trip' && !!line.vehicle_id && line.vehicle_id === entry.vehicle_id &&
      journeyDrivers(entry.journey).some(d => d.id === c.personnel_id && d.kilometers === Number(line.kilometers));
  }));
  if (overlap) throw Error('Совпадающая позиция уже есть в заявке. Откройте её в отчёте.');
}

type AssignmentEdit = { employee?: PeopleDirectoryEntry; work?: PeopleWork; claims?: ReportClaim[] };

export function changeEntry(events: ReportEvent[], row: PayoutRow, target: string, amount: number, description: string, remove: boolean, edit: AssignmentEdit = {}) {
  if (row.paid) throw Error('Заявка уже выплачена.');
  const source = events.find(e => e.id === row.eventId);
  const destination = events.find(e => e.id === target);
  const moving = !remove && target !== (row.eventId ?? '');
  if (moving && !destination) throw Error('Выберите мероприятие.');
  const changes = [];
  if (row.assignment || row.transportSource) {
    if (!source) throw Error('Обновите отчёт.');
    const from = eventChange(source);
    const to = moving && destination ? eventChange(destination) : from;
    changes.push(from);
    if (moving) changes.push(to);
    if (row.assignment) {
      const people = from.details.people;
      const index = uniqueIndex(people, row.assignment.id);
      const entry = people[index];
      if (remove) people.splice(index, 1);
      else {
        const quantity = entry.trip ? Number(entry.trip.kilometers) : personWorkQuantity(entry);
        if (!(quantity > 0)) throw Error('Укажите длительность работы или пробег в мероприятии.');
        const updated = { ...entry, rate: String(amount / quantity) };
        if ((edit.employee || edit.work) && (row.claimSource || entry.trip)) throw Error('Нельзя переназначить связанную позицию.');
        if (edit.employee) {
          updated.personnel_id = edit.employee.id;
          updated.name = edit.employee.full_name;
          updated.group = edit.employee.employment_type === 'freelance' ? 'freelance' : 'team';
        }
        if (edit.work) {
          updated.work_id = edit.work.id;
          updated.work_name = edit.work.name;
        }
        if (moving || edit.employee || edit.work) {
          const work = { id: updated.work_id || updated.id, name: updated.work_name || row.work };
          const others = to.details.people.filter(p => p !== entry);
          if (hasWorkAssignment(others, updated.personnel_id, work, updated, destination?.event_date || source.event_date)) {
            throw Error('Такое назначение уже есть в выбранном мероприятии.');
          }
          checkClaimOverlap(edit.claims ?? [], target, updated);
        }
        if (moving && destination) {
          people.splice(index, 1);
          to.details.people.push(updated);
        } else people[index] = updated;
      }
    } else if (row.transportSource) {
      const { id, driver } = row.transportSource;
      const trips = from.details.transport;
      const index = uniqueIndex(trips, id);
      const trip = trips[index];
      const drivers = journeyDrivers(trip.journey);
      const journey = { work_name: 'Доставка оборудования', ...trip.journey, driver: undefined };
      const owner = driver === null;
      if (!owner && drivers[driver]?.id !== row.personKey) throw Error('Водитель изменился. Обновите отчёт.');
      const selected = owner ? drivers : drivers.map((d, i) => i === driver ? { ...d, payout: amount } : d);
      if (remove || moving) {
        // Only detach the selected payee. Keep other drivers and the vehicle charge intact.
        const rest = drivers.filter((_, i) => i !== driver);
        if (!rest.length && (owner || (!journey.owner && !vehiclePayout(trip)))) trips.splice(index, 1);
        else trips[index] = { ...trip, driver: rest.map(d => d.name).join(', '), journey: {
          ...journey, drivers: rest, ...(owner ? { owner: undefined, owner_payout: 0 } : {}),
        } };
        if (moving) {
          const moved = owner ? [] : [selected[driver]];
          const movedTrip = { ...trip, id: crypto.randomUUID(), driver: moved.map(d => d.name).join(', '),
            journey: { ...journey, drivers: moved, owner: owner ? journey.owner : undefined, owner_payout: owner ? amount : 0 } };
          checkClaimOverlap(edit.claims ?? [], target, movedTrip);
          to.details.transport.push(movedTrip);
        }
      } else trips[index] = { ...trip, journey: { ...journey, drivers: selected, ...(owner ? { owner_payout: amount } : {}) } };
    }
  }
  if (!changes.length && !row.claimSource) throw Error('Не удалось определить источник начисления.');
  return { p_events: changes, p_claim: row.claimSource ? {
    ...row.claimSource, event: target || null, amount, description, remove,
  } : null };
}
