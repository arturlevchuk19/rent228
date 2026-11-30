import { useId, useState } from 'react';
import { X, Calculator } from 'lucide-react';
import { EquipmentItem } from '../../lib/equipment';

const HEIGHT_SURCHARGE_PER_SQUARE_METRE = 1;

export interface DialogResult {
  quantity: number;
  customName: string;
  customPrice: number;
}

interface PodiumDialogProps {
  equipment: EquipmentItem;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (result: DialogResult) => void;
}

export function PodiumDialog({ equipment, isOpen, onClose, onConfirm }: PodiumDialogProps) {
  const dimensionsId = useId();
  const [width, setWidth] = useState('');
  const [depth, setDepth] = useState('');
  const [height, setHeight] = useState('');

  if (!isOpen) return null;

  const handleClose = () => {
    setWidth('');
    setDepth('');
    setHeight('');
    onClose();
  };

  const widthNum = Number(width);
  const depthNum = Number(depth);
  const heightNum = Number(height);
  const calculatedArea = width && depth ? widthNum * depthNum : null;
  const baseRate = Number(equipment.rental_price);
  const hasHeightSurcharge = heightNum > 1 && equipment.name.toLowerCase().includes('сценический подиум');
  const pricing = calculatedArea === null ? null : {
    basePrice: baseRate * calculatedArea,
    heightSurcharge: hasHeightSurcharge ? HEIGHT_SURCHARGE_PER_SQUARE_METRE * calculatedArea : 0,
  };
  const totalPrice = pricing === null ? null : pricing.basePrice + pricing.heightSurcharge;
  const canConfirm = height !== '' && totalPrice !== null;

  const handleConfirm = () => {
    if (!canConfirm) return;
    onConfirm({
      quantity: 1,
      customName: `${widthNum}х${depthNum}х${heightNum}м`,
      customPrice: totalPrice
    });

    handleClose();
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-[70] p-0 sm:p-4" onClick={(e) => e.target === e.currentTarget && handleClose()}>
      <div className="bg-gray-900 border border-gray-800 rounded-t-xl sm:rounded-xl shadow-2xl w-full sm:max-w-[420px] max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-800 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-accent-500" />
            <h3 className="text-sm font-bold text-white">Размеры</h3>
          </div>
          <button
            onClick={handleClose}
            className="text-gray-500 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 space-y-4 overflow-y-auto overscroll-contain flex-1">
          <div className="bg-gray-800/50 rounded-lg p-3">
            <p className="text-xs text-gray-400 mb-1">Оборудование</p>
            <p className="text-sm font-medium text-white">{equipment.name}</p>
          </div>

          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor={`${dimensionsId}-width`} className="text-xs text-gray-400 block mb-2">Ширина (м)</label>
                <input
                  id={`${dimensionsId}-width`}
                  type="number"
                  step="0.1"
                  value={width}
                  onChange={(e) => setWidth(e.target.value)}
                  placeholder="4"
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white text-sm focus:ring-2 focus:ring-accent-500 outline-none min-h-11"
                  onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
                />
              </div>
              <div>
                <label htmlFor={`${dimensionsId}-depth`} className="text-xs text-gray-400 block mb-2">Глубина (м)</label>
                <input
                  id={`${dimensionsId}-depth`}
                  type="number"
                  step="0.1"
                  value={depth}
                  onChange={(e) => setDepth(e.target.value)}
                  placeholder="3"
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white text-sm focus:ring-2 focus:ring-accent-500 outline-none min-h-11"
                  onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
                />
              </div>
              <div>
                <label htmlFor={`${dimensionsId}-height`} className="text-xs text-gray-400 block mb-2">Высота (м)</label>
                <input
                  id={`${dimensionsId}-height`}
                  type="number"
                  step="0.1"
                  value={height}
                  onChange={(e) => setHeight(e.target.value)}
                  placeholder="0.6"
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white text-sm focus:ring-2 focus:ring-accent-500 outline-none min-h-11"
                  onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
                />
              </div>
            </div>

            {calculatedArea !== null && (
              <div className="bg-gray-800/30 rounded-lg p-3">
                <p className="text-xs text-gray-400 mb-1">Общая площадь</p>
                <p className="text-sm font-bold text-accent-400">
                  {calculatedArea.toFixed(2)} м²
                </p>
              </div>
            )}

            {pricing !== null && totalPrice !== null && (
              <div className="bg-gray-800/30 rounded-lg p-3">
                <p className="mb-2 text-xs font-medium text-gray-400">Расчёт стоимости</p>
                <dl className="space-y-1.5 text-sm text-gray-200">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt>Базовая стоимость <span className="whitespace-nowrap text-xs text-gray-400">${baseRate} за м²</span></dt>
                    <dd className="shrink-0 tabular-nums">${pricing.basePrice.toFixed(2)}</dd>
                  </div>
                  {hasHeightSurcharge && (
                    <div className="flex items-baseline justify-between gap-3">
                      <dt>Доплата за высоту свыше 1 м <span className="whitespace-nowrap text-xs text-gray-400">+${HEIGHT_SURCHARGE_PER_SQUARE_METRE} за м²</span></dt>
                      <dd className="shrink-0 tabular-nums">+${pricing.heightSurcharge.toFixed(2)}</dd>
                    </div>
                  )}
                  <div className="flex items-baseline justify-between gap-3 border-t border-gray-700 pt-2 font-bold">
                    <dt>Итого</dt>
                    <dd className="shrink-0 tabular-nums text-green-400">${totalPrice.toFixed(2)}</dd>
                  </div>
                </dl>
              </div>
            )}
          </div>
        </div>
        <div className="px-4 py-3 border-t border-gray-800 flex justify-end gap-2">
          <button
            onClick={handleClose}
            className="px-4 py-2 text-xs text-gray-400 hover:text-white transition-colors"
          >
            Отмена
          </button>
          <button
            onClick={handleConfirm}
            disabled={!canConfirm}
            className="min-h-11 px-4 py-2 bg-accent-500 hover:bg-accent-400 text-gray-950 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Добавить
          </button>
        </div>
      </div>
    </div>
  );
}
