import { useId, useRef, useState } from 'react';
import { Highlighter } from 'lucide-react';
import { BUDGET_MARKER_COLORS } from '../lib/budgetCoefficientGroups';
import type { AccountingMarkerColor } from '../lib/employeeClaims';
import { getErrorMessage } from '../lib/errors';

const colorNames = {
  '#fef08a': 'Жёлтый',
  '#fdba74': 'Оранжевый',
  '#ef4444': 'Красный',
  '#86efac': 'Зелёный',
  '#7dd3fc': 'Голубой',
  '#c4b5fd': 'Фиолетовый',
} satisfies Record<AccountingMarkerColor, string>;

export function AccountingEventMarker({ color, onSave }: {
  color: AccountingMarkerColor | null;
  onSave: (color: AccountingMarkerColor | null) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const paletteId = useId();

  async function select(next: AccountingMarkerColor | null) {
    if (saving) return;
    if (next === color) {
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(next);
      setOpen(false);
      trigger.current?.focus();
    } catch (caught) {
      setError(getErrorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  return <div className={`relative shrink-0 ${open ? 'z-20' : 'z-10'}`}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }}>
    <button ref={trigger} type="button" aria-label="Маркер мероприятия" title="Маркер мероприятия"
      aria-expanded={open} aria-controls={open ? paletteId : undefined}
      className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-yellow-300"
      style={color ? { color } : undefined}
      onClick={() => { setOpen(!open); setError(''); }}>
      <Highlighter aria-hidden="true" className="h-4 w-4" />
    </button>
    {open && <div id={paletteId} className="absolute right-0 top-full grid w-40 grid-cols-3 gap-1 rounded-lg border border-gray-700 bg-gray-900 p-2 shadow-lg">
      {BUDGET_MARKER_COLORS.map(option => <button key={option} type="button" aria-label={colorNames[option]}
        aria-pressed={option === color} aria-disabled={saving} onPointerDown={event => event.preventDefault()} onClick={() => void select(option)}
        className="flex h-11 items-center justify-center rounded hover:bg-gray-800">
        <span aria-hidden="true" className={`h-5 w-5 rounded ${option === color ? 'ring-2 ring-white ring-offset-2 ring-offset-gray-900' : ''}`}
          style={{ backgroundColor: option }} />
      </button>)}
      <button type="button" aria-disabled={saving} onPointerDown={event => event.preventDefault()} onClick={() => void select(null)}
        className="col-span-3 min-h-11 rounded text-xs text-gray-200 hover:bg-gray-800">Снять отметку</button>
      {error && <p role="alert" className="col-span-3 break-words p-1 text-xs text-red-300">Не удалось сохранить отметку. {error}</p>}
    </div>}
  </div>;
}
