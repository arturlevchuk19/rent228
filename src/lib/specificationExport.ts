import { withBudgetUnits } from './specificationUnits';
import { cableDisplayName, cableLengthDisplayName } from './cableNames';
import { connectorDisplayName } from './connectorNames';
import { budgetSpecificationPreview, specificationIsEditable, getSpecificationDifferences, isBudgetSpecificationItem } from './specificationServices';
import { createSpecificationCatalog, loadSpecificationContents } from './specificationContents';
import { getBudgetItems, type BudgetItem } from './events';
import { getBudgetEvent } from './eventBudgets';
import type { EquipmentComposition } from './equipmentCompositions';
import type { ModificationComponent } from './equipment';
import { getCategories, getCategoriesForEvent } from './categories';
import { getLocationsForEvent } from './locations';
import { isStageRailing } from './stageRailing';
import { ensureWarehouseSpecificationSnapshot, getSpecificationBudgetItems, getCables, getConnectors, getOtherItems } from './warehouseSpecification';

export interface SpecificationRow {
  group: string; name: string; sku: string; quantity: number; unit: string; notes: string;
}
export function buildSpecificationEquipmentRows(items: BudgetItem[], compositions: Map<string, EquipmentComposition[]>, modifications: Map<string, ModificationComponent[]>, categoryNames: Map<string, string>, locationNames: Map<string, string>, extraCategoryIds = new Set<string>()): SpecificationRow[] {
  const excluded = new Set(items.flatMap(item => item.excluded_child_keys || []));
  const rows: SpecificationRow[] = [];
  const add = (item: BudgetItem, key: string, name: string, sku: string, quantity: number, category: string, parent?: BudgetItem, unit = 'шт.') => {
    if (excluded.has(key) || quantity <= 0) return;
    const locationId = item.location_id || parent?.location_id;
    const location = (locationId && locationNames.get(locationId)) || item.location?.name || parent?.location?.name || '';
    const categoryId = item.category_id || parent?.category_id;
    rows.push({ group: [(item.is_extra && !item.source_budget_item_id) || (parent?.is_extra && !parent.source_budget_item_id) ? 'Добор' : '', location, (categoryId && categoryNames.get(categoryId)) || category || 'Прочее'].filter(Boolean).join(' / '), name, sku, quantity, unit, notes: item.notes || '' });
  };
  for (const item of items) {
    if (item.item_type === 'work') {
      if (item.quantity > 0 && item.category_id && extraCategoryIds.has(item.category_id)) { const before = rows.length; add(item, item.id, item.name || item.work_item?.name || 'Позиция', '', item.quantity, categoryNames.get(item.category_id) || 'Прочее'); rows.length > before && (rows[rows.length - 1].unit = item.unit || item.work_item?.unit || 'усл.'); }
      continue;
    }
    const parent = item.parent_budget_item_id ? items.find(row => row.id === item.parent_budget_item_id) : undefined;
    if (item.parent_budget_item_id) { add(item, item.id, item.name || 'Кейс', item.sku || '', item.quantity, parent?.equipment?.category || 'Видеооборудование', parent); continue; }
    const name = item.equipment?.name || item.name || 'Без названия';
    const railing = isStageRailing(name, item.equipment?.sku || item.sku) || isStageRailing(item.name, item.sku);
    if (!railing && item.equipment?.object_type === 'physical' && item.equipment.has_composition) {
      add(item, item.id, name, item.equipment.sku || item.sku || '', item.quantity, item.equipment.category || 'Прочее', undefined, item.unit || item.equipment.unit || 'шт.');
      for (const part of item.equipment_id ? compositions.get(item.equipment_id) || [] : []) {
        add(item, `${item.id}-comp-${part.id}${part.child_id ? `-${part.child_id}` : ''}`, part.child_name || 'Без названия', part.child_sku || '', item.quantity * part.quantity, part.child_category, undefined, part.child_unit || 'шт.');
      }
      continue;
    }
    const lower = name.toLowerCase();
    const fixedVirtual = ['светодиодный экран','сценический подиум','ступенька из сценических подиумов','тотем'].some(value => lower.includes(value)) || /п-образная (фермовая )?конструкция/.test(lower);
    if (item.equipment?.object_type === 'virtual' && !fixedVirtual && !railing) {
      const parts = item.equipment_id ? compositions.get(item.equipment_id) || [] : [];
      const mods = item.modification_id ? modifications.get(item.modification_id) || [] : [];
      if (parts.length || mods.length) {
        for (const part of parts) add(item, `${item.id}-comp-${part.id}${part.child_id ? `-${part.child_id}` : ''}`, part.child_name || 'Без названия', part.child_sku || '', item.quantity * part.quantity, part.child_category, undefined, part.child_unit || 'шт.');
        for (const part of mods) add(item, `${item.id}-mod-${part.id}${part.component_equipment_id ? `-${part.component_equipment_id}` : ''}`, part.component?.name || 'Без названия', part.component?.sku || '', item.quantity * part.quantity, part.component?.category || 'Прочее', undefined, part.component?.unit || 'шт.');
        continue;
      }
    }
    const podium = lower.includes('сценический подиум') || lower.includes('ступенька из сценических подиумов');
    add(item, item.id, podium || railing ? item.name || name : name, item.equipment?.sku || item.sku || '', item.quantity, item.equipment?.category || 'Прочее', undefined, item.unit || item.equipment?.unit || 'шт.');
  }
  return rows;
}

