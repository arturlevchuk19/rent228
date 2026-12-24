import { useState } from 'react';
import { Sun, Moon, Search, ChevronDown, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';

export function EmployeeFilter({ people, value, onChange, disabled }: {
  people: Map<string, string>; value: string; onChange: (id: string) => void; disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().trim().split(/\s+/);
  const items = [...people].filter(([, name]) => words.every(word => name.toLowerCase().includes(word)))
    .sort((a,b) => a[1].localeCompare(b[1], 'ru'));
  return <details className="relative min-w-0 flex-1 basis-52" onToggle={event => {
    if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
    else setQuery('');
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key === 'Escape') {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-gray-700 bg-gray-900 px-3 text-sm">
      <Search size={16} className="shrink-0 text-gray-400" />
      <span className="flex-1 truncate">{people.get(value) || 'Все сотрудники'}</span><ChevronDown size={16} />
    </summary>
    <div className="absolute inset-x-0 top-full z-40 mt-1 rounded-xl border border-gray-700 bg-gray-900 p-2 text-sm shadow-xl">
      <input type="search" aria-label="Поиск по ФИО" placeholder="Поиск по ФИО" className="mb-1 min-h-11 w-full rounded-lg bg-gray-950 px-3"
        value={query} onChange={event => setQuery(event.target.value)} />
      <div className="max-h-60 overflow-y-auto">
        {[['', 'Все сотрудники'], ...items].map(([id, name]) =>
          <button type="button" key={id} disabled={disabled} aria-pressed={id === value}
            className="block min-h-10 w-full rounded-lg px-2 text-left hover:bg-gray-800 aria-pressed:text-accent-300"
            onClick={event => {
              const menu = event.currentTarget.closest('details')!;
              menu.open = false;
              menu.querySelector('summary')?.focus();
              onChange(id);
            }}>{name}</button>)}
        {!items.length && <p className="p-2 text-gray-400">Совпадений нет</p>}
      </div>
    </div>
  </details>;
}

export function GridControls({ light, setLight, compact, setCompact, collapsed, changeAll, disabled }: {
  light: boolean; setLight: (value: boolean) => void;
  compact: boolean; setCompact: (value: boolean) => void; collapsed: boolean;
  changeAll: (collapse: boolean) => void; disabled: boolean;
}) {
  const Icon = collapsed ? ChevronsUpDown : ChevronsDownUp;
  return <div className="flex flex-wrap items-center gap-2 text-xs">
    <div role="group" aria-label="Тема таблицы" className="flex rounded-lg bg-gray-950 p-1">
      {[{ label: 'Тёмная', Icon: Moon }, { label: 'Светлая', Icon: Sun }].map(({ label, Icon }, i) =>
        <button key={label} type="button" aria-pressed={light === (i === 1)} onClick={() => setLight(i === 1)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-gray-300 aria-pressed:bg-gray-800 aria-pressed:text-accent-300">
          <Icon aria-hidden="true" size={14} />{label}
        </button>)}
    </div>
    <div role="group" aria-label="Плотность таблицы" className="flex rounded-lg bg-gray-950 p-1">
      {['Компактно', 'Подробно'].map((name, i) => <button key={name} type="button" aria-pressed={compact === (i === 0)}
        className="min-h-9 rounded-md px-2 text-gray-300 aria-pressed:bg-gray-800 aria-pressed:text-accent-300"
        onClick={() => setCompact(i === 0)}>{name}</button>)}
    </div>
    {!disabled && <button type="button" className="flex min-h-10 items-center gap-1 px-2 text-gray-300 hover:text-white"
      onClick={() => changeAll(!collapsed)}><Icon size={16} />{collapsed ? 'Развернуть все' : 'Свернуть все'}</button>}
  </div>;
}
