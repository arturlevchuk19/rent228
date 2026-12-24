import type { ProjectPerson } from './eventProject';
import { workNameKey } from './installationWork';

// Only accounting assignments can exclude a work item from payroll.
export function subcontractMatcher(people: ProjectPerson[]) {
  return (name = '', personId?: string, workId?: string) => {
    const key = workNameKey(name);
    const matches = people.filter(row => (personId === undefined || row.personnel_id === personId) &&
      ((workId && row.work_id === workId) || (key && workNameKey(row.work_name || '') === key)));
    return matches.length > 0 && matches.every(row => row.contract_amount !== undefined);
  };
}
