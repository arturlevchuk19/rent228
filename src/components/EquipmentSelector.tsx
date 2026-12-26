import { normalizeEquipmentSearch } from '../lib/equipmentSearch';
import { searchInputProps } from '../lib/searchInput';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { X, Plus, Search } from 'lucide-react';
import { getEquipmentItems, getEquipmentCategories, EquipmentItem, getEquipmentModifications, EquipmentModification } from '../lib/equipment';

interface EquipmentSelectorProps {
  destinationField?: ReactNode;
  onSelect: (equipment: EquipmentItem, quantity: number, modificationId?: string) => void;
  onBatchSelect?: (items: Array<{ equipment: EquipmentItem; quantity: number; modificationId?: string }>) => void | Promise<void>;
  onClose: () => void;
  selectedIds?: string[];
  showModifications?: boolean;
}

export function EquipmentSelector({
  destinationField,
  onSelect,
  onBatchSelect,
  onClose,
  selectedIds = [],
  showModifications = true
}: EquipmentSelectorProps) {
  const [equipment, setEquipment] = useState<EquipmentItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    flushSync(() => { setSearchOpen(false); setSearchTerm(''); });
    searchButton.current?.focus();
  };
  const [selectedCategory, setSelectedCategory] = useState<string>('Все');
  const [selectedEquipment, setSelectedEquipment] = useState<EquipmentItem | null>(null);
  const [quantityStr, setQuantityStr] = useState('1');
  const [modifications, setModifications] = useState<EquipmentModification[]>([]);
  const [selectedModification, setSelectedModification] = useState<string | null>(null);
  const [loadingModifications, setLoadingModifications] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedItems, setSelectedItems] = useState<Array<{ equipment: EquipmentItem; quantity: number; modificationId?: string }>>([]);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const [equipmentData, categoriesData] = await Promise.all([
        getEquipmentItems(),
        getEquipmentCategories()
      ]);
      setEquipment(equipmentData);
      setCategories(['Все', ...categoriesData]);
    } catch (error) {
      console.error('Error loading equipment:', error);
      setErrorMessage('Ошибка загрузки оборудования');
      window.setTimeout(() => setErrorMessage(null), 3000);
    } finally {
      setLoading(false);
    }
  };

  const filteredEquipment = equipment.filter(item => {
    const matchesSearch = normalizeEquipmentSearch(item.name).includes(normalizeEquipmentSearch(searchTerm));
    const matchesCategory = selectedCategory === 'Все' || item.category === selectedCategory;
    const isNotSelected = !selectedIds.includes(item.id);
    return matchesSearch && matchesCategory && isNotSelected;
  });

  const handleSelectEquipment = async (item: EquipmentItem) => {
    setSelectedEquipment(item);
    setQuantityStr('1');
    setSelectedModification(null);
    setModifications([]);

    try {
      setLoadingModifications(true);
      const mods = await getEquipmentModifications(item.id);
      setModifications(mods);
      console.log('Loaded modifications for', item.name, ':', mods);
    } catch (error) {
      console.error('Error loading modifications:', error);
      setModifications([]);
    } finally {
      setLoadingModifications(false);
    }
  };

  const handleConfirmSelection = () => {
    if (selectedEquipment) {
      const quantity = Math.max(1, parseInt(quantityStr) || 1);
      const itemToAdd = {
        equipment: selectedEquipment,
        quantity,
        modificationId: selectedModification || undefined
      };

      if (onBatchSelect) {
        setSelectedItems(prev => [...prev, itemToAdd]);
      } else {
        onSelect(selectedEquipment, quantity, selectedModification || undefined);
      }

      setSelectedEquipment(null);
      setQuantityStr('1');
      setModifications([]);
      setSelectedModification(null);
    }
  };

  const handleAddAllSelected = async () => {
    if (!onBatchSelect || selectedItems.length === 0) return;
    await onBatchSelect(selectedItems);
    setSelectedItems([]);
  };

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100]">
        <div className="bg-gray-900 rounded-lg p-8 max-w-md text-center">
          <div className="text-gray-400">Загрузка...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-start justify-center z-[9999] p-2 sm:p-4 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
      <div className="bg-gray-900 border border-gray-700 w-full sm:max-w-2xl h-[calc(100dvh-1rem)] sm:h-auto rounded-xl max-h-[calc(100dvh-1rem)] sm:max-h-[88vh] overflow-hidden flex flex-col mt-0 sm:mt-6">
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
          <h2 className="text-lg font-bold text-white">Выбрать оборудование</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {destinationField}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3">
          {errorMessage && (
            <div className="px-3 py-2 rounded-lg bg-red-900/40 border border-red-700 text-red-200 text-sm">
              {errorMessage}
            </div>
          )}
          <div className="flex items-center gap-2">
            {searchOpen ? <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-gray-500" />
              <input ref={searchInput} type="text" aria-label="Поиск оборудования" placeholder="Поиск оборудования…"
                {...searchInputProps} value={searchTerm} onChange={event => setSearchTerm(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch(); }
                  else searchInputProps.onKeyDown(event);
                }}
                className="min-h-11 w-full rounded-lg border border-gray-700 bg-gray-800 py-2 pl-9 pr-10 text-base text-white placeholder-gray-500 focus:border-accent-500 focus:outline-none sm:text-sm"
              />
              <button type="button" aria-label="Закрыть поиск" className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-lg text-gray-400 hover:text-white" onClick={closeSearch}>
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            </div> : <button ref={searchButton} type="button" title="Поиск оборудования" aria-label="Поиск оборудования" aria-expanded={false}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-gray-700 bg-gray-800 text-gray-300 hover:bg-gray-700"
              onClick={() => {
                flushSync(() => setSearchOpen(true));
                searchInput.current?.focus();
              }}>
              <Search aria-hidden="true" className="h-4 w-4" />
            </button>}
            <select aria-label="Категория оборудования"
              value={selectedCategory}
              onChange={event => setSelectedCategory(event.target.value)}
              className={`min-h-11 min-w-0 rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-white focus:border-accent-500 focus:outline-none ${searchOpen ? 'w-1/3 shrink-0' : 'flex-1'}`}
            >
              {categories.map(cat => (
                <option key={cat} value={cat}>{cat}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            {filteredEquipment.length === 0 ? (
              <div className="text-center py-8 text-gray-400 text-sm">
                Оборудование не найдено
              </div>
            ) : (
              filteredEquipment.map(item => (
                <div
                  key={item.id}
                  onClick={() => handleSelectEquipment(item)}
                  className={`px-3 py-2.5 rounded-lg border cursor-pointer transition-colors ${
                    selectedEquipment?.id === item.id
                      ? 'bg-accent-900/30 border-accent-600'
                      : 'bg-gray-800 border-gray-700 hover:border-gray-600'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="font-medium text-white text-sm">{item.name}</div>
                    {selectedEquipment?.id === item.id && (
                      <div className="text-accent-400 text-sm">✓</div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="shrink-0 border-t border-gray-700 p-4 bg-gray-800/50">
          {selectedEquipment ? (
            <div className="space-y-3">
              {showModifications && (
                loadingModifications ? (
                  <div className="text-center py-2 text-gray-400 text-sm">
                    Загрузка модификаций...
                  </div>
                ) : modifications.length > 0 ? (
                  <div>
                    <label className="block text-sm font-medium text-gray-300 mb-1.5">
                      Модификация
                    </label>
                    <select
                      value={selectedModification || ''}
                      onChange={(e) => setSelectedModification(e.target.value || null)}
                      className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-sm text-white focus:outline-none focus:border-accent-500 min-h-11"
                    >
                      <option value="">Без модификации</option>
                      {modifications.map(mod => (
                        <option key={mod.id} value={mod.id}>
                          {mod.name}{mod.description ? ` - ${mod.description}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null
              )}
              <div>
                <label className="block text-sm text-gray-300 mb-1.5">Количество</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={quantityStr}
                  onChange={(e) => setQuantityStr(e.target.value)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onBlur={() => {
                    const n = Math.max(1, parseInt(quantityStr) || 1);
                    setQuantityStr(String(n));
                  }}
                  className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-lg text-sm text-white focus:outline-none focus:border-accent-500 [appearance:textfield] min-h-11"
                />
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setSelectedEquipment(null)}
                  className="flex-1 px-4 py-2 bg-gray-700 text-white rounded-lg hover:bg-gray-600 transition-colors text-sm"
                >
                  Отмена
                </button>
                <button
                  onClick={handleConfirmSelection}
                  className="min-h-11 flex-1 px-4 py-2 bg-accent-500 text-gray-950 rounded-lg hover:bg-accent-400 transition-colors flex items-center justify-center gap-2 text-sm"
                >
                  <Plus className="w-4 h-4" />
                  {onBatchSelect ? 'Выбрать' : 'Добавить'}
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={onClose}
              className="w-full px-4 py-2 bg-gray-700 text-white rounded-lg hover:bg-gray-600 transition-colors text-sm min-h-11"
            >
              Закрыть
            </button>
          )}

          {onBatchSelect && selectedItems.length > 0 && (
            <div className="mt-3 pt-3 border-t border-gray-700">
              <button
                onClick={handleAddAllSelected}
                className="min-h-11 w-full px-4 py-2 bg-accent-500 text-gray-950 rounded-lg hover:bg-accent-400 transition-colors flex items-center justify-center gap-2 text-sm"
              >
                <Plus className="w-4 h-4" />
                Добавить ({selectedItems.length})
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
