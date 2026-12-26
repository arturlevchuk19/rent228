import { SerialAssetsPanel } from './SerialAssetsPanel';
import { isCaseType } from '../lib/serializedInventory';
import { parseConsumption } from '../lib/budgetConsumption';
import { useAuth } from '../contexts/authContext';
import { canAccess } from '../lib/roles';
import { useState, useEffect } from 'react';
import { X, Package, Plus, Trash2, Settings, ChevronDown, ChevronRight } from 'lucide-react';
import {
  EquipmentItem,
  EquipmentModification,
  ModificationComponent,
  getEquipmentModifications,
  getModificationComponents,
  createEquipmentModification,
  addModificationComponent,
  removeModificationComponent,
  deleteEquipmentModification
} from '../lib/equipment';
import {
  getEquipmentCompositions,
  addEquipmentComposition,
  deleteEquipmentComposition,
  EquipmentComposition
} from '../lib/equipmentCompositions';
import { EquipmentSelector } from './EquipmentSelector';

interface EquipmentDetailsProps {
  item: EquipmentItem;
  onClose: () => void;
}

type Tab = 'details' | 'composition' | 'modifications' | 'serials';

export function EquipmentDetails({ item, onClose }: EquipmentDetailsProps) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<Tab>(()=>isCaseType(item.type)?'serials':'details');
  const [compositions, setCompositions] = useState<EquipmentComposition[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAddComposition, setShowAddComposition] = useState(false);

  const [modifications, setModifications] = useState<EquipmentModification[]>([]);
  const [expandedModificationId, setExpandedModificationId] = useState<string | null>(null);
  const [modificationComponents, setModificationComponents] = useState<Record<string, ModificationComponent[]>>({});
  const [showAddModification, setShowAddModification] = useState(false);
  const [newModificationName, setNewModificationName] = useState('');
  const [newModificationDescription, setNewModificationDescription] = useState('');
  const [showAddComponentForMod, setShowAddComponentForMod] = useState<string | null>(null);

  useEffect(() => {
    loadCompositions();
    loadModifications();
  }, [item.id]);

  const loadCompositions = async () => {
    try {
      const data = await getEquipmentCompositions(item.id);
      setCompositions(data);
    } catch (error) {
      console.error('Error loading compositions:', error);
    }
  };

  const handleAddComposition = async (equipment: EquipmentItem, quantity: number) => {
    try {
      setLoading(true);
      await addEquipmentComposition(item.id, equipment.id, quantity);
      await loadCompositions();
      setShowAddComposition(false);
    } catch (error) {
      console.error('Error adding composition:', error);
      alert('Ошибка при добавлении элемента');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteComposition = async (compositionId: string) => {
    if (!confirm('Удалить этот элемент из состава?')) return;

    try {
      await deleteEquipmentComposition(compositionId);
      await loadCompositions();
    } catch (error) {
      console.error('Error deleting composition:', error);
      alert('Ошибка при удалении');
    }
  };

  const loadModifications = async () => {
    try {
      const mods = await getEquipmentModifications(item.id);
      setModifications(mods);
    } catch (error) {
      console.error('Error loading modifications:', error);
    }
  };

  const loadModificationComponents = async (modificationId: string) => {
    try {
      const components = await getModificationComponents(modificationId);
      setModificationComponents(prev => ({
        ...prev,
        [modificationId]: components
      }));
    } catch (error) {
      console.error('Error loading modification components:', error);
    }
  };

  const handleToggleModification = async (modificationId: string) => {
    if (expandedModificationId === modificationId) {
      setExpandedModificationId(null);
    } else {
      setExpandedModificationId(modificationId);
      if (!modificationComponents[modificationId]) {
        await loadModificationComponents(modificationId);
      }
    }
  };

  const handleAddModification = async () => {
    if (!newModificationName.trim()) {
      alert('Введите название модификации');
      return;
    }

    try {
      setLoading(true);
      await createEquipmentModification(item.id, newModificationName, newModificationDescription);
      await loadModifications();
      setShowAddModification(false);
      setNewModificationName('');
      setNewModificationDescription('');
    } catch (error) {
      console.error('Error creating modification:', error);
      alert('Ошибка при создании модификации');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteModification = async (modificationId: string) => {
    if (!confirm('Удалить эту модификацию? Все её компоненты также будут удалены.')) return;

    try {
      await deleteEquipmentModification(modificationId);
      await loadModifications();
      if (expandedModificationId === modificationId) {
        setExpandedModificationId(null);
      }
      const newComponents = { ...modificationComponents };
      delete newComponents[modificationId];
      setModificationComponents(newComponents);
    } catch (error) {
      console.error('Error deleting modification:', error);
      alert('Ошибка при удалении модификации');
    }
  };

  const handleAddModificationComponent = async (equipment: EquipmentItem, quantity: number) => {
    if (!showAddComponentForMod) return;

    if (equipment.id === item.id) {
      alert('Нельзя добавить оборудование в свою же модификацию');
      return;
    }

    try {
      setLoading(true);
      await addModificationComponent(showAddComponentForMod, equipment.id, quantity);
      await loadModificationComponents(showAddComponentForMod);
      setShowAddComponentForMod(null);
    } catch (error) {
      console.error('Error adding modification component:', error);
      alert('Ошибка при добавлении компонента');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteModificationComponent = async (componentId: string, modificationId: string) => {
    if (!confirm('Удалить этот компонент из модификации?')) return;

    try {
      await removeModificationComponent(componentId);
      await loadModificationComponents(modificationId);
    } catch (error) {
      console.error('Error deleting modification component:', error);
      alert('Ошибка при удалении компонента');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-2 sm:p-4 z-50">
      <div className="bg-gray-900 rounded-2xl border border-gray-700 w-full max-w-4xl max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] overflow-hidden flex flex-col [overflow-wrap:anywhere]">
        <div className="shrink-0 relative z-10 bg-gray-900 border-b border-gray-800 px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <Package className="w-6 h-6 shrink-0 text-accent-500" />
            <div>
              <h2 className="text-base sm:text-xl font-bold text-white">{item.name}</h2>
              <p className="text-sm text-gray-400">{item.sku}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Закрыть информацию об оборудовании" className="shrink-0 min-h-11 min-w-11 inline-flex items-center justify-center p-2 text-gray-400 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="shrink-0 border-b border-gray-800">
          <div className="grid grid-cols-4 px-1 sm:px-6">
            <button
              onClick={() => setActiveTab('details')}
              aria-pressed={activeTab === 'details'}
              className={`min-w-0 px-1 sm:px-4 py-3 text-xs sm:text-base font-medium transition-colors relative ${
                activeTab === 'details'
                  ? 'text-accent-400'
                  : 'text-gray-400 hover:text-gray-300'
              }`}
            >
              Детали
              {activeTab === 'details' && (
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent-400"></div>
              )}
            </button>
            <button
              onClick={() => setActiveTab('composition')}
              aria-pressed={activeTab === 'composition'}
              className={`min-w-0 px-1 sm:px-4 py-3 text-xs sm:text-base font-medium transition-colors relative ${
                activeTab === 'composition'
                  ? 'text-accent-400'
                  : 'text-gray-400 hover:text-gray-300'
              }`}
            >
              Содержимое
              {compositions.length > 0 && (
                <span className="ml-1 inline-block px-1.5 py-0.5 bg-accent-500 text-gray-950 text-xs rounded-full">
                  {compositions.length}
                </span>
              )}
              {activeTab === 'composition' && (
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent-400"></div>
              )}
            </button>
            <button
              onClick={() => setActiveTab('modifications')}
              aria-pressed={activeTab === 'modifications'}
              className={`min-w-0 px-1 sm:px-4 py-3 text-xs sm:text-base font-medium transition-colors relative ${
                activeTab === 'modifications'
                  ? 'text-accent-400'
                  : 'text-gray-400 hover:text-gray-300'
              }`}
            >
              Модификации
              {modifications.length > 0 && (
                <span className="ml-1 inline-block px-1.5 py-0.5 bg-accent-500 text-gray-950 text-xs rounded-full">
                  {modifications.length}
                </span>
              )}
              {activeTab === 'modifications' && (
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent-400"></div>
              )}
            </button>
            <button type="button" onClick={()=>setActiveTab('serials')} aria-pressed={activeTab === 'serials'}
              className={`relative min-w-0 px-1 py-3 text-xs sm:text-base font-medium ${activeTab === 'serials' ? 'text-accent-400 border-b-2 border-accent-400' : 'text-gray-400 hover:text-gray-300'}`}>
              {isCaseType(item.type) ? 'Кейсы / QR' : 'Серийные номера'}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
          {activeTab === 'serials' && <SerialAssetsPanel item={item} editable={canAccess(user,'equipment',2)}/>}

          {activeTab === 'details' && (
            <div className="space-y-6">
              <div className="grid min-w-0 grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Категория
                  </label>
                  <div className="text-white">{item.category}</div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Тип
                  </label>
                  <div className="text-white">{item.type}</div>
                </div>
                {item.subtype && (
                  <div>
                    <label className="block text-sm font-medium text-gray-400 mb-1">
                      Подтип
                    </label>
                    <div className="text-white">{item.subtype}</div>
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Количество
                  </label>
                  <div className="text-gray-100 font-semibold tabular-nums">{item.quantity} {item.unit}</div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Цена аренды
                  </label>
                  <div className="text-white">
                    {item.rental_price > 0 ? `$${item.rental_price}` : '-'}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Номинальное потребление (кВт)
                  </label>
                  <div className="text-white">{parseConsumption(item.power)}</div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Пиковое потребление (кВт)
                  </label>
                  <div className="text-white">{parseConsumption(item.peak_power ?? item.power)}</div>
                </div>
                <div>
                  <div className="mb-1 text-sm font-medium text-gray-400">Вес (Нетто), кг</div>
                  <div className="text-white">{item.weight_kg ?? '—'}</div>
                </div>
                <div>
                  <div className="mb-1 text-sm font-medium text-gray-400">Вес (Брутто), кг</div>
                  <div className="text-white">{item.gross_weight_kg ?? '—'}</div>
                </div>
                {[
                  { label: 'Габариты без упаковки', values: [item.unpacked_width_cm, item.unpacked_height_cm, item.unpacked_length_cm] },
                  { label: 'Габариты с упаковкой', values: [item.width_cm, item.height_cm, item.length_cm] },
                ].map(({ label, values }) => (
                  <div key={label}>
                    <div className="mb-1 text-sm font-medium text-gray-400">{label} (Ш×В×Д), см</div>
                    <div className="text-white">{values.some(value => value != null) ? values.map(value => value ?? '—').join(' × ') : '—'}</div>
                  </div>
                ))}
                <div>
                  <div className="mb-1 text-sm font-medium text-gray-400">Количество элементов в упаковке</div>
                  <div className="text-white">{item.units_per_package ?? 1}</div>
                </div>
                <div>
                  <div className="mb-1 text-sm font-medium text-gray-400">Объём одного элемента, м³</div>
                  <div className="text-white">{item.volume_m3 ?? '—'}</div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Тип объекта
                  </label>
                  <div className="text-white">
                    {item.object_type === 'physical' ? 'Физическое' : 'Виртуальная комбинация'}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Тип аренды
                  </label>
                  <div className="text-white">
                    {item.rental_type === 'rental' ? 'Аренда' : 'Субаренда'}
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Имеет содержимое
                  </label>
                  <div className="text-white">
                    {item.has_composition ? 'Да' : 'Нет'}
                  </div>
                </div>
              </div>
              {item.note && (
                <div>
                  <label className="block text-sm font-medium text-gray-400 mb-1">
                    Примечание
                  </label>
                  <div className="whitespace-pre-wrap text-white bg-gray-800 p-3 sm:p-4 rounded-lg">{item.note}</div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'composition' && (
            <div className="space-y-4">
              {item.has_composition ? (
                <>
                  <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-gray-400 text-sm">
                      Элементы, входящие в состав этого оборудования
                    </p>
                    <button disabled={!canAccess(user, 'equipment', 2)}
                      onClick={() => setShowAddComposition(true)}
                      className="flex items-center gap-2 min-h-11 px-4 py-2.5 bg-accent-500 hover:bg-accent-400 text-gray-950 rounded-lg transition-colors text-sm"
                    >
                      <Plus className="w-4 h-4" />
                      Добавить элемент
                    </button>
                  </div>

                  {showAddComposition && (
                    <EquipmentSelector
                      onSelect={handleAddComposition}
                      onClose={() => setShowAddComposition(false)}
                      selectedIds={[item.id, ...compositions.map(c => c.child_id)]}
                      showModifications={false}
                    />
                  )}

                  {compositions.length === 0 ? (
                    <div className="text-center py-12 text-gray-500">
                      <Package className="w-12 h-12 mx-auto mb-3 opacity-50" />
                      <p>Содержимое пока не добавлено</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {compositions.map(comp => (
                        <div
                          key={comp.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4 bg-gray-800 border border-gray-700 rounded-lg hover:border-gray-600 transition-colors"
                        >
                          <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                              <div className="text-gray-400 font-mono text-sm">{comp.child_sku}</div>
                              <div className="text-white font-medium">{comp.child_name}</div>
                            </div>
                            <div className="text-sm text-gray-400 mt-1">
                              {comp.child_category} / {comp.child_type}
                            </div>
                          </div>
                          <div className="flex items-center gap-4">
                            <div className="text-right">
                              <div className="text-sm text-gray-400">Количество</div>
                              <div className="text-gray-100 font-semibold tabular-nums">{comp.quantity}</div>
                            </div>
                            <button disabled={!canAccess(user, 'equipment', 3)}
                              onClick={() => handleDeleteComposition(comp.id)}
                              className="min-h-11 min-w-11 inline-flex items-center justify-center p-2 text-red-400 hover:bg-red-900/30 rounded transition-colors"
                              title="Удалить"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="text-center py-12 text-gray-500">
                  <Package className="w-12 h-12 mx-auto mb-3 opacity-50" />
                  <p>Это оборудование не может иметь содержимого</p>
                  <p className="text-sm mt-2">
                    Включите опцию "Может иметь содержимое" при редактировании
                  </p>
                </div>
              )}
            </div>
          )}

          {activeTab === 'modifications' && (
            <div className="space-y-4">
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-gray-400 text-sm">
                  Создавайте предустановленные конфигурации оборудования с компонентами
                </p>
                <button disabled={!canAccess(user, 'equipment', 2)}
                  onClick={() => setShowAddModification(true)}
                  className="flex items-center gap-2 min-h-11 px-4 py-2.5 bg-accent-500 hover:bg-accent-400 text-gray-950 rounded-lg transition-colors text-sm"
                >
                  <Plus className="w-4 h-4" />
                  Добавить модификацию
                </button>
              </div>

              {showAddModification && (
                <div className="bg-gray-800 border border-gray-700 rounded-lg p-4">
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Название модификации
                      </label>
                      <input disabled={!canAccess(user, 'equipment', 2)}
                        type="text"
                        value={newModificationName}
                        onChange={(e) => setNewModificationName(e.target.value)}
                        placeholder="Например: Базовая, Расширенная, Премиум"
                        className="w-full min-w-0 px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Описание (необязательно)
                      </label>
                      <textarea disabled={!canAccess(user, 'equipment', 2)}
                        value={newModificationDescription}
                        onChange={(e) => setNewModificationDescription(e.target.value)}
                        placeholder="Краткое описание модификации"
                        rows={2}
                        className="w-full min-w-0 px-3 py-2 bg-gray-900 border border-gray-700 rounded text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 mt-4">
                    <button disabled={!canAccess(user, 'equipment', 2)}
                      onClick={() => {
                        setShowAddModification(false);
                        setNewModificationName('');
                        setNewModificationDescription('');
                      }}
                      className="px-4 py-2 text-gray-400 hover:text-white transition-colors"
                    >
                      Отмена
                    </button>
                    <button
                      onClick={handleAddModification}
                      disabled={(loading || !newModificationName.trim()) || !canAccess(user, 'equipment', 2)}
                      className="min-h-11 px-4 py-2.5 bg-accent-500 hover:bg-accent-400 text-gray-950 rounded transition-colors disabled:opacity-50"
                    >
                      {loading ? 'Создание…' : 'Создать'}
                    </button>
                  </div>
                </div>
              )}

              {modifications.length === 0 ? (
                <div className="text-center py-12 text-gray-500">
                  <Settings className="w-12 h-12 mx-auto mb-3 opacity-50" />
                  <p>Модификации пока не созданы</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {modifications.map(mod => {
                    const components = modificationComponents[mod.id] || [];
                    const isExpanded = expandedModificationId === mod.id;

                    return (
                      <div
                        key={mod.id}
                        className="bg-gray-800 border border-gray-700 rounded-lg overflow-hidden"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
                          <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-start gap-2 sm:flex sm:items-center sm:gap-3">
                            <button
                              onClick={() => handleToggleModification(mod.id)}
                              className="text-gray-400 hover:text-accent-400 transition-colors"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-5 h-5" />
                              ) : (
                                <ChevronRight className="w-5 h-5" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                                <Settings className="w-5 h-5 shrink-0 text-accent-400" />
                                <div>
                                  <div className="text-white font-medium">{mod.name}</div>
                                  {mod.description && (
                                    <div className="text-sm text-gray-400 mt-0.5">{mod.description}</div>
                                  )}
                                </div>
                              </div>
                            </div>
                            {components.length > 0 && (
                              <span className="col-start-2 w-fit px-3 py-1 bg-accent-600/20 text-accent-400 text-xs rounded-full">
                                {components.length} компонентов
                              </span>
                            )}
                          </div>
                          <button disabled={!canAccess(user, 'equipment', 3)}
                            onClick={() => handleDeleteModification(mod.id)}
                            className="min-h-11 min-w-11 inline-flex items-center justify-center p-2 text-red-400 hover:bg-red-900/30 rounded transition-colors ml-2"
                            title="Удалить модификацию"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-gray-700 p-4 bg-gray-850">
                            <div className="space-y-3">
                              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <h4 className="text-sm font-medium text-gray-300">Компоненты модификации</h4>
                                <button disabled={!canAccess(user, 'equipment', 2)}
                                  onClick={() => setShowAddComponentForMod(mod.id)}
                                  className="flex items-center gap-2 min-h-11 px-3 py-2.5 bg-accent-500 hover:bg-accent-400 text-gray-950 rounded text-xs transition-colors"
                                >
                                  <Plus className="w-3 h-3" />
                                  Добавить компонент
                                </button>
                              </div>

                              {showAddComponentForMod === mod.id && (
                                <EquipmentSelector
                                  onSelect={handleAddModificationComponent}
                                  onClose={() => setShowAddComponentForMod(null)}
                                  selectedIds={[item.id, ...components.map(c => c.component_equipment_id)]}
                                  showModifications={false}
                                />
                              )}

                              {components.length === 0 ? (
                                <div className="text-center py-6 text-gray-500 text-sm">
                                  <Package className="w-8 h-8 mx-auto mb-2 opacity-50" />
                                  <p>Компоненты не добавлены</p>
                                </div>
                              ) : (
                                <div className="space-y-2">
                                  {components.map(comp => (
                                    <div
                                      key={comp.id}
                                      className="flex flex-wrap items-center justify-between gap-3 p-3 bg-gray-900 border border-gray-700 rounded hover:border-gray-600 transition-colors"
                                    >
                                      <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                          <div className="text-gray-400 font-mono text-xs">{comp.component?.sku}</div>
                                          <div className="text-white text-sm font-medium">{comp.component?.name}</div>
                                        </div>
                                        <div className="text-xs text-gray-400 mt-1">
                                          {comp.component?.category} / {comp.component?.type}
                                        </div>
                                      </div>
                                      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                                        <div className="text-right">
                                          <div className="text-xs text-gray-400">Количество</div>
                                          <div className="text-gray-100 font-semibold tabular-nums text-sm">{comp.quantity}</div>
                                        </div>
                                        <button disabled={!canAccess(user, 'equipment', 3)}
                                          onClick={() => handleDeleteModificationComponent(comp.id, mod.id)}
                                          className="inline-flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center p-2 text-red-400 hover:bg-red-900/30 rounded transition-colors"
                                          title="Удалить"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
