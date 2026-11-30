import { useState } from 'react';
import { X, Calculator } from 'lucide-react';
import { EquipmentItem } from '../../lib/equipment';

export interface DialogResult {
  quantity: number;
  customName: string;
  customPrice?: number;
}

const isTypeT = (name: string) => /монототем\s+тип\s*["'«»„“”]?\s*[tт](?![\p{L}\p{N}])/iu.test(name);
const MONOTOTEM_BASE_PRICE = 5;

// Округление стоимости монототема: дробная часть <= 0.5 -> вниз, > 0.5 -> вверх
const roundMonototemPrice = (value: number) => {
  const fraction = value - Math.floor(value);
  return fraction > 0.5 ? Math.ceil(value) : Math.floor(value);
};

interface TotemDialogProps {
  equipment: EquipmentItem;
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (result: DialogResult) => void;
  isMonototem: boolean;
}

export function TotemDialog({ equipment, isOpen, onClose, onConfirm, isMonototem }: TotemDialogProps) {
  const [height, setHeight] = useState('');

  if (!isOpen) return null;

  const handleClose = () => {
    setHeight('');
    onClose();
  };

  const heightNum = height === '' ? null : parseFloat(height);
  const upperElementSurcharge = isMonototem && isTypeT(equipment.name) ? 1 : 0;
  const pipePrice = isMonototem && heightNum !== null
    ? roundMonototemPrice(MONOTOTEM_BASE_PRICE + heightNum) - MONOTOTEM_BASE_PRICE
    : null;
  let totalPrice: number | null = null;
  if (heightNum !== null) {
    totalPrice = pipePrice === null
      ? 10 + Math.max(0, Math.ceil((heightNum - 2) / 0.5)) * 5
      : MONOTOTEM_BASE_PRICE + pipePrice + upperElementSurcharge;
  }

  const handleConfirm = () => {
    if (heightNum === null || totalPrice === null) return;
    onConfirm({ quantity: 1, customName: `${heightNum}м`, customPrice: totalPrice });
    handleClose();
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-[70] p-0 sm:p-4" onClick={(e) => e.target === e.currentTarget && handleClose()}>
      <div className="bg-gray-900 border border-gray-800 rounded-t-xl sm:rounded-xl shadow-2xl w-full sm:max-w-[420px] max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-800 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <Calculator className="w-4 h-4 text-accent-500" />
            <h3 className="text-sm font-bold text-white">
              {isMonototem ? 'Высота монототема' : 'Высота тотема'}
            </h3>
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
            <div>
              <label className="text-xs text-gray-400 block mb-2">Высота (м)</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                placeholder="например: 2.5"
                className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-white text-sm focus:ring-2 focus:ring-accent-500 outline-none min-h-11"
                onKeyDown={(e) => e.key === 'Enter' && handleConfirm()}
              />
            </div>

            {pipePrice !== null && heightNum !== null && totalPrice !== null && (
              <div className="bg-gray-800/30 rounded-lg p-3">
                <p className="mb-2 text-xs font-medium text-gray-400">Расчёт стоимости</p>
                <dl className="space-y-1.5 text-sm text-gray-200">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt>Основание</dt>
                    <dd className="shrink-0 tabular-nums">${MONOTOTEM_BASE_PRICE}</dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-3">
                    <dt>Труба {String(heightNum).replace('.', ',')} м</dt>
                    <dd className="shrink-0 tabular-nums">${pipePrice}</dd>
                  </div>
                  {upperElementSurcharge > 0 && (
                    <div className="flex items-baseline justify-between gap-3">
                      <dt>Верхний Т-образный элемент</dt>
                      <dd className="shrink-0 tabular-nums">${upperElementSurcharge}</dd>
                    </div>
                  )}
                  <div className="flex items-baseline justify-between gap-3 border-t border-gray-700 pt-2 font-bold">
                    <dt>Итого</dt>
                    <dd className="shrink-0 tabular-nums text-green-400">${totalPrice.toFixed(2)}</dd>
                  </div>
                </dl>
                {!Number.isInteger(heightNum) && (
                  <p className="mt-2 text-xs text-gray-400">Цена трубы округлена до целого доллара. Полдоллара округляются вниз.</p>
                )}
              </div>
            )}

            {!isMonototem && totalPrice !== null && (
              <div className="bg-gray-800/30 rounded-lg p-3">
                <p className="text-xs text-gray-400 mb-1">Расчет стоимости</p>
                <p className="text-xs text-gray-500 mb-2">
                  Базовая цена: $10 (до 2м)
                  <br />
                  +$5 за каждые 0.5м свыше 2м
                </p>
                <p className="text-sm font-bold text-green-400">
                  ${totalPrice.toFixed(2)}
                </p>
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
            disabled={totalPrice === null}
            className="min-h-11 px-4 py-2 bg-accent-500 hover:bg-accent-400 text-gray-950 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Добавить
          </button>
        </div>
      </div>
    </div>
  );
}
