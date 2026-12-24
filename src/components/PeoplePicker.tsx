import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export function PeoplePicker({ children, title, onClose, drawer, fixedHeader, closeLabel = 'Закрыть выбор людей' }: { children: ReactNode; title: string; onClose: () => void; drawer?: boolean; fixedHeader?: boolean; closeLabel?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current; const previous = document.activeElement as HTMLElement | null; element?.showModal(); return () => { element?.close(); previous?.focus({ preventScroll: true }); }; }, []);
  return createPortal(
    <dialog ref={dialog} aria-label={title}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
      className={drawer ? 'work-drawer fixed inset-y-0 left-auto right-0 m-0 h-[100dvh] max-h-none w-full max-w-[28rem] flex-col overflow-hidden border-l border-gray-700 bg-gray-900 p-5 text-gray-100 shadow-xl backdrop:bg-black/40 open:flex' : `m-auto max-h-[90dvh] w-[calc(100%_-_1rem)] max-w-lg rounded-2xl border border-gray-700 bg-gray-900 p-4 text-gray-200 backdrop:bg-black/70 ${
        fixedHeader ? 'open:flex flex-col overflow-hidden' : 'overflow-y-auto'
      }`}>
      <header className="mb-4 flex shrink-0 items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{title}</h3>
        <button type="button" onClick={onClose} aria-label={closeLabel}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg p-2 text-gray-400 hover:bg-gray-800">
          <X className="h-5 w-5" />
        </button>
      </header>
      {fixedHeader || drawer ? <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div> : children}
    </dialog>, document.body);
}
