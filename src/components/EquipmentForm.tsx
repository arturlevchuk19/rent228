import { isCaseType } from '../lib/serializedInventory';
import { canonicalEquipmentType, canonicalEquipmentSubtype } from '../lib/equipmentSearch';
import { optionalEquipmentNumber, equipmentVolumeM3, isValidPackageQuantity } from '../lib/equipmentDimensions';
import { prepareEquipmentPhoto, equipmentPhotoUrl, uploadEquipmentPhoto, cleanupEquipmentPhoto } from '../lib/equipmentMedia';
import { parseConsumption } from '../lib/budgetConsumption';
import React, { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  addEquipmentCategoryAndGetList,
  addEquipmentClassification,
  equipmentTypeOptions,
  equipmentSubtypeOptions,
  type EquipmentClassification,
  createEquipmentItem,
  updateEquipmentItem,
  EquipmentItem,
  getEquipmentUnits
} from '../lib/equipment';
import { AddEquipmentDirectoryItemDialog } from './dialogs/AddEquipmentDirectoryItemDialog';
import { getErrorMessage } from '../lib/errors';

function DirectorySelect({
  value,
  onChange,
  options,
  placeholder,
  required = false,
  disabled = false
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-expanded={isOpen && !disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full min-h-11 text-left px-4 py-2 disabled:opacity-50 bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
      >
        {value || <span className="text-gray-400">{placeholder}</span>}
      </button>
      {isOpen && !disabled && (
        <div className="absolute top-full left-0 right-0 mt-1 z-50 bg-gray-800 border border-gray-700 rounded-lg shadow-xl max-h-56 overflow-y-auto">
          {!required && (
            <button type="button" onClick={() => { onChange(''); setIsOpen(false); }} className="w-full text-left px-4 py-2 text-gray-300 hover:bg-gray-700">
              Не выбрано
            </button>
          )}
          {required && !options.length && <p className="px-4 py-2 text-sm text-gray-300">Список пуст. Добавьте значение кнопкой «+».</p>}
          {options.map((option) => (
            <button key={option} type="button" onClick={() => { onChange(option); setIsOpen(false); }} className="w-full text-left px-4 py-2 text-white hover:bg-gray-700">
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface EquipmentFormProps {
  caseOnly?: boolean;
  item: EquipmentItem | null;
  categories: string[];
  classifications: EquipmentClassification[];
  initialCategory?: string;
  onCategoriesChanged: (categories: string[]) => void;
  onClassificationAdded: (row: EquipmentClassification) => void;
  onClose: () => void;
  onSaved?: (item: EquipmentItem) => void;
}

export function EquipmentForm({ item, categories, classifications, initialCategory, onCategoriesChanged, onClassificationAdded, onClose, onSaved, caseOnly = false }: EquipmentFormProps) {
  const [loading, setLoading] = useState(false);
  const [showTypeDialog, setShowTypeDialog] = useState(false);
  const [showSubtypeDialog, setShowSubtypeDialog] = useState(false);
  const [showCategoryDialog, setShowCategoryDialog] = useState(false);
  const [error, setError] = useState('');
  const [units, setUnits] = useState<string[]>([]);
  const [unitsError, setUnitsError] = useState(false);

  useEffect(() => {
    let active = true;
    let request = 0;
    const loadUnits = async () => {
      const currentRequest = ++request;
      try {
        const values = await getEquipmentUnits();
        if (active && currentRequest === request) {
          setUnits(values);
          setUnitsError(false);
        }
      } catch {
        if (active && currentRequest === request) setUnitsError(true);
      }
    };

    void loadUnits();
    window.addEventListener('focus', loadUnits);
    return () => {
      active = false;
      window.removeEventListener('focus', loadUnits);
    };
  }, []);
  const [formData, setFormData] = useState(() => ({
    category: item?.category || initialCategory || '',
    type: item?.type || '',
    subtype: item?.subtype || '',
    name: item?.name || '',
    note: item?.note || '',
    attribute: item?.attribute || '',
    sku: item?.sku || '',
    unit: item?.unit || 'шт.',
    quantity: String(item?.quantity ?? 0),
    rental_price: String(item?.rental_price ?? 0),
    purchase_price: item?.purchase_price == null ? '' : String(item.purchase_price),
    weight_kg: item?.weight_kg == null ? '' : String(item.weight_kg),
    gross_weight_kg: item?.gross_weight_kg == null ? '' : String(item.gross_weight_kg),
    width_cm: item?.width_cm == null ? '' : String(item.width_cm),
    height_cm: item?.height_cm == null ? '' : String(item.height_cm),
    length_cm: item?.length_cm == null ? '' : String(item.length_cm),
    unpacked_width_cm: item?.unpacked_width_cm == null ? '' : String(item.unpacked_width_cm),
    unpacked_height_cm: item?.unpacked_height_cm == null ? '' : String(item.unpacked_height_cm),
    unpacked_length_cm: item?.unpacked_length_cm == null ? '' : String(item.unpacked_length_cm),
    units_per_package: String(item?.units_per_package ?? 1),
    multi_day_rate: String(item?.multi_day_rate ?? 0),
    power: String(parseConsumption(item?.power)),
    peak_power: String(parseConsumption(item?.peak_power ?? item?.power)),
    object_type: item?.object_type || 'physical' as 'physical' | 'virtual',
    rental_type: item?.rental_type || 'rental' as 'rental' | 'sublease',
    has_composition: item?.has_composition || false,
    is_component: item?.is_component || false
  }));

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [removePhoto, setRemovePhoto] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  useEffect(() => {
    let active = true;
    if (photoFile) {
      const url = URL.createObjectURL(photoFile); setPhotoPreview(url);
      return () => { URL.revokeObjectURL(url); };
    }
    setPhotoPreview('');
    if (item?.photo_path && !removePhoto) equipmentPhotoUrl(item.photo_path).then(url => { if (active) setPhotoPreview(url); }).catch(() => { if (active) setError('Не удалось загрузить фото. Можно выбрать новое или сохранить остальные поля.'); });
    return () => { active = false; };
  }, [item?.photo_path, photoFile, removePhoto]);
  const choosePhoto = async (file?: File) => {
    if (!file) return;
    setProcessingPhoto(true); setError('');
    try { setPhotoFile(await prepareEquipmentPhoto(file)); setRemovePhoto(false); }
    catch (caught) { setError(getErrorMessage(caught)); }
    finally { setProcessingPhoto(false); }
  };
  const dimensionValue = (value: string) => value.trim() && Number.isFinite(Number(value.replace(',', '.'))) && Number(value.replace(',', '.')) >= 0 ? Number(value.replace(',', '.')) : null;
  const unitsPerPackage = Number(formData.units_per_package);
  const volume = equipmentVolumeM3(
    dimensionValue(formData.width_cm),
    dimensionValue(formData.height_cm),
    dimensionValue(formData.length_cm),
    unitsPerPackage,
  );

  const availableTypes = equipmentTypeOptions(classifications, formData.category);
  const types = caseOnly ? availableTypes.filter(isCaseType) : availableTypes;
  const subtypes = equipmentSubtypeOptions(classifications, formData.category, formData.type);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (caseOnly && !isCaseType(formData.type)) { setError('Для вкладки Кейсы выберите тип Case / Кейс.'); return; }
    if (!formData.category.trim() || !formData.type.trim()) {
      setError('Заполните обязательные поля: Категория и Тип');
      return;
    }
    if (loading || processingPhoto) return;
    setLoading(true);
    let uploaded: string | undefined;
    try {
      if (!isValidPackageQuantity(unitsPerPackage)) {
        throw new Error('Количество элементов в упаковке должно быть целым числом от 1 до 2 147 483 647.');
      }
      const submitData = {
        ...formData,
        units_per_package: unitsPerPackage,
        power: formData.power.trim() || '0',
        peak_power: formData.peak_power.trim() || '0',
        quantity: parseFloat(formData.quantity) || 0,
        rental_price: parseFloat(formData.rental_price) || 0,
        multi_day_rate: parseFloat(formData.multi_day_rate) || 0,
        purchase_price: optionalEquipmentNumber(formData.purchase_price, 'Цена покупки'),
        weight_kg: optionalEquipmentNumber(formData.weight_kg, 'Вес (Нетто)'),
        gross_weight_kg: optionalEquipmentNumber(formData.gross_weight_kg, 'Вес (Брутто)'),
        width_cm: optionalEquipmentNumber(formData.width_cm, 'Ширина с упаковкой'),
        unpacked_width_cm: optionalEquipmentNumber(formData.unpacked_width_cm, 'Ширина без упаковки'),
        height_cm: optionalEquipmentNumber(formData.height_cm, 'Высота с упаковкой'),
        unpacked_height_cm: optionalEquipmentNumber(formData.unpacked_height_cm, 'Высота без упаковки'),
        length_cm: optionalEquipmentNumber(formData.length_cm, 'Длина с упаковкой'),
        unpacked_length_cm: optionalEquipmentNumber(formData.unpacked_length_cm, 'Длина без упаковки'),
        photo_path: removePhoto ? null : item?.photo_path || null,
      };
      if (photoFile) { uploaded = await uploadEquipmentPhoto(photoFile); submitData.photo_path = uploaded; }
      const saved = item ? await updateEquipmentItem(item.id, submitData) : await createEquipmentItem(submitData);
      if (item?.photo_path && item.photo_path !== saved.photo_path) await cleanupEquipmentPhoto(item.photo_path).catch(() => {});
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (uploaded) await cleanupEquipmentPhoto(uploaded).catch(() => {});
      setError(getErrorMessage(err) || 'Ошибка при сохранении');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => {
      if (name === 'rental_price') {
        const nextRentalPrice = parseFloat(value) || 0;
        const prevRentalPrice = parseFloat(prev.rental_price) || 0;
        const prevMultiDayRate = parseFloat(prev.multi_day_rate) || 0;

        if (nextRentalPrice > 0 && prevRentalPrice <= 0 && prevMultiDayRate <= 0) {
          return {
            ...prev,
            rental_price: value,
            multi_day_rate: '0.5'
          };
        }

        if (nextRentalPrice <= 0) {
          return {
            ...prev,
            rental_price: value,
            multi_day_rate: '0'
          };
        }
      }

      return { ...prev, [name]: value };
    });
  };

  const handleRadioChange = (field: string, value: string | boolean) => {
    setFormData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const handleCheckboxChange = (field: string, checked: boolean) => {
    setFormData(prev => ({
      ...prev,
      [field]: checked
    }));
  };

  const handleNumberWheel = (e: React.WheelEvent<HTMLInputElement>) => {
    e.currentTarget.blur();
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
      <div role="dialog" aria-modal="true" aria-labelledby="equipment-form-title" className="flex flex-col bg-gray-900 rounded-2xl border border-gray-700 w-full max-w-2xl max-h-[90dvh] overflow-hidden">
        <div className="shrink-0 bg-gray-900 border-b border-gray-800 px-4 sm:px-6 py-4 flex items-center justify-between gap-3">
          <h2 id="equipment-form-title" className="text-xl font-semibold text-white">
            {item ? 'Редактировать оборудование' : 'Добавить оборудование'}
          </h2>
          <button
            onClick={onClose}
            aria-label="Закрыть форму оборудования"
              disabled={loading || processingPhoto}
            className="shrink-0 min-h-11 min-w-11 inline-flex items-center justify-center p-2 text-gray-400 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-6">
          {error && (
            <div className="p-3 bg-red-900/30 border border-red-600 rounded text-red-400 text-sm">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <h3 className="text-lg font-semibold text-white">Основная информация</h3>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Категория *
                </label>
                <div className="flex gap-2 items-center">
                  <div className="flex-1">
                    <DirectorySelect
                      value={formData.category}
                      onChange={(value) => setFormData(prev => prev.category === value ? prev : { ...prev, category: value, type: '', subtype: '' })}
                      options={categories}
                      placeholder="Выберите категорию"
                      required
                    />
                  </div>
                  <button type="button" onClick={() => setShowCategoryDialog(true)} aria-label="Добавить категорию" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-300 hover:bg-gray-800 hover:text-accent-300 disabled:opacity-40">
                    <Plus className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Тип *
                </label>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <DirectorySelect
                      value={formData.type}
                      onChange={(value) => setFormData(prev => prev.type === value ? prev : { ...prev, type: value, subtype: '' })}
                      options={types}
                      disabled={!formData.category}
                      placeholder={formData.category ? "Выберите тип" : "Сначала выберите категорию"}
                      required
                    />
                  </div>
                  <button type="button" disabled={!formData.category} onClick={() => setShowTypeDialog(true)} aria-label="Добавить тип" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-300 hover:bg-gray-800 hover:text-accent-300 disabled:opacity-40">
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Подтип
                </label>
                <div className="flex gap-2">
                  <div className="flex-1">
                    <DirectorySelect
                      value={formData.subtype}
                      onChange={(value) => setFormData((prev) => ({ ...prev, subtype: value }))}
                      options={subtypes}
                      disabled={!formData.type}
                      placeholder={formData.type ? "Не выбрано" : "Сначала выберите тип"}
                    />
                  </div>
                  <button type="button" disabled={!formData.type} onClick={() => setShowSubtypeDialog(true)} aria-label="Добавить подтип" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-gray-300 hover:bg-gray-800 hover:text-accent-300 disabled:opacity-40">
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Наименование *
                </label>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Примечание
                </label>
                <textarea
                  name="note"
                  value={formData.note}
                  onChange={handleChange}
                  rows={2}
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 resize-none"
                />
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-lg font-semibold text-white">Детали</h3>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Атрибут
                </label>
                <input
                  type="text"
                  name="attribute"
                  value={formData.attribute}
                  onChange={handleChange}
                  placeholder="Короткое название/код"
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Артикул (SKU)
                </label>
                <input
                  type="text"
                  name="sku"
                  value={formData.sku}
                  onChange={handleChange}
                  placeholder="VI_FIX_FRM"
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20 font-mono"
                />
              </div>

              <div>
                <label htmlFor="equipment-unit" className="block text-sm font-medium text-gray-300 mb-1">
                  Ед. изм.
                </label>
                <select
                  id="equipment-unit"
                  name="unit"
                  value={formData.unit}
                  onChange={handleChange}
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                  required
                >
                  {!units.includes(formData.unit) && (
                    <option value={formData.unit}>{`1 ${formData.unit}`}</option>
                  )}
                  {units.map((unit) => (
                    <option key={unit} value={unit}>{`1 ${unit}`}</option>
                  ))}
                </select>
                {unitsError && (
                  <p role="status" className="mt-1 text-xs text-red-400">Не удалось загрузить список единиц измерения.</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Количество *
                </label>
                <input
                  type="number"
                  name="quantity"
                  value={formData.quantity}
                  onChange={handleChange}
                  onWheel={handleNumberWheel}
                  min="0"
                  className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">
                  Цена аренды ($)
                </label>
                <input
                  type="number"
                  name="rental_price"
                  value={formData.rental_price}
                  onChange={handleChange}
                  onWheel={handleNumberWheel}
                  min="0"
                  step="0.01"
                  className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                />
              </div>

              <div>
                <label htmlFor="equipment-purchase-price" className="block text-sm font-medium text-gray-300 mb-1">Цена покупки ($)</label>
                <input id="equipment-purchase-price" type="number" inputMode="decimal" name="purchase_price" value={formData.purchase_price} onChange={handleChange} onWheel={handleNumberWheel} min="0" step="0.01" className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20" />
              </div>

              {(parseFloat(formData.rental_price) || 0) > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-300 mb-1">
                    Коэф. многоднев. аренды
                  </label>
                  <input
                    type="number"
                    name="multi_day_rate"
                    value={formData.multi_day_rate}
                    onChange={handleChange}
                    onWheel={handleNumberWheel}
                    min="0"
                    step="0.01"
                    className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                  />
                </div>
              )}

              <div>
                <label htmlFor="equipment-power" className="block text-sm font-medium text-gray-300 mb-1">
                  Номинальное потребление (кВт)
                </label>
                <input
                  type="text"
                  id="equipment-power"
                  inputMode="decimal"
                  pattern="[0-9]+([.,][0-9]+)?"
                  title="Неотрицательное число в кВт"
                  name="power"
                  value={formData.power}
                  onChange={handleChange}
                  placeholder="Для электрооборудования"
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
              <div>
                <label htmlFor="equipment-peak_power" className="block text-sm font-medium text-gray-300 mb-1">
                  Пиковое потребление (кВт)
                </label>
                <input
                  type="text"
                  id="equipment-peak_power"
                  inputMode="decimal"
                  pattern="[0-9]+([.,][0-9]+)?"
                  title="Неотрицательное число в кВт"
                  name="peak_power"
                  value={formData.peak_power}
                  onChange={handleChange}
                  placeholder="Для электрооборудования"
                  className="w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
              <div>
                <label htmlFor="equipment-weight" className="block text-sm font-medium text-gray-300 mb-1">Вес (Нетто), кг</label>
                <input id="equipment-weight" type="number" inputMode="decimal" name="weight_kg" value={formData.weight_kg} onChange={handleChange} onWheel={handleNumberWheel} min="0" step="0.001" className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20" />
              </div>
              <div>
                <label htmlFor="equipment-gross-weight" className="block text-sm font-medium text-gray-300 mb-1">Вес (Брутто), кг</label>
                <input id="equipment-gross-weight" type="number" inputMode="decimal" name="gross_weight_kg" value={formData.gross_weight_kg} onChange={handleChange} onWheel={handleNumberWheel} min="0" step="0.001" className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20" />
              </div>
              {([
                { packaging: 'без упаковки', keys: ['unpacked_width_cm', 'unpacked_height_cm', 'unpacked_length_cm'] },
                { packaging: 'с упаковкой', keys: ['width_cm', 'height_cm', 'length_cm'] },
              ] as const).map(({ packaging, keys }) => (
                <fieldset key={packaging} className="min-w-0">
                  <legend className="mb-1 text-sm font-medium text-gray-300">Габариты {packaging} (Ш×В×Д), см</legend>
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                    {keys.map((key, index) => (
                      <React.Fragment key={key}>
                        {index > 0 && <span aria-hidden="true" className="text-gray-500">×</span>}
                        <input
                          type="number"
                          inputMode="decimal"
                          name={key}
                          aria-label={`${['Ширина', 'Высота', 'Длина'][index]} ${packaging}, см`}
                          placeholder={['Ш', 'В', 'Д'][index]}
                          value={formData[key]}
                          onChange={handleChange}
                          onWheel={handleNumberWheel}
                          min="0"
                          step="0.001"
                          className="no-number-spin min-w-0 w-full rounded-lg border border-gray-700 bg-gray-800 px-2 py-2 text-center text-white outline-none focus:border-accent-500"
                        />
                      </React.Fragment>
                    ))}
                  </div>
                </fieldset>
              ))}
              <div>
                <label htmlFor="equipment-units-per-package" className="block text-sm font-medium text-gray-300 mb-1">Количество элементов в упаковке</label>
                <input
                  id="equipment-units-per-package"
                  type="number"
                  inputMode="numeric"
                  name="units_per_package"
                  value={formData.units_per_package}
                  onChange={handleChange}
                  onWheel={handleNumberWheel}
                  min="1"
                  max="2147483647"
                  step="1"
                  required
                  className="no-number-spin w-full min-h-11 px-4 py-2.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-white focus:outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20"
                />
              </div>
              <div>
                <label htmlFor="equipment-volume" className="block text-sm font-medium text-gray-300 mb-1">Объём одного элемента, м³</label>
                <input id="equipment-volume" aria-describedby="equipment-volume-formula" readOnly value={volume === null ? '' : String(volume)} placeholder="Рассчитывается автоматически" className="w-full rounded-lg border border-gray-700 bg-gray-800/50 px-4 py-2 text-accent-300 outline-none" />
                <p id="equipment-volume-formula" className="mt-1 text-xs text-gray-400">Объём упаковки (Ш × В × Д) делится на количество элементов.</p>
              </div>
              <div className="space-y-2">
                <label className="block text-sm font-medium text-gray-300">Фото</label>
                {photoPreview && !removePhoto && <img src={photoPreview} alt={formData.name || 'Фото оборудования'} className="max-h-56 w-full rounded-xl border border-gray-700 bg-gray-800 object-contain" />}
                <input type="file" aria-label="Фото оборудования" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif" disabled={loading || processingPhoto} onChange={event => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }} className="block w-full min-w-0 text-sm text-gray-400 file:mr-2 file:rounded-lg file:border-0 file:bg-gray-800 file:px-3 file:py-2 file:text-accent-300" />
                {processingPhoto && <p role="status" className="text-xs text-gray-500">Подготовка фото…</p>}
                {(photoFile || item?.photo_path) && !removePhoto && <button type="button" disabled={loading || processingPhoto} onClick={() => { setPhotoFile(null); setRemovePhoto(true); }} className="text-sm text-red-400 underline">Убрать фото</button>}
              </div>
            </div>
          </div>

          <div className="border-t border-gray-800 pt-6">
            <h3 className="text-lg font-semibold text-white mb-6">Характеристики объекта</h3>

            <div className="space-y-8">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-4">
                  Тип объекта
                </label>
                <label className="flex items-center gap-3 mb-4 px-3 py-2 rounded-lg border border-gray-700 bg-gray-800">
                  <input
                    type="checkbox"
                    checked={formData.is_component}
                    onChange={(e) => handleCheckboxChange('is_component', e.target.checked)}
                    className="w-4 h-4 rounded border-gray-600 bg-gray-900 text-accent-500 focus:ring-accent-500"
                  />
                  <div>
                    <div className="text-sm font-medium text-white">Комплектующее</div>
                    <div className="text-xs text-gray-400">
                      Предмет является элементом комплекта и может быть заменён на кейс при создании спецификации
                    </div>
                  </div>
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => handleRadioChange('object_type', 'physical')}
                    className={`p-4 rounded-lg border-2 transition-all text-left ${
                      formData.object_type === 'physical'
                        ? 'border-accent-500 bg-accent-900/20'
                        : 'border-gray-700 bg-gray-800 hover:border-gray-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        formData.object_type === 'physical'
                          ? 'border-accent-500 bg-accent-500'
                          : 'border-gray-600'
                      }`}>
                        {formData.object_type === 'physical' && (
                          <div className="w-2 h-2 rounded-full bg-gray-950"></div>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-white mb-1">Физическое оборудование</div>
                        <div className="text-sm text-gray-400">
                          Физический предмет, который может дополнительно включать другие материалы
                        </div>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRadioChange('object_type', 'virtual')}
                    className={`p-4 rounded-lg border-2 transition-all text-left ${
                      formData.object_type === 'virtual'
                        ? 'border-accent-500 bg-accent-900/20'
                        : 'border-gray-700 bg-gray-800 hover:border-gray-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        formData.object_type === 'virtual'
                          ? 'border-accent-500 bg-accent-500'
                          : 'border-gray-600'
                      }`}>
                        {formData.object_type === 'virtual' && (
                          <div className="w-2 h-2 rounded-full bg-gray-950"></div>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-white mb-1">Виртуальная комбинация</div>
                        <div className="text-sm text-gray-400">
                          Комбинация отдельных материалов. Запас рассчитывается на основе содержимого комбинации
                        </div>
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-4">
                  Тип аренды
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => handleRadioChange('rental_type', 'rental')}
                    className={`p-4 rounded-lg border-2 transition-all text-left ${
                      formData.rental_type === 'rental'
                        ? 'border-accent-500 bg-accent-900/20'
                        : 'border-gray-700 bg-gray-800 hover:border-gray-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        formData.rental_type === 'rental'
                          ? 'border-accent-500 bg-accent-500'
                          : 'border-gray-600'
                      }`}>
                        {formData.rental_type === 'rental' && (
                          <div className="w-2 h-2 rounded-full bg-gray-950"></div>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-white mb-1">Аренда</div>
                        <div className="text-sm text-gray-400">
                          Оборудование, которое используется и затем возвращается на склад
                        </div>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRadioChange('rental_type', 'sublease')}
                    className={`p-4 rounded-lg border-2 transition-all text-left ${
                      formData.rental_type === 'sublease'
                        ? 'border-accent-500 bg-accent-900/20'
                        : 'border-gray-700 bg-gray-800 hover:border-gray-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        formData.rental_type === 'sublease'
                          ? 'border-accent-500 bg-accent-500'
                          : 'border-gray-600'
                      }`}>
                        {formData.rental_type === 'sublease' && (
                          <div className="w-2 h-2 rounded-full bg-gray-950"></div>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-white mb-1">Субаренда</div>
                        <div className="text-sm text-gray-400">
                          Оборудование, которое не возвращается на склад после проекта
                        </div>
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-300 mb-4">
                  Оборудование может иметь содержимое
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => handleRadioChange('has_composition', false)}
                    aria-pressed={formData.has_composition === false}
                    className={`p-4 rounded-lg border-2 transition-all text-left ${
                      formData.has_composition === false
                        ? 'border-accent-500 bg-accent-900/20'
                        : 'border-gray-700 bg-gray-800 hover:border-gray-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        formData.has_composition === false
                          ? 'border-accent-500 bg-accent-500'
                          : 'border-gray-600'
                      }`}>
                        {formData.has_composition === false && (
                          <div className="w-2 h-2 rounded-full bg-gray-950"></div>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-white mb-1">Нет</div>
                        <div className="text-sm text-gray-400">
                          Это отдельный предмет оборудования
                        </div>
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRadioChange('has_composition', true)}
                    aria-pressed={formData.has_composition === true}
                    className={`p-4 rounded-lg border-2 transition-all text-left ${
                      formData.has_composition === true
                        ? 'border-accent-500 bg-accent-900/20'
                        : 'border-gray-700 bg-gray-800 hover:border-gray-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${
                        formData.has_composition === true
                          ? 'border-accent-500 bg-accent-500'
                          : 'border-gray-600'
                      }`}>
                        {formData.has_composition === true && (
                          <div className="w-2 h-2 rounded-full bg-gray-950"></div>
                        )}
                      </div>
                      <div>
                        <div className="font-medium text-white mb-1">Да</div>
                        <div className="text-sm text-gray-400">
                          Может иметь состав (включать в себя другие элементы)
                        </div>
                      </div>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-800">
            <button
              type="button"
              onClick={onClose}
              disabled={loading || processingPhoto}
              className="min-h-11 px-6 py-2.5 text-gray-400 hover:text-white transition-colors"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={loading || processingPhoto}
              className="min-h-11 px-6 py-2.5 bg-accent-500 hover:bg-accent-400 text-gray-950 rounded-lg transition-colors disabled:opacity-50"
            >
              {loading ? 'Сохранение…' : item ? 'Сохранить' : 'Создать'}
            </button>
          </div>
        </form>
      </div>
      <AddEquipmentDirectoryItemDialog
        isOpen={showCategoryDialog}
        title="Добавить категорию оборудования"
        inputLabel="Категория *"
        existingItems={categories}
        onClose={() => setShowCategoryDialog(false)}
        onConfirm={async name => {
          onCategoriesChanged(await addEquipmentCategoryAndGetList(name));
          setFormData(prev => ({ ...prev, category: name, type: '', subtype: '' }));
        }}
      />
      <AddEquipmentDirectoryItemDialog
        isOpen={showTypeDialog}
        title={`Добавить тип в «${formData.category}»`}
        inputLabel="Тип *"
        existingItems={types}
        normalize={canonicalEquipmentType}
        onClose={() => setShowTypeDialog(false)}
        onConfirm={async name => {
          const row = { category: formData.category, type: name, subtype: '' };
          await addEquipmentClassification(row);
          onClassificationAdded(row);
          setFormData(prev => ({ ...prev, type: name, subtype: '' }));
        }}
      />
      <AddEquipmentDirectoryItemDialog
        isOpen={showSubtypeDialog}
        title={`Добавить подтип в «${formData.category} / ${formData.type}»`}
        inputLabel="Подтип *"
        existingItems={subtypes}
        normalize={canonicalEquipmentSubtype}
        onClose={() => setShowSubtypeDialog(false)}
        onConfirm={async name => {
          const row = { category: formData.category, type: formData.type, subtype: name };
          await addEquipmentClassification(row);
          onClassificationAdded(row);
          setFormData(prev => ({ ...prev, subtype: name }));
        }}
      />
    </div>
  );
}
