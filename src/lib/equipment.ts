import { readCatalogRows } from './catalogLookup';
import { cleanupEquipmentPhoto } from './equipmentMedia';
import { parseConsumption, validateConsumptionInput } from './budgetConsumption';
import { supabase } from './supabase';
import { normalizeEquipmentSearch } from './equipmentSearch';

export const EQUIPMENT_UNITS = ['шт.', 'м.', 'комп.', 'ед.', 'чел.', 'л.', 'кг', 'услуга', 'час', 'смена'] as const;
export async function getEquipmentUnits(): Promise<string[]> {
  const { data, error } = await supabase.from('equipment_units').select('name').order('name');
  if (error) throw error;
  return (data ?? []).map(({ name }) => name);
}

export async function addEquipmentUnit(name: string): Promise<void> {
  const unit = name.trim();
  if (!unit) throw new Error('Введите единицу измерения.');

  const { error } = await supabase.from('equipment_units').insert({ name: unit });
  if (error?.code === '23505') throw new Error('Такая единица измерения уже есть.');
  if (error) throw error;
}

export interface EquipmentItem {
  id: string;
  category: string;
  type: string;
  subtype: string;
  name: string;
  search_name?: string;
  note: string;
  attribute: string;
  sku: string;
  unit: string;
  quantity: number;
  rental_price: number;
  purchase_price?: number | null;
  weight_kg?: number | null;
  gross_weight_kg?: number | null;
  width_cm?: number | null;
  height_cm?: number | null;
  length_cm?: number | null;
  unpacked_width_cm?: number | null;
  unpacked_height_cm?: number | null;
  unpacked_length_cm?: number | null;
  units_per_package?: number;
  volume_m3?: number | null;
  photo_path?: string | null;
  multi_day_rate: number;
  power: string;
  peak_power: string;
  object_type: 'physical' | 'virtual';
  rental_type: 'rental' | 'sublease';
  has_composition: boolean;
  is_component: boolean;
  created_at: string;
  updated_at: string;
}

export async function getEquipmentCategories(): Promise<string[]> {
  const { data, error } = await supabase
    .from('categories')
    .select('name')
    .is('event_id', null)
    .eq('hidden_from_equipment_catalog', false)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error) throw error;
  return [...new Set((data ?? []).map((item) => item.name).filter(Boolean))];
}

export interface EquipmentClassification {
  category: string;
  type: string;
  subtype: string;
}

