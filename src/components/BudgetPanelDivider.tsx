import { useRef } from 'react';
import { GripVertical } from 'lucide-react';

const MIN_ESTIMATE_SHARE = 35;
const MAX_ESTIMATE_SHARE = 70;

interface BudgetPanelDividerProps {
  value: number;
  onChange: (value: number) => void;
}

export function BudgetPanelDivider({ value, onChange }: BudgetPanelDividerProps) {
  const pointer = useRef<{ id: number; offset: number } | null>(null);

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label="Ширина сметы и поиска"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={value === 0 ? 'Только поиск' : value === 100 ? 'Только смета' : `Смета ${value}%, поиск ${100 - value}%`}
      title="Перетащите до края, чтобы свернуть панель. Двойной щелчок восстановит ширину."
      className="group relative hidden w-5 shrink-0 touch-none cursor-col-resize select-none items-center justify-center bg-gray-900 text-gray-400 hover:text-accent-400 focus-visible:text-accent-400 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-400 md:flex [@media(any-pointer:coarse)]:w-11"
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const divider = event.currentTarget;
        const bounds = divider.getBoundingClientRect();
        pointer.current = { id: event.pointerId, offset: event.clientX - bounds.left };
        divider.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const drag = pointer.current;
        const divider = event.currentTarget;
        const bounds = divider.parentElement?.getBoundingClientRect();
        if (!bounds || drag?.id !== event.pointerId) return;
        const usableWidth = bounds.width - divider.offsetWidth;
        if (usableWidth <= 0) return;
        const share = Math.round(100 * (event.clientX - bounds.left - drag.offset) / usableWidth);
        onChange(share <= 10 ? 0 : share >= 90 ? 100 : Math.max(MIN_ESTIMATE_SHARE, Math.min(MAX_ESTIMATE_SHARE, share)));
      }}
      onLostPointerCapture={() => { pointer.current = null; }}
      onDoubleClick={() => onChange(60)}
      onKeyDown={(event) => {
        switch (event.key) {
          case 'ArrowLeft': onChange(value <= MIN_ESTIMATE_SHARE ? 0 : Math.min(MAX_ESTIMATE_SHARE, Math.max(MIN_ESTIMATE_SHARE, value - 5))); break;
          case 'ArrowRight': onChange(value >= MAX_ESTIMATE_SHARE ? 100 : Math.min(MAX_ESTIMATE_SHARE, Math.max(MIN_ESTIMATE_SHARE, value + 5))); break;
          case 'Home': onChange(0); break;
          case 'End': onChange(100); break;
          default: return;
        }
        event.preventDefault();
      }}
    >
      <span className="pointer-events-none absolute inset-y-0 w-px bg-gray-700 group-hover:bg-accent-500" />
      <GripVertical aria-hidden="true" className="pointer-events-none relative h-9 w-4 rounded-md bg-gray-800 py-1" />
    </div>
  );
}
