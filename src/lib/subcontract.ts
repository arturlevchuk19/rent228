import { workNameKey } from './installationWork';

type Work = { id: string; name: string; is_subcontract?: boolean };

// Assignments can reference a catalog id shared by several estimate lines.
// Keep staff pay when that reference also has an in-house line.
export function subcontractMatcher(works: Work[]) {
  const ids = new Map<string, boolean>();
  const names = new Map<string, boolean>();
  for (const work of works) {
    const name = workNameKey(work.name);
    if (work.id) ids.set(work.id, ids.get(work.id) !== false && !!work.is_subcontract);
    if (name) names.set(name, names.get(name) !== false && !!work.is_subcontract);
  }
  return (name?: string, id?: string) =>
    (id ? ids.get(id) : undefined) ?? names.get(workNameKey(name || '')) ?? false;
}