export async function getEquipmentClassifications(): Promise<EquipmentClassification[]> {
  const rows: EquipmentClassification[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from('equipment_classifications')
      .select('category, type, subtype').order('category').order('type').order('subtype')
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

export async function addEquipmentClassification(row: EquipmentClassification): Promise<void> {
  const { error } = await supabase.from('equipment_classifications').insert(row);
  if (error && error.code !== '23505') throw error;
}

export function equipmentTypeOptions(rows: EquipmentClassification[], category?: string): string[] {
  return [...new Set(rows.filter(row => !category || row.category === category).map(row => row.type))]
    .sort((a, b) => a.localeCompare(b, 'ru'));
}

export function equipmentSubtypeOptions(rows: EquipmentClassification[], category?: string, type?: string): string[] {
  return [...new Set(rows.filter(row =>
    (!category || row.category === category) && (!type || row.type === type) && row.subtype
  ).map(row => row.subtype))].sort((a, b) => a.localeCompare(b, 'ru'));
}

export async function addEquipmentCategory(name: string): Promise<void> {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error('Название не может быть пустым');
  }

  const { data: existing, error: existingError } = await supabase
    .from('categories')
    .select('hidden_from_equipment_catalog')
    .eq('name', normalized)
    .is('event_id', null);

  if (existingError) throw existingError;
  if (existing?.some(category => !category.hidden_from_equipment_catalog)) return;
  if (existing?.length) throw new Error('Эта категория закрыта для каталога. Выберите действующую категорию.');

  const { data: lastCategory } = await supabase
    .from('categories')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase
    .from('categories')
    .insert({
      name: normalized,
      description: '',
      sort_order: (lastCategory?.sort_order || 0) + 1
    });

  if (error) throw error;
}

// Возвращает актуальный список категорий после добавления нового значения,
// чтобы обновить справочник без перезагрузки страницы.
export async function addEquipmentCategoryAndGetList(name: string): Promise<string[]> {
  await addEquipmentCategory(name);
  return getEquipmentCategories();
}

export async function getEquipmentItems(): Promise<EquipmentItem[]> {
  const { data, error} = await supabase
    .from('equipment_items')
    .select('*')
    .order('category, type, name');

  if (error) throw error;
  return data || [];
}

export async function getEquipmentPage(options: { offset: number; limit: number; search: string; category: string; type: string; subtype: string; inventory?: boolean; cases?: boolean }) {
  let query = supabase.from('equipment_items').select('*', { count: 'exact' });
  if (options.search.trim()) query = query.ilike('search_name', `%${normalizeEquipmentSearch(options.search).replace(/[\\%_]/g, '\\$&')}%`);
  if (options.category !== 'all') query = query.eq('category', options.category);
  const caseTypes = ['case', 'cases', 'кейс', 'кейсы', 'flightcase'];
  if (options.cases === true) query = query.or(caseTypes.map(type => `type.ilike.${type}`).join(','));
  if (options.cases === false) for (const type of caseTypes) query = query.not('type', 'ilike', type);
  if (options.type !== 'all') query = query.eq('type', options.type);
  if (options.subtype !== 'all') query = query.eq('subtype', options.subtype);
  if (options.inventory) query = query.or('object_type.is.null,object_type.neq.virtual').not('type', 'ilike', '%виртуальн%');
  // Stable order keeps page boundaries intact when a name or category is edited.
  const { data, count, error } = await query.order('created_at', { ascending: false }).order('id').range(options.offset, options.offset + options.limit - 1);
  if (error) throw error;
  return { items: (data || []) as EquipmentItem[], total: count || 0 };
}

function equipmentWriteFields(item: Partial<EquipmentItem>): Partial<EquipmentItem> {
  const fields = { ...item };
  delete fields.volume_m3;
  delete fields.search_name;
  return fields;
}

export async function createEquipmentItem(item: Partial<EquipmentItem>): Promise<EquipmentItem> {
  const { data, error } = await supabase
    .from('equipment_items')
    .insert({
      ...equipmentWriteFields(item),
      power: validateConsumptionInput(item.power || ''),
      peak_power: validateConsumptionInput(item.peak_power ?? item.power ?? ''),
      // Empty SKUs must be NULL so the unique constraint allows multiple items without an article.
      ...(item.sku !== undefined ? { sku: item.sku?.trim() || null } : {}),
      updated_at: new Date().toISOString()
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function updateEquipmentItem(id: string, item: Partial<EquipmentItem>): Promise<EquipmentItem> {
  const { data, error } = await supabase
    .from('equipment_items')
    .update({
      ...equipmentWriteFields(item),
      ...(item.power !== undefined ? { power: validateConsumptionInput(item.power) } : {}),
      ...(item.peak_power !== undefined ? { peak_power: validateConsumptionInput(item.peak_power) } : {}),
      // Empty SKUs must be NULL so the unique constraint allows multiple items without an article.
      ...(item.sku !== undefined ? { sku: item.sku?.trim() || null } : {}),
      updated_at: new Date().toISOString()
    })
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function deleteEquipmentItem(id: string): Promise<void> {
  // First check if equipment is referenced in budget_items
  const { data: budgetItems, error: budgetError } = await supabase
    .from('budget_items')
    .select('id')
    .eq('equipment_id', id)
    .limit(1);

  if (budgetError) throw budgetError;

  if (budgetItems && budgetItems.length > 0) {
    throw new Error('Нельзя удалить оборудование, которое используется в сметах. Сначала удалите или измените связанные позиции в сметах.');
  }

  // Check if equipment is referenced in template_items
  const { data: templateItems, error: templateError } = await supabase
    .from('template_items')
    .select('id')
    .eq('equipment_id', id)
    .limit(1);

  if (templateError) throw templateError;

  if (templateItems && templateItems.length > 0) {
    throw new Error('Нельзя удалить оборудование, которое используется в шаблонах. Сначала удалите или измените связанные позиции в шаблонах.');
  }

  // If no references found, proceed with deletion
  const { data: deleted, error } = await supabase
    .from('equipment_items')
    .delete()
    .eq('id', id)
    .select('photo_path');

  if (error) throw error;
  for (const row of deleted || []) if (row.photo_path) await cleanupEquipmentPhoto(row.photo_path).catch(() => {});
}

export interface EquipmentModification {
  id: string;
  equipment_id: string;
  name: string;
  description: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ModificationComponent {
  id: string;
  modification_id: string;
  component_equipment_id: string;
  quantity: number;
  created_at: string;
  updated_at: string;
  component?: EquipmentItem;
}

export function getModificationsForEquipment(equipmentIds: string[]): Promise<EquipmentModification[]> {
  return readCatalogRows(equipmentIds, (ids, from, to) => supabase
    .from('equipment_modifications')
    .select('*')
    .in('equipment_id', ids)
    .order('sort_order')
    .order('name')
    .order('id')
    .range(from, to));
}

export function getEquipmentModifications(equipmentId: string): Promise<EquipmentModification[]> {
  return getModificationsForEquipment([equipmentId]);
}

export function getComponentsForModifications(modificationIds: string[]): Promise<ModificationComponent[]> {
  return readCatalogRows(modificationIds, async (ids, from, to) => {
    const { data, error } = await supabase
      .from('modification_components')
      .select('*, component:equipment_items!component_equipment_id(*)')
      .in('modification_id', ids)
      .order('created_at')
      .order('id')
      .range(from, to);
    return { data: data as unknown as ModificationComponent[] | null, error };
  });
}

export function getModificationComponents(modificationId: string): Promise<ModificationComponent[]> {
  return getComponentsForModifications([modificationId]);
}

export async function createEquipmentModification(
  equipmentId: string,
  name: string,
  description: string = ''
): Promise<EquipmentModification> {
  const { data, error } = await supabase
    .from('equipment_modifications')
    .insert({
      equipment_id: equipmentId,
      name,
      description,
      sort_order: 0
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function addModificationComponent(
  modificationId: string,
  componentEquipmentId: string,
  quantity: number = 1
): Promise<ModificationComponent> {
  const { data, error } = await supabase
    .from('modification_components')
    .insert({
      modification_id: modificationId,
      component_equipment_id: componentEquipmentId,
      quantity
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function removeModificationComponent(componentId: string): Promise<void> {
  const { error } = await supabase
    .from('modification_components')
    .delete()
    .eq('id', componentId);

  if (error) throw error;
}

export async function deleteEquipmentModification(modificationId: string): Promise<void> {
  const { error } = await supabase
    .from('equipment_modifications')
    .delete()
    .eq('id', modificationId);

  if (error) throw error;
}

export async function importWorkItemsFromCSV(csvText: string): Promise<number> {
  const lines = csvText.split('\n');
  const items: Array<{ name: string; unit: string }> = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const parts: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let j = 0; j < line.length; j++) {
      const char = line[j];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        parts.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    parts.push(current.trim());

    if (parts.length < 2) continue;

    const name = parts[0] || '';
    const unit = parts[1] || 'шт';

    if (!name) continue;

    items.push({ name, unit });
  }

  if (items.length === 0) return 0;

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  // Deduplicate items by name, keeping the last occurrence
  const uniqueItems = new Map<string, { name: string; unit: string }>();
  for (const item of items) {
    uniqueItems.set(item.name, item);
  }

  const itemsWithUser = Array.from(uniqueItems.values()).map(item => ({
    ...item,
    user_id: user.id
  }));

  const { error } = await supabase
    .from('work_items')
    .upsert(itemsWithUser, { onConflict: 'name,user_id', ignoreDuplicates: false });

  if (error) throw error;
  return itemsWithUser.length;
}

export async function importEquipmentFromCSV(csvText: string): Promise<number> {
  const lines = csvText.split('\n');
  const items: Partial<EquipmentItem>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const parts: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let j = 0; j < line.length; j++) {
      const char = line[j];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        parts.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    parts.push(current.trim());

    if (parts.length < 7) continue;

    const category = parts[0] || '';
    const type = parts[1] || '';
    const subtype = parts[2] || '';
    const name = parts[3] || '';
    const note = parts[4] || '';
    const attribute = parts[5] || '';
    const sku = parts[6] || '';
    const quantityStr = parts[7] || '0';
    const rentalPriceStr = parts[8] || '0';
    const power = String(parseConsumption(parts[9]));

    if (!category || !type || !name || !sku) continue;

    const quantity = parseInt(quantityStr) || 0;
    const rental_price = parseFloat(rentalPriceStr.replace(',', '.')) || 0;
    const multi_day_rate = rental_price > 0
      ? (category.trim().toLowerCase() === 'сцена' ? 0.2 : 0.5)
      : 0;

    items.push({
      category,
      type,
      subtype,
      name,
      note,
      attribute,
      sku,
      unit: 'шт.',
      quantity,
      rental_price,
      multi_day_rate,
      power,
      peak_power: power
    });
  }

  if (items.length === 0) return 0;

  const { error } = await supabase
    .from('equipment_items')
    .upsert(items, { onConflict: 'sku', ignoreDuplicates: false });

  if (error) throw error;
  return items.length;
}
