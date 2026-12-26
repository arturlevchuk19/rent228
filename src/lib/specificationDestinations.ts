import type { Category } from './categories';
import type { Location } from './locations';
import type { BudgetItem } from './events';

export function specificationDestinations(categories: Category[], locations: Location[], items: BudgetItem[]) {
  const placements = new Map<string, Set<string | null>>();
  for (const item of items) {
    if (!item.category_id) continue;
    const ids = placements.get(item.category_id) ?? new Set<string | null>();
    ids.add(item.location_id ?? null);
    placements.set(item.category_id, ids);
  }
  const visible = categories.filter(category => category.description !== '__extra_service__' &&
    (!category.is_template || placements.has(category.id)));
  const options = [{ categoryId: null, locationId: null, label: 'Без категории' }] as {
    categoryId: string | null; locationId: string | null; label: string;
  }[];
  for (const location of [...locations, null]) {
    const locationId = location?.id ?? null;
    const prefix = location ? location.name + ' · ' : '';
    for (const category of visible) {
      const ids = placements.get(category.id);
      if (ids ? !ids.has(locationId) : locationId !== null) continue;
      options.push({ categoryId: category.id, locationId, label: prefix + category.name });
    }
    if (location) options.push({ categoryId: null, locationId, label: prefix + 'Без категории' });
  }
  return options;
}
