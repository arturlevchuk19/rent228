import { LoadingSkeleton } from '../components/LoadingSkeleton';
import type { EventsCalendarView } from '../lib/eventsPreferences';
import { canAccess } from '../lib/roles';
import { MobileHeaderContent } from '../components/MobileHeaderContent';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronDown, X } from 'lucide-react';
import { getEvents, type Event } from '../lib/events';
import { dateFromDay, dayNumber, calendarPeriodWeeks, weekSegments } from '../lib/calendar';
import { useAuth } from '../contexts/authContext';
import { minskToday } from '../lib/employeeClaimMath';

const months = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const shortMonths = ['Янв.', 'Февр.', 'Март', 'Апр.', 'Май', 'Июнь', 'Июль', 'Авг.', 'Сент.', 'Окт.', 'Нояб.', 'Дек.'];
const statuses: Record<string, string> = {
  'Запрос': 'bg-accent-900 text-accent-200 ring-1 ring-inset ring-accent-700',
  'Отменено': 'bg-red-950 text-red-200 ring-1 ring-inset ring-red-900',
  'Подтверждено': 'bg-emerald-950 text-emerald-200 ring-1 ring-inset ring-emerald-800', 'Выполнено': 'bg-gray-800 text-gray-300 line-through'
};
const formatDate = (value: string) => {
  const day = dayNumber(value);
  return day === null ? 'Дата не указана' : dateFromDay(day).toLocaleDateString('ru-RU', { timeZone: 'UTC' });
};
interface CalendarProps {
  refreshSignal?: number;
  eventsData?: Event[];
  initialView?: EventsCalendarView;
  onViewChange?: (view: EventsCalendarView) => void;
  listContent?: ReactNode;
  toolbarActions?: ReactNode;
  hideHeader?: boolean;
  selectedPeriod?: { year: number; month: number; day?: number };
  onPeriodChange?: (period: { year: number; month: number; day?: number }) => void;
  onRangeChange?: (start: number, end: number) => void;
  monthFilter?: boolean;
  onEventFormOpen?: (event: Event) => void;
  onSpecificationOpen?: (eventId: string) => void;
}
export function Calendar({ onEventFormOpen, onSpecificationOpen, refreshSignal = 0, eventsData, hideHeader = false, selectedPeriod, onPeriodChange, onRangeChange, listContent, toolbarActions, initialView = 'month', onViewChange, monthFilter = false }: CalendarProps) {
  const { user } = useAuth();
  const [today] = useState(() => {
    if (!monthFilter) return new Date();
    const [year, month, day] = minskToday().split('-').map(Number);
    return new Date(year, month - 1, day);
  });
  const [month, setMonth] = useState(selectedPeriod?.month ?? today.getMonth());
  const [year, setYear] = useState(selectedPeriod?.year ?? today.getFullYear());
  const [view, setView] = useState<EventsCalendarView>(initialView);
  const [day, setDay] = useState(() => selectedPeriod?.day ?? (selectedPeriod && (selectedPeriod.year !== today.getFullYear() || selectedPeriod.month !== today.getMonth()) ? 1 : today.getDate()));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(year);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement>(null);
  const selectedMonthRef = useRef<HTMLButtonElement>(null);
  const [events, setEvents] = useState<Event[]>(eventsData ?? []);
  const [loading, setLoading] = useState(!monthFilter && eventsData === undefined);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Event | null>(null);
  const [attempt, setAttempt] = useState(0);
  const hasLoaded = useRef(false);
  useEffect(() => {
    if (monthFilter) return;
    if (eventsData !== undefined) {
      setEvents(eventsData); setLoading(false); setError('');
      return;
    }
    let active = true;
    if (!hasLoaded.current) setLoading(true);
    setError('');
    getEvents().then(data => { if (active) { setEvents(data.filter(event => event.status !== 'Отменено')); hasLoaded.current = true; } })
      .catch(() => { if (active) setError('Не удалось загрузить мероприятия'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt, refreshSignal, eventsData, monthFilter]);
  const externalYear = selectedPeriod?.year;
  const externalMonth = selectedPeriod?.month;
  const externalDay = selectedPeriod?.day;
  useEffect(() => {
    if (externalYear === undefined || externalMonth === undefined) return;
    // A parent echo of an internal move must preserve its chosen day.
    if (externalYear !== year || externalMonth !== month || (externalDay !== undefined && externalDay !== day)) {
      setYear(externalYear); setMonth(externalMonth); setDay(externalDay ?? 1);
    }
  // Synchronize only an actual external period change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalYear, externalMonth, externalDay]);
  useEffect(() => {
    if (!selected) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelected(null); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [selected]);
  useEffect(() => {
    if (!pickerOpen) return;
    selectedMonthRef.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPickerOpen(false);
        pickerButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [pickerOpen]);
  const moveMonth = (direction: number) => {
    const next = view === 'month' ? new Date(year, month + direction, 1) : new Date(year, month, day + direction * (view === 'fortnight' ? 14 : view === 'week' ? 7 : 1));
    setDay(next.getDate());
    setMonth(next.getMonth());
    setYear(next.getFullYear());
    onPeriodChange?.({ year: next.getFullYear(), month: next.getMonth(), day: next.getDate() });
    setPickerOpen(false);
  };
  const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86400000;
  const anchor = Date.UTC(year, month, day) / 86400000;
  const weeks = calendarPeriodWeeks(year, month, day, view);
  const columns = view === 'day' ? 1 : 7;
  const rangeStart = view === 'month' ? Date.UTC(year, month, 1) / 86400000 : weeks[0];
  const rangeEnd = view === 'month' ? Date.UTC(year, month + 1, 0) / 86400000 : weeks[weeks.length - 1] + columns - 1;
  useEffect(() => { onRangeChange?.(rangeStart, rangeEnd); }, [rangeStart, rangeEnd, onRangeChange]);
  const rangeLabel = view === 'month' ? `${months[month]} ${year}` : view === 'day' ? `${day} ${shortMonths[month].toLowerCase()} ${year}` : `${dateFromDay(rangeStart).getUTCDate()}${dateFromDay(rangeStart).getUTCMonth() !== dateFromDay(rangeEnd).getUTCMonth() ? ' ' + shortMonths[dateFromDay(rangeStart).getUTCMonth()].toLowerCase() : ''}—${dateFromDay(rangeEnd).getUTCDate()} ${shortMonths[dateFromDay(rangeEnd).getUTCMonth()].toLowerCase()}`;
  const count = events.filter(event => {
    const start = dayNumber(event.event_date);
    if (start === null) return false;
    const end = Math.max(start, dayNumber(event.event_end_date || '') ?? start);
    return start <= rangeEnd && end >= rangeStart;
  }).length;
  const canEdit = canAccess(user, 'events');
  return <div className={monthFilter ? 'min-w-0' : 'flex h-full min-h-0 min-w-0 flex-col gap-2'}>
    <header hidden={!hideHeader && !monthFilter} className="shrink-0">
      {!hideHeader && !monthFilter && <div className="flex items-center gap-2"><CalendarDays className="h-6 w-6 text-accent-500" /><h1 className="text-2xl font-bold text-white">Календарь</h1></div>}
      <div className="flex flex-wrap items-center gap-2">
        <CalendarPeriodContainer inline={hideHeader || monthFilter}><div ref={pickerRef} className={`relative flex w-full min-w-0 items-center gap-1 ${monthFilter && toolbarActions ? '' : 'sm:w-fit'} ${listContent ? 'flex-wrap sm:flex-nowrap' : ''}`}>
          <button ref={pickerButtonRef} type="button" aria-haspopup="dialog" aria-expanded={pickerOpen} aria-controls="calendar-month-picker" onClick={() => {
            if (!pickerOpen) setPickerYear(year);
            setPickerOpen(value => !value);
          }} className={`min-w-0 flex-1 truncate sm:min-w-44 rounded-lg border border-gray-700 bg-gray-900 px-2 sm:px-4 py-2 text-left text-sm sm:text-base font-medium text-white hover:border-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 ${listContent ? 'basis-[calc(100%_-_6rem)] sm:basis-auto' : ''} ${monthFilter && toolbarActions ? 'sm:flex-none' : ''}`}>
            {rangeLabel}<ChevronDown className={`ml-2 inline h-4 w-4 transition-transform ${pickerOpen ? 'rotate-180' : ''}`} />
          </button>
          <button type="button" aria-label={monthFilter ? 'Предыдущий месяц' : 'Предыдущий период'} disabled={year === 100 && month === 0} onClick={() => moveMonth(-1)} className="shrink-0 flex h-11 w-11 items-center justify-center rounded-lg text-gray-300 hover:bg-gray-800 hover:text-white disabled:opacity-30"><ChevronLeft className="h-5 w-5" /></button>
          <button type="button" aria-label={monthFilter ? 'Следующий месяц' : 'Следующий период'} disabled={year === 9999 && month === 11} onClick={() => moveMonth(1)} className="shrink-0 flex h-11 w-11 items-center justify-center rounded-lg text-gray-300 hover:bg-gray-800 hover:text-white disabled:opacity-30"><ChevronRight className="h-5 w-5" /></button>
          {hideHeader && <button type="button" onClick={() => { setMonth(today.getMonth()); setYear(today.getFullYear()); setDay(today.getDate()); onPeriodChange?.({ year: today.getFullYear(), month: today.getMonth(), day: today.getDate() }); setPickerOpen(false); }} className="min-h-11 shrink-0 rounded-lg border border-gray-700 px-2 text-sm text-gray-300 hover:bg-gray-800">Сегодня</button>}
          {toolbarActions && <div className="contents" onPointerDown={() => setPickerOpen(false)}>{toolbarActions}</div>}
          {pickerOpen && <div id="calendar-month-picker" role="dialog" aria-label="Выбор месяца и года" onPointerDown={event => event.stopPropagation()} className={`fixed left-4 right-4 top-14 z-30 mt-2 w-auto sm:absolute sm:top-full sm:w-96 max-h-[calc(100dvh-5rem)] overflow-y-auto max-w-[calc(100vw-2rem)] rounded-2xl border border-gray-700 bg-gray-900 p-3 shadow-2xl ${monthFilter ? 'sm:left-0 sm:right-auto' : 'sm:left-auto sm:right-0'}`}>
            {!monthFilter && <div role="group" aria-label="Период календаря" className="mb-3 grid grid-cols-4 gap-1 rounded-xl border border-gray-700 bg-gray-950 p-1">
              {([['month', 'Месяц'], ['fortnight', '2 недели'], ['week', 'Неделя'], ['day', 'День']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={view === value} onClick={() => {
                setView(value); onViewChange?.(value);
                if (value === 'week' || value === 'fortnight') {
                  setYear(today.getFullYear()); setMonth(today.getMonth()); setDay(today.getDate());
                  onPeriodChange?.({year: today.getFullYear(), month: today.getMonth(), day: today.getDate()});
                }
              }} className={`min-h-12 rounded-lg px-1 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-400 ${view === value ? 'bg-gray-900 text-gray-100' : 'text-gray-400 hover:text-white'}`}>{label}</button>)}
            </div>}
            <div className="mb-4 flex items-center justify-between gap-3 px-1 py-2">
              <button type="button" aria-label="Предыдущий год" disabled={pickerYear <= 100} onClick={() => setPickerYear(value => value - 1)} className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-white disabled:opacity-30"><ChevronLeft className="h-6 w-6" /></button>
              <span aria-live="polite" className="text-2xl font-semibold text-gray-100">{pickerYear}</span>
              <button type="button" aria-label="Следующий год" disabled={pickerYear >= 9999} onClick={() => setPickerYear(value => value + 1)} className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-white disabled:opacity-30"><ChevronRight className="h-6 w-6" /></button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {shortMonths.map((name, index) => <button key={name} ref={index === month ? selectedMonthRef : undefined} type="button" aria-label={`${months[index]} ${pickerYear}`} aria-pressed={month === index && year === pickerYear} onClick={() => {
                setMonth(index); setYear(pickerYear); setDay(1); onPeriodChange?.({ year: pickerYear, month: index, day: 1 });
                if (monthFilter) { setPickerOpen(false); pickerButtonRef.current?.focus(); }
              }} className={`rounded-xl px-2 py-4 text-lg font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-400 ${month === index && year === pickerYear ? 'bg-accent-500/15 font-semibold text-accent-300' : 'text-gray-200 hover:bg-gray-800'}`}>{name}</button>)}
            </div>
            <button type="button" onClick={() => { setPickerOpen(false); pickerButtonRef.current?.focus(); }} className="mt-3 min-h-11 w-full rounded-lg bg-accent-500 text-sm font-semibold text-gray-950 hover:bg-accent-400">Готово</button>
          </div>}
        </div></CalendarPeriodContainer>
      </div>
    </header>
    {!monthFilter && !listContent && <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400">{Object.entries(statuses).map(([status, color]) => <span key={status} className="flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-full ${color}`} />{status}</span>)}</div>}
    {!monthFilter && !listContent && !loading && !error && <p className="shrink-0 text-xs text-gray-400">{count ? `Мероприятий за период: ${count}` : 'За этот период мероприятий нет'}</p>}
    {monthFilter ? null : listContent ? <div className="min-h-0 flex-1 overflow-y-auto">{listContent}</div> : loading ? <LoadingSkeleton shape="calendar" label="Загрузка календаря..." /> : error ? <div role="alert" className="rounded-lg border border-red-900 p-6 text-red-300">{error}<button type="button" onClick={() => setAttempt(value => value + 1)} className="ml-3 underline">Повторить</button></div> : <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-700 bg-gray-900">
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="grid shrink-0 border-b border-gray-700" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{Array.from({length: columns}, (_, index) => dateFromDay((view === 'month' ? weeks[0] : anchor) + index).toLocaleDateString('ru-RU', {weekday: columns === 1 ? 'long' : 'short', timeZone:'UTC'})).map((day, index) => <div key={day} className={`py-1 sm:py-2 text-center text-xs font-medium uppercase ${[0,6].includes(dateFromDay((view === 'month' ? weeks[0] : anchor) + index).getUTCDay()) ? 'text-gray-500' : 'text-gray-300'}`}>{day}</div>)}</div>
          <div className="grid min-h-0 flex-1" style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
          {weeks.map(week => {
            const segments = weekSegments(events, week, columns);
            return <div key={week} className="relative min-h-0 min-w-0 overflow-hidden border-b border-gray-700 last:border-b-0">
              <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>{Array.from({ length: columns }, (_, index) => {
                const day = week + index; const date = dateFromDay(day);
                const current = date.getUTCMonth() === month;
                return <div key={day} className={`border-r border-gray-800 p-0.5 sm:p-1 last:border-r-0 ${!current ? 'bg-black/20' : [0,6].includes(date.getUTCDay()) ? 'bg-gray-950/30' : ''}`}><span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs ${day === todayDay ? 'bg-accent-500 font-bold text-gray-950' : current ? 'text-gray-200' : 'text-gray-500'}`}>{date.getUTCDate()}</span></div>;
              })}</div>
              <div className="calendar-events-scroll absolute inset-x-0 bottom-0 top-7 overflow-x-hidden overflow-y-auto overscroll-contain" tabIndex={segments.length ? 0 : undefined} aria-label="Мероприятия периода — прокрутите для просмотра остальных">
              <div className="grid min-w-0 gap-y-0.5 pb-1" style={{ gridAutoRows: 32, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
                {segments.map(segment => <button key={segment.event.id} type="button" onClick={() => setSelected(segment.event)} title={`${segment.event.name || segment.event.event_type}\n${formatDate(segment.event.event_date)} — ${formatDate(segment.event.event_end_date || segment.event.event_date)}${segment.event.venues?.name ? `\n${segment.event.venues.name}` : ''}`} style={{ gridColumn: `${segment.start + 1} / ${segment.end + 2}`, gridRow: segment.lane + 1 }} className={`mx-px min-w-0 truncate px-0.5 sm:px-2 text-left text-xs font-medium hover:brightness-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${statuses[segment.event.status] || 'bg-accent-900 text-accent-200'} ${segment.continuesBefore ? 'rounded-l-none' : 'rounded-l-md'} ${segment.continuesAfter ? 'rounded-r-none' : 'rounded-r-md'}`}>
                  {segment.continuesBefore && '‹ '}{segment.event.venues?.name || 'Место не указано'}{segment.continuesAfter && ' ›'}
                </button>)}
              </div>
              </div>
            </div>;
          })}
          </div>
        </div>
      </div>
    </>}
    {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setSelected(null)}>
      <section role="dialog" aria-modal="true" aria-labelledby="calendar-event-title" className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl border border-gray-700 bg-gray-900 p-5 shadow-xl" onClick={event => event.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-3"><h2 id="calendar-event-title" className="text-xl font-semibold text-white">{selected.name || selected.event_type || 'Мероприятие'}</h2><button autoFocus type="button" aria-label="Закрыть" onClick={() => setSelected(null)} className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800"><X className="h-5 w-5" /></button></div>
        <div className="space-y-3 text-sm text-gray-300"><p>{formatDate(selected.event_date)}{selected.event_end_date && selected.event_end_date !== selected.event_date ? ` — ${formatDate(selected.event_end_date)}` : ''}</p><p><span className={`mr-2 inline-block h-2.5 w-2.5 rounded-full ${statuses[selected.status] || 'bg-accent-900 text-accent-200'}`} />{selected.status}</p>{selected.venues?.name && <p>Площадка: {selected.venues.name}</p>}{selected.event_type && <p>Тип: {selected.event_type}</p>}{selected.notes && <p className="whitespace-pre-wrap">{selected.notes}</p>}</div>
        <div className="mt-5 flex flex-wrap gap-2">{canEdit && onEventFormOpen && <button type="button" onClick={() => { onEventFormOpen(selected); setSelected(null); }} className="rounded-lg bg-accent-500 px-4 py-3 text-sm font-semibold text-gray-950 hover:bg-accent-400">Открыть мероприятие</button>}{selected.status === 'Подтверждено' && canAccess(user, 'specifications') && onSpecificationOpen && <button type="button" onClick={() => { onSpecificationOpen(selected.id); setSelected(null); }} className="rounded-lg border border-gray-700 px-4 py-2 text-sm text-white hover:bg-gray-800">Спецификация</button>}</div>
      </section>
    </div>}
  </div>;
}

function CalendarPeriodContainer({ inline, children }: { inline: boolean; children: ReactNode }) {
  return inline ? <>{children}</> : <MobileHeaderContent slot="title">{children}</MobileHeaderContent>;
}
