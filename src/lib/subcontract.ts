import type { ProjectPerson } from './eventProject';
import { workNameKey } from './installationWork';

type Work = { id: string; name: string; is_subcontract?: boolean };

// The catalog is only a fallback for work without an individual assignment.
export function subcontractMatcher(works: Work[], people: ProjectPerson[]) {
  return (name = '', personId?: string, workId?: string) => {
    const key = workNameKey(name);
    const matches = people.filter(row => (personId === undefined || row.personnel_id === personId) &&
      ((workId && row.work_id === workId) || workNameKey(row.work_name || '') === key));
    if (matches.length) return matches.every(row => row.contract_amount !== undefined);
    const catalog = works.filter(work => workNameKey(work.name) === key);
    return catalog.length > 0 && catalog.every(work => work.is_subcontract);
  };
}
