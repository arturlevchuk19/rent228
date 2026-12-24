import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { ProjectPerson } from '../lib/eventProject';
import { personWorkAmount } from '../lib/eventPeople';

export function AccountingWorkDrawer({ eventName, category, person, children, onClose, onSave, error }: {
  eventName: string; category: string; person: ProjectPerson; children: ReactNode;
  onClose: () => void; onSave: () => void; error?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => { dialog.close(); trigger?.focus({ preventScroll: true }); };
  }, []);
  return createPortal(<dialog ref={ref} aria-label="Редактирование работы"
    onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose(); }}
    className="work-drawer fixed inset-y-0 left-auto right-0 m-0 h-[100dvh] max-h-none w-full max-w-none border-l border-gray-700 bg-gray-900 p-0 text-gray-100 shadow-2xl backdrop:bg-black/25 sm:w-[var(--work-drawer-width)]">
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-gray-800 px-5 py-3">
        <h2 className="text-lg font-semibold">Редактирование работы</h2>
        <button type="button" aria-label="Закрыть" onClick={onClose} className="grid h-11 w-11 place-items-center rounded-lg text-gray-300 hover:bg-gray-800"><X size={20} /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-5">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gray-800 text-accent-300">{initials(person.name)}</span>
          <div className="min-w-0 break-words"><h3 className="font-semibold">{person.name || 'Новый участник'}</h3>
            <p className="text-sm text-gray-400">{eventName} · {category}</p></div>
        </div>
        {children}
        <output className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-accent-900 p-4 text-sm">
          Итоговая сумма <strong className="text-xl tabular-nums text-accent-300">{personWorkAmount(person).toLocaleString('ru-RU')} BYN</strong>
        </output>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </div>
      <footer className="flex gap-3 border-t border-gray-800 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-sm font-semibold">
        <button type="button" className="min-h-11 rounded-xl border border-gray-700 px-4" onClick={onClose}>Отмена</button>
        <button type="button" className="min-h-11 flex-1 rounded-xl bg-accent-500 px-2 text-gray-950 hover:bg-accent-400 disabled:opacity-50" disabled={!!error} onClick={onSave}>Сохранить изменения</button>
      </footer>
    </div>
  </dialog>, document.body);
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
}
