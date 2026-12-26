interface Row {
  budgetItemId: string;
  parentBudgetItemId?: string;
  parentName?: string;
  name: string;
  physicalWithContents?: boolean;
  picked: boolean;
  return_picked: boolean;
}

export function specificationTree<T extends Row>(items: T[], makeHeader: (id: string, child: T) => T | undefined) {
  const byId = new Map(items.map(item => [item.budgetItemId, item]));
  const byName = new Map(items.filter(item => !item.parentBudgetItemId && !item.parentName).map(item => [item.name, item]));
  const children = new Map<T, T[]>();
  const roots = new Set<T>();
  const headers = new Set<T>();
  for (const item of items) {
    const id = item.parentBudgetItemId;
    let parent = id ? byId.get(id) : item.parentName ? byName.get(item.parentName) : undefined;
    if (id && !parent) {
      parent = makeHeader(id, item);
      if (parent) {
        headers.add(parent);
        roots.add(parent);
        byId.set(id, parent);
      }
    }
    if (!parent || parent === item) roots.add(item);
    else {
      const siblings = children.get(parent) ?? [];
      siblings.push(item);
      children.set(parent, siblings);
    }
  }

  const leaves: T[] = [];
  const visited = new Set<T>();
  const ordered: { item: T; root: T; ancestors: string[]; header: boolean; total: number; picked: number; returned: number }[] = [];
  function visit(item: T, root: T, ancestors: string[]) {
    if (visited.has(item)) return;
    visited.add(item);
    const row = { item, root, ancestors, header: headers.has(item), total: 0, picked: 0, returned: 0 };
    ordered.push(row);
    // A real asset still travels with its accessories. Synthetic headings never do.
    if (!row.header && item.physicalWithContents && children.has(item)) {
      leaves.push(item);
      row.total = 1;
      row.picked = Number(item.picked);
      row.returned = Number(item.return_picked);
    }
    for (const child of children.get(item) ?? []) {
      const part = visit(child, root, [...ancestors, item.budgetItemId]);
      if (!part) continue;
      row.total += part.total;
      row.picked += part.picked;
      row.returned += part.returned;
    }
    if (row.total) return row;
    leaves.push(item);
    return { total: 1, picked: Number(item.picked), returned: Number(item.return_picked) };
  }
  for (const root of roots) visit(root, root, []);
  for (const item of items) if (!visited.has(item)) visit(item, item, []);
  return { ordered, leaves };
}