export async function loadSpecificationExport(eventId: string, budgetId: string, initialize: boolean) {
  const currentEvent = await getBudgetEvent(eventId, budgetId);
  const frozen = specificationIsEditable(currentEvent.status);
  if (initialize && frozen) await ensureWarehouseSpecificationSnapshot(eventId, budgetId);
  const [event, savedItems, cables, connectors, others, globalCategories, categories, locations, liveItems] = await Promise.all([
    getBudgetEvent(eventId, budgetId), getSpecificationBudgetItems(eventId, budgetId), getCables(eventId, budgetId), getConnectors(eventId, budgetId), getOtherItems(eventId, budgetId), getCategories(), getCategoriesForEvent(eventId, budgetId), getLocationsForEvent(eventId, budgetId), getBudgetItems(eventId, budgetId)
  ]);
  const items = withBudgetUnits(frozen ? savedItems : budgetSpecificationPreview(liveItems), liveItems);
  // Use the same content-aware comparison as the specification screen: a kit
  // replaced by equivalent components must not produce a false warning.
  const extraCategoryIds = new Set([...globalCategories, ...categories].filter(row => row.description === '__extra_service__').map(row => row.id));
  const catalog = createSpecificationCatalog();
  const contents = frozen ? await loadSpecificationContents(liveItems, items, catalog) : undefined;
  const differences = frozen ? getSpecificationDifferences(
    liveItems.filter(item => isBudgetSpecificationItem(item, extraCategoryIds)),
    items.filter(item => isBudgetSpecificationItem(item, extraCategoryIds)),
    contents,
  ) : [];
  const equipmentIds = [...new Set(items.filter(item => !item.parent_budget_item_id && (item.equipment?.object_type === 'virtual' || (item.equipment?.object_type === 'physical' && item.equipment.has_composition)) && item.equipment_id).map(item => item.equipment_id!))];
  const modificationIds = [...new Set(items.flatMap(item => item.modification_id ? [item.modification_id] : []))];
  const [compositions, modifications] = await Promise.all([
    catalog.compositions(equipmentIds),
    catalog.modificationComponents(modificationIds),
  ]);
  // Match the budget's location/category order before expanding virtual equipment.
  // Item sort_order only orders positions within a category, not categories themselves.
  const categoryOrder = new Map([...globalCategories, ...categories].map((category, index) => [category.id, index]));
  const locationOrder = new Map(locations.map((location, index) => [location.id, index]));
  const itemsById = new Map(items.map(item => [item.id, item]));
  const groupItem = (item: BudgetItem) => item.parent_budget_item_id ? itemsById.get(item.parent_budget_item_id) || item : item;
  const rank = (order: Map<string, number>, id?: string | null) => order.get(id || '') ?? Number.MAX_SAFE_INTEGER;
  const orderedItems = [...items].sort((a, b) => {
    const parentA = groupItem(a), parentB = groupItem(b);
    return rank(locationOrder, a.location_id || parentA.location_id) - rank(locationOrder, b.location_id || parentB.location_id)
      || rank(categoryOrder, a.category_id || parentA.category_id) - rank(categoryOrder, b.category_id || parentB.category_id)
      || (parentA.sort_order || 0) - (parentB.sort_order || 0)
      || new Date(parentA.created_at || 0).getTime() - new Date(parentB.created_at || 0).getTime();
  });
  const rows = buildSpecificationEquipmentRows(orderedItems, compositions, modifications, new Map([...globalCategories, ...categories].map(row => [row.id, row.name])), new Map(locations.map(row => [row.id, row.name])), new Set([...globalCategories, ...categories].filter(row => row.description === '__extra_service__').map(row => row.id)));

  const accessories = new Map<string, SpecificationRow>();
  const add = (group: string, name: string, quantity: number, notes: string) => {
    if (quantity <= 0) return;
    const key = JSON.stringify([group, name]); const previous = accessories.get(key);
    if (previous) { previous.quantity += quantity; if (notes && !previous.notes.split('\n').includes(notes)) previous.notes = [previous.notes, notes].filter(Boolean).join('\n'); }
    else accessories.set(key, { group, name, quantity, notes, unit: 'шт.', sku: '' });
  };
  cables.forEach(row => add(`Кабели / ${cableDisplayName(row.cable_type)}`, cableLengthDisplayName(row.cable_type, row.cable_length), row.quantity, row.notes));
  connectors.forEach(row => {
    const [category, ...legacyName] = row.connector_type.split('::');
    add(`Коннекторы / ${category}`, connectorDisplayName(row.connector_item || legacyName.join('::') || row.connector_type), row.quantity, row.notes);
  });
  others.forEach(row => add(`Прочее / ${row.category}`, row.item_type, row.quantity, row.notes));
  return { event, rows: [...rows, ...accessories.values()], differences };
}
