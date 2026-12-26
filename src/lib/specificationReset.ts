type Mark = { picked?: boolean | null; return_picked?: boolean | null };
type Position = Mark & { source_budget_item_id?: string | null; item_type: string };

export function specificationResetWarning(positions: Position[], ...groups: Mark[][]) {
  const hasMarks = [positions, ...groups].some(rows => rows.some(row => row.picked || row.return_picked));
  // Both Main and Extra can contain equipment added outside the estimate.
  const added = positions.filter(row => row.item_type === 'equipment' && !row.source_budget_item_id).length;
  const noun = { one: 'позицию', few: 'позиции', many: 'позиций' }[new Intl.PluralRules('ru').select(added) as 'one' | 'few' | 'many'];
  return [
    added ? `При сбросе вы удалите ${added} ${noun} оборудования, добавленного вручную.` : '',
    hasMarks ? 'В спецификации уже есть отметки сборки или возврата. Отметки на оборудовании могут быть потеряны.' : '',
  ].filter(Boolean);
}
