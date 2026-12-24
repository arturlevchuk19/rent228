import type { ClaimLine, EmployeeClaim } from '../lib/employeeClaims';
import { accountingLines } from '../lib/accountingSummary';
import { AccountingWorkDrawer, initials } from './AccountingWorkDrawer';
import { searchInputProps } from '../lib/searchInput';
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Plus, Pencil, Trash2, ArrowLeft, Copy, ChevronDown, GripVertical, Truck } from 'lucide-react';
import { isAssignablePersonnel, type Personnel } from '../lib/personnel';
import type { EventBudget } from '../lib/eventBudgets';
import { validContractAmount, journeyDrivers, newProjectId, type PeopleWorkOrder, type ProjectPerson, type ProjectTransport, type ProjectTrip } from '../lib/eventProject';
import { addWorkPeople, supportsWorkDates, sameWorkDay, hasWorkAssignment, deliveryCategory, deliveryWorksAfterTransport, driverMileagePayout, isRoadWork, transportCost, vehiclePayout, peopleWorkRate, personWorkAmount, personWorkHours, personWorkPeriod, personWorkQuantity, peopleWorkBalance, rateForWorkAmount, copyPeopleToWork, withLoadingWorks, accountingWorkOptions, accountingWorkGroupId, accountingWorkOrder, installationCategoryId, moveWorkId, type BudgetPeopleWork, type PeopleWork, type PeopleDirectoryEntry } from '../lib/eventPeople';
import { accountingWorkLabel, installationWorkName, isCombinedInstallationWork, isInstallationGroupWork, workNameKey } from '../lib/installationWork';
import { dayNumber } from '../lib/calendar';
import { EventDeliveryVehicleForm } from './EventDeliveryVehicleForm';
import { EventDriverTrip } from './EventDriverTrip';
import { ProjectSection } from './ProjectSection';
import { PeoplePicker } from './PeoplePicker';
import { useBudgetTouchDrag, type BudgetDragSource } from '../lib/useBudgetTouchDrag';

const input = 'min-h-11 w-full min-w-0 rounded-lg border border-gray-700 bg-gray-950/50 px-3 py-2 text-sm text-gray-200 outline-none focus:border-accent-500';
function ContractFields({ amount, onChange, multiple = false }: {
  amount?: string; onChange: (value?: string) => void; multiple?: boolean;
}) {
  return <div className="space-y-2">
    <label className="flex min-h-11 items-center gap-2 text-sm text-gray-200">
      <input type="checkbox" className="h-4 w-4 accent-accent-500" checked={amount !== undefined}
        onChange={event => onChange(event.target.checked ? '' : undefined)} />
      Субподряд (оплачено по договору)
    </label>
    {amount !== undefined && <label className="block space-y-1 text-xs text-gray-400">
      <span>{multiple ? 'Сумма на каждого человека, BYN' : 'Сумма по договору, BYN'}</span>
      <input inputMode="decimal" required placeholder="0,00" className={input} value={amount}
        onChange={event => onChange(event.target.value)} />
      <span className="block">{amount && !validContractAmount(amount) ? 'Введите положительную сумму с точностью до копеек.' : 'Учитывается в работах, исключается из выплат.'}</span>
    </label>}
  </div>;
}

const emptyPeriod = { starts_at: '', ends_at: '' };
const insetInput = `${input} block min-h-14 pt-6 pb-1.5`;
const insetLabel = 'pointer-events-none absolute inset-x-3 top-1.5 truncate text-xs text-gray-400';
const money = (value: number) => value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sameName = (a: string, b: string) => workNameKey(a) === workNameKey(b);
const orderKey = { category: 'categories', item: 'installation' } as const;
const emptyWorkOrder: PeopleWorkOrder = { categories: [], installation: [] };
type DragType = BudgetDragSource['type'];
type RoadCalculation = Pick<ProjectPerson, 'hours' | 'days' | 'rate' | 'starts_at' | 'ends_at'>;
const emptyRoad: RoadCalculation = { ...emptyPeriod, hours: undefined, days: undefined, rate: '' };

function RoadWorkFields({ value, onChange, eventDate, editable = true, showPrices }: {
  value: RoadCalculation; onChange: (change: Partial<RoadCalculation>) => void; eventDate: string; editable?: boolean; showPrices: boolean;
}) {
  const daily = value.days !== undefined;
  const quantityKey = daily ? 'days' : 'hours';
  const period = personWorkPeriod(value, eventDate);
  return <div className="grid grid-cols-2 gap-2">
    <label className="block min-w-0 space-y-1 text-xs text-gray-400">
      Тип ставки
      <select value={quantityKey} disabled={!editable} className={input}
        onChange={event => onChange({
          starts_at: undefined, ends_at: undefined,
          hours: undefined,
          days: event.target.value === 'days' ? '' : undefined,
        })}>
        <option value="hours">Почасовая</option><option value="days">Дневная</option>
      </select>
    </label>
    {daily ? <label className="block min-w-0 space-y-1 text-xs text-gray-400">
      Количество дней
      <input type="number" inputMode="decimal" min="0" step="any" disabled={!editable} value={value.days ?? ''}
        onChange={event => onChange({ days: event.target.value })} className={input} />
    </label> : <div className="col-span-2 grid min-w-0 gap-2 min-[540px]:grid-cols-2">
      <label className="block min-w-0 space-y-1 text-xs text-gray-400">С
        <input aria-label="С — начало дороги" type="datetime-local" disabled={!editable} value={period.starts_at}
          onChange={event => onChange({ ...period, starts_at: event.target.value, hours: undefined })} className={input} />
      </label>
      <label className="block min-w-0 space-y-1 text-xs text-gray-400">По
        <input aria-label="По — окончание дороги" type="datetime-local" disabled={!editable} value={period.ends_at}
          onChange={event => onChange({ ...period, ends_at: event.target.value, hours: undefined })} className={input} />
      </label>
    </div>}
    {showPrices && <>
      <label className="block min-w-0 space-y-1 text-xs text-gray-400">
        {daily ? 'Ставка, BYN/день' : 'Ставка, BYN/час'}
        <input type="number" inputMode="decimal" min="0" step="any" disabled={!editable}
          value={value.rate} onChange={event => onChange({ rate: event.target.value })} className={input} />
      </label>
      <div className="space-y-1 text-xs text-gray-400">
        <span className="block">Сумма, BYN</span>
        <output className="flex min-h-11 items-center px-3 text-sm tabular-nums text-gray-100">{money(personWorkAmount(value))}</output>
      </div>
    </>}
  </div>;
}

export interface StaffTemplate { id: string; name: string; personnel_ids: string[] }
export function EventPeoplePanel({ workSummary, people, personnel, assigned, works, editable, error, onChange, budgets = [], selectedBudgetId = '', onBudgetChange, customWorks = [], onCustomWorksChange, workOrder = emptyWorkOrder, onWorkOrderChange, loadingWorks = false, catalogWorks = [], showPrices = true, eventDate = '', transport = [], onTransportChange, manualCategoryPrices = false, eventName = '', transportOnly = false, templates = [], onSaveTemplate, claims = [], onOpenClaim }: {
  workSummary?: React.ReactNode;
  people: ProjectPerson[]; personnel: PeopleDirectoryEntry[]; assigned: Pick<Personnel, 'id' | 'full_name' | 'employment_type'>[]; works: BudgetPeopleWork[];
  catalogWorks?: PeopleWork[];
  claims?: EmployeeClaim[]; onOpenClaim?: (claim: EmployeeClaim) => void;
  templates?: StaffTemplate[]; onSaveTemplate?: (name: string, ids: string[]) => Promise<void>;
  manualCategoryPrices?: boolean; eventName?: string; transportOnly?: boolean;
  transport?: ProjectTransport[]; onTransportChange?: (rows: ProjectTransport[]) => void;
  showPrices?: boolean;
  eventDate?: string;
  editable: boolean; error: string; onChange: (people: ProjectPerson[]) => void;
  budgets?: EventBudget[]; selectedBudgetId?: string; onBudgetChange?: (id: string) => void;
  customWorks?: PeopleWork[]; onCustomWorksChange?: (works: PeopleWork[]) => void; loadingWorks?: boolean;
  workOrder?: PeopleWorkOrder; onWorkOrderChange?: (order: PeopleWorkOrder) => void;
}) {
  const [vehicleForm, setVehicleForm] = useState<{ work: PeopleWork; previous?: ProjectTransport } | null>(null);
  const [adding, setAdding] = useState(false);
  const [work, setWork] = useState<PeopleWork | null>(null);
  const [tab, setTab] = useState<'staff' | 'freelance'>('staff');
  const [selected, setSelected] = useState(new Set<string>());
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(new Set<string>());
  const [newWorkId, setNewWorkId] = useState('');
  const [newWorkAmount, setNewWorkAmount] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [templateError, setTemplateError] = useState('');
  const [templateSaving, setTemplateSaving] = useState(false);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [copySource, setCopySource] = useState<string | null>(null);
  const [copyTarget, setCopyTarget] = useState<PeopleWork | null>(null);
  const [editingPeriod, setEditingPeriod] = useState(false);
  const [road, setRoad] = useState(emptyRoad);
  const [manualDriver, setManualDriver] = useState(false);
  const [tripEditor, setTripEditor] = useState<ProjectPerson | null>(null);
  const [contractAmount, setContractAmount] = useState<string>();
  const [period, setPeriod] = useState(emptyPeriod);
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const workList = useRef<HTMLDivElement>(null);
  const draggedWork = useRef<BudgetDragSource | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const suggestedDate = dayNumber(eventDate) === null ? '' : `${eventDate}T00:00`;
  const dateField = (id: string, caption: string, accessibleLabel: string, value: string, onChange: (value: string) => void, required = false) => {
    const suggestion = activeDate === id && !value ? suggestedDate : '';
    const fieldValue = value || suggestion;
    const [day, time] = fieldValue.split('T');
    const dateText = time ? `${day.split('-').reverse().join('.')} · ${time.slice(0, 5)}` : 'Дата и время';
    return <label className="relative flex min-h-11 min-w-0 items-center gap-2 rounded-lg border border-gray-700 bg-gray-950/50 px-2.5 focus-within:border-accent-500">
      <span className="shrink-0 text-xs leading-5 text-gray-400">{caption}</span>
      <span aria-hidden="true" className="pointer-events-none hidden min-w-0 flex-1 truncate text-sm leading-5 text-gray-200 supports-[-webkit-touch-callout:none]:block">{dateText}</span>
      <input aria-label={accessibleLabel} type="datetime-local" required={required} disabled={!editable}
        value={fieldValue}
        onPointerDown={() => setActiveDate(id)}
        onFocus={() => setActiveDate(id)}
        onBlur={() => setActiveDate(current => current === id ? null : current)}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && suggestion) {
            event.preventDefault();
            onChange(suggestion);
          }
        }}
        className="block min-h-11 w-full min-w-0 flex-1 appearance-none bg-transparent py-1.5 text-sm text-gray-200 outline-none [color-scheme:dark] [&::-webkit-date-and-time-value]:min-w-0 [&::-webkit-date-and-time-value]:text-left supports-[-webkit-touch-callout:none]:absolute supports-[-webkit-touch-callout:none]:inset-0 supports-[-webkit-touch-callout:none]:h-full supports-[-webkit-touch-callout:none]:opacity-0" />
    </label>;
  };
  const validPeriod = personWorkHours(period) > 0;
  const availableWorks = accountingWorkOptions(works, customWorks, Boolean(onTransportChange || transport.length));
  const equipment = availableWorks.find(row => deliveryCategory(row.name) === 'cargo');
  const passenger = availableWorks.find(row => deliveryCategory(row.name) === 'passenger');
  const installationBudget = availableWorks.find(row => isCombinedInstallationWork(row.name));
  const hasInstallation = Boolean(installationBudget);
  const workOptions = withLoadingWorks(deliveryWorksAfterTransport(availableWorks, transport));
  const groups = new Map<string, { name: string; rows: ProjectPerson[]; budgetAmount: number; transportAmount?: number; inBudget: boolean }>();
  for (const option of workOptions) groups.set(option.id, { name: option.name, rows: [], budgetAmount: option.budgetAmount || 0, transportAmount: option.transportAmount, inBudget: works.some(row => row.id === option.id) });
  const transportGroup = (row: ProjectTransport) =>
    (row.journey && availableWorks.find(work => sameName(work.name, row.journey?.work_name ?? '')))?.id ||
    (row.category === 'passenger' ? passenger?.id ?? equipment?.id : equipment?.id);
  for (const person of people) {
    const key = accountingWorkGroupId(workOptions, person);
    const group = groups.get(key) || { name: person.work_name || 'Ранее добавленные участники', rows: [], budgetAmount: 0, inBudget: false };
    group.rows.push(person); groups.set(key, group);
  }
  const claimsByGroup = new Map<string, { claim: EmployeeClaim; line: ClaimLine; index: number; assignmentId?: string }[]>();
  for (const { claim, line, index, assignedPerson, driver, assignmentId } of accountingLines(people, transport, claims)) {
    const name = line.work_name || 'Работа';
    const key = driver ? transportGroup(driver.trip) ?? accountingWorkGroupId(workOptions, { work_name: name })
      : accountingWorkGroupId(workOptions, assignedPerson ?? { work_name: name });
    if (!groups.has(key)) groups.set(key, { name, rows: [], budgetAmount: 0, inBudget: false });
    const entries = claimsByGroup.get(key) ?? [];
    entries.push({ claim, line, index, assignmentId });
    claimsByGroup.set(key, entries);
  }
  const claimAmount = (key: string) => (claimsByGroup.get(key) ?? []).reduce((sum, row) =>
    sum + (row.assignmentId ? 0 : Number(row.line.amount) || 0), 0);
  const isInstallationGroup = (group: { name: string }) => hasInstallation && isInstallationGroupWork(group.name);
  const installationGroups = [...groups].filter(([, group]) => isInstallationGroup(group));
  const order = accountingWorkOrder(groups, hasInstallation, workOrder);
  const groupEntry = (id: string) => [id, groups.get(id)!] as const;
  const orderedGroups = order.category.flatMap(id => id === installationCategoryId ? order.item.map(groupEntry) : [groupEntry(id)]);
  const optionsById = new Map(workOptions.map(work => [work.id, work]));
  const orderedWorkOptions = orderedGroups.flatMap(([id]) => optionsById.get(id) ?? []);
  const canReorder = !transportOnly && editable && !loadingWorks && Boolean(onWorkOrderChange);
  const moveWork = (type: DragType, source: string, target: string) => {
    if (!canReorder) return;
    const key = orderKey[type];
    const next = moveWorkId(order[type], workOrder[key], source, target);
    if (next !== workOrder[key]) onWorkOrderChange?.({ ...workOrder, [key]: next });
  };
  const cancelDrag = () => { draggedWork.current = null; setDragOver(null); };
  useBudgetTouchDrag(workList, {
    enabled: canReorder,
    scrollContainer: root => root.closest('main') ?? root,
    acceptsTarget: (source, target) => source.type === target.dataset.accountingOrderType && source.id !== target.dataset.accountingOrderId,
    onStart: source => { draggedWork.current = source; },
    onDrop: async (targetItem, targetCategory) => {
      const source = draggedWork.current;
      if (!source) return;
      const target = source.type === 'item' ? targetItem : targetCategory?.id;
      if (target) moveWork(source.type, source.id, target);
    },
    onCancel: cancelDrag,
    onError: cancelDrag,
  });
  const dropTarget = (type: DragType, id: string) => {
    const sourceMatches = () => canReorder && draggedWork.current?.type === type && draggedWork.current.id !== id;
    return {
      'data-accounting-order-type': type,
      'data-accounting-order-id': id,
      ...(type === 'category' ? { 'data-budget-drop-group': JSON.stringify({ type, id }) } : { 'data-budget-item-id': id }),
      onDragOver: (event: DragEvent) => {
        if (!sourceMatches()) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        setDragOver(id);
      },
      onDragLeave: (event: DragEvent) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDragOver(current => current === id ? null : current);
      },
      onDrop: (event: DragEvent) => {
        const source = draggedWork.current;
        if (!source || !sourceMatches()) return;
        event.preventDefault();
        event.stopPropagation();
        moveWork(type, source.id, id);
        cancelDrag();
      },
    };
  };
  const dragHandle = (type: DragType, id: string, name: string) => canReorder && order[type].length > 1 && <button
    type="button" draggable aria-label={`Переместить ${name}`} aria-keyshortcuts="ArrowUp ArrowDown"
    title="Перетащите или используйте стрелки ↑ и ↓"
    className="flex min-h-11 w-9 shrink-0 touch-none cursor-grab select-none items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 active:cursor-grabbing sm:w-10"
    data-budget-drag-type={type} data-budget-drag-id={id} data-budget-drag-label={name}
    onDragStart={event => {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', name);
      draggedWork.current = { type, id };
    }}
    onKeyDown={event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const index = order[type].indexOf(id);
      const targetId = order[type][index + (event.key === 'ArrowUp' ? -1 : 1)];
      if (targetId) moveWork(type, id, targetId);
    }}>
    <GripVertical aria-hidden="true" className="h-4 w-4" />
  </button>;
  const installationTotals = peopleWorkBalance(
    installationGroups.flatMap(([, group]) => group.rows),
    installationBudget?.budgetAmount ?? 0,
    installationGroups.reduce((sum, [key]) => sum + claimAmount(key), 0),
  );
  const enteringRoad = isRoadWork(work?.name || '');
  const unavailable = (personId: string) => Boolean(work && !supportsWorkDates(work.name) &&
    hasWorkAssignment(people, personId, work, {}, eventDate));
  const conflicts = work && editingPeriod && (contractAmount !== undefined || validPeriod) && supportsWorkDates(work.name)
    ? personnel.filter(person => selected.has(person.id) && hasWorkAssignment(people, person.id, work, contractAmount !== undefined ? {} : period, eventDate))
    : [];
  const validCalculation = contractAmount !== undefined ? validContractAmount(contractAmount) && !conflicts.length : enteringRoad
    ? personWorkQuantity(road) > 0 && (!showPrices || (road.rate.trim() !== '' && Number.isFinite(Number(road.rate)) && Number(road.rate) >= 0))
    : validPeriod && conflicts.length === 0;
  const automatic = assigned.filter(person => !people.some(row => row.personnel_id === person.id));
  const patch = (id: string, updates: Partial<ProjectPerson>) => onChange(people.map(person => person.id === id ? { ...person, ...updates } : person));
  const open = useCallback((selectedWork: PeopleWork | null = null) => { setWork(selectedWork); setContractAmount(undefined); setTab('staff'); setSelected(new Set()); setSearch(''); setNewWorkId(''); setPeriod(emptyPeriod); setRoad(emptyRoad); setActiveDate(null); setEditingPeriod(false); setManualDriver(false); setTemplateName(''); setTemplateError(''); setAdding(true); }, []);
  const [editing, setEditing] = useState<{ original: ProjectPerson; draft: ProjectPerson }>();
  const draftDirty = editing && JSON.stringify(editing.original) !== JSON.stringify(editing.draft);
  useEffect(() => {
    if (!draftDirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [draftDirty]);
  const addSelected = () => {
    if (!work || !selected.size || !editable || !validCalculation) return;
    onChange(addWorkPeople(people, personnel.filter(person => selected.has(person.id)), work, newProjectId, contractAmount !== undefined ? { contract_amount: contractAmount } : enteringRoad ? road : period, eventDate));
    setExpanded(current => new Set(current).add(work.id)); setAdding(false);
  };
  const addTrip = (trip: ProjectTrip, rate: string, name: string) => {
    if (!work || !editable) return;
    if (manualDriver) {
      onChange([...people, { id: newProjectId(), personnel_id: '', name, group: 'external', work_id: work.id, work_name: work.name, rate, trip }]);
    } else {
      const added = addWorkPeople(people, personnel.filter(person => selected.has(person.id)), work, newProjectId);
      onChange([...people, ...added.slice(people.length).map(person => ({ ...person, rate, trip, hours: undefined }))]);
    }
    setExpanded(current => new Set(current).add(work.id));
    setAdding(false);
  };
  const copyTo = (target: PeopleWork, tripDetails?: { trip: ProjectTrip; rate: string }) => {
    const sourceGroup = copySource ? groups.get(copySource) : undefined;
    const source = sourceGroup?.rows ?? [];
    const eligible = source.filter(row => !row.personnel_id || personnel.find(person => person.id === row.personnel_id)?.show_in_budgets !== false);
    const delivery = deliveryCategory(target.name);
    const copied = copyPeopleToWork(people, eligible, target, newProjectId, eventDate).slice(people.length);
    if (delivery && !tripDetails && copied.some(row => !row.trip)) {
      setCopyTarget(target);
      return;
    }
    onChange([...people, ...copied.map(row => {
      if (delivery && !row.trip && tripDetails) return { ...row, ...tripDetails, hours: undefined, days: undefined, starts_at: undefined, ends_at: undefined };
      if (isRoadWork(target.name)) return { ...row, ...emptyRoad, trip: undefined };
      const person = personnel.find(entry => entry.id === row.personnel_id);
      if (!delivery && (row.trip || isRoadWork(sourceGroup?.name || ''))) {
        return { ...row, ...emptyRoad, trip: undefined, rate: person ? peopleWorkRate(person, target.name) : '' };
      }
      if (person && (sameName(target.name, 'Склад') || sameName(target.name, 'Сборы') || (hasInstallation && isInstallationGroupWork(target.name)))) {
        return { ...row, rate: peopleWorkRate(person, target.name) };
      }
      return row;
    })]);
    setExpanded(current => new Set(current).add(target.id));
    setCopySource(null);
    setCopyTarget(null);
  };
  const createCustomWork = () => {
    const chosen = catalogWorks.find(row => row.id === newWorkId);
    if (!chosen || !onCustomWorksChange || !editable) return;
    const existing = workOptions.find(row => row.id === chosen.id || sameName(row.name, chosen.name));
    const next = existing || { id: chosen.id, name: chosen.name, ...(manualCategoryPrices ? { budgetAmount: Number(newWorkAmount) } : {}) };
    if (!existing) onCustomWorksChange([...customWorks, next]);
    setWork(isCombinedInstallationWork(next.name) ? null : next);
    setSelected(new Set()); setNewWorkId(''); setNewWorkAmount('');
  };
  const renderGroup = ([key, group]: typeof orderedGroups[number]) => {
      const category = deliveryCategory(group.name);
      const roadWork = isRoadWork(group.name);
      const inInstallation = isInstallationGroup(group);
      const vehicles = transport.filter(row => transportGroup(row) === key);
      if (transportOnly && !category && !vehicles.length && !group.rows.some(row => row.trip) &&
          !claimsByGroup.get(key)?.some(entry => entry.line.kind === 'trip')) return null;
      const payouts = transport.flatMap(row => {
        const journey = row.journey;
        if (!journey) return [];
        const vehicleGroup = transportGroup(row);
        const drivers = journeyDrivers(journey);
        const ownerGroup = drivers.some(driver => driver.id === journey.owner?.id) ? vehicleGroup : equipment?.id;
        return [
          ...(key === ownerGroup && journey.owner ? [{ id: `${row.id}:owner`, person: journey.owner, label: 'Автомобиль', amount: vehiclePayout(row), vehicle: row.vehicle }] : []),
          ...(key === vehicleGroup ? drivers.map(driver => ({ id: `${row.id}:driver:${driver.id}`, person: driver, label: `Водитель · ${driver.kilometers} км`, amount: driverMileagePayout(driver.kilometers, driver.payout), vehicle: row.vehicle })) : []),
        ];
      });
      const payees = [...new Map(payouts.map(row => [row.person.id, row.person])).values()];
      const claimEntries = claimsByGroup.get(key) ?? [];
      const claimLink = (assignmentId: string) => {
        const linked = claimEntries.find(entry => entry.assignmentId === assignmentId);
        return linked && <button type="button" onClick={() => onOpenClaim?.(linked.claim)}
          className="min-h-11 text-sm text-accent-300 hover:underline">
          {linked.claim.state === 'paid' ? 'Заявка · выплачено' : 'Открыть заявку'}
        </button>;
      };
      const totals = showPrices ? peopleWorkBalance(group.rows, group.budgetAmount, (group.transportAmount ?? 0) + claimAmount(key)) : null;
      const orderType = inInstallation ? 'item' : 'category';
      return <div key={key} {...dropTarget(orderType, key)} className={`overflow-hidden rounded-xl border border-gray-800 ${dragOver === key ? 'budget-touch-target' : ''}`}>
        <div className="flex items-stretch bg-gray-800/60">
        {dragHandle(orderType, key, accountingWorkLabel(group.name))}
        <button type="button" aria-expanded={expanded.has(key)} onClick={() => setExpanded(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; })} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 px-3 py-3 text-left text-sm font-semibold text-gray-200">
          <span className="min-w-0 break-words">{accountingWorkLabel(group.name)} · {group.rows.length + claimEntries.filter(entry => !entry.assignmentId).length}{showPrices && !group.inBudget && !inInstallation && <span className="ml-2 text-xs font-normal text-gray-500">Вне выбранной сметы</span>}</span>
          <span className="ml-auto flex flex-wrap items-center justify-end gap-1 text-xs tabular-nums">{totals && <span>{money(totals.amount)}{!inInstallation && ` / ${loadingWorks ? '…' : money(totals.budgetAmount)}`} BYN</span>}{totals && !inInstallation && !loadingWorks && <span className={totals.difference > 0 ? 'text-emerald-400' : totals.difference < 0 ? 'text-red-400' : 'text-gray-400'}>({totals.difference > 0 ? '+' : ''}{money(totals.difference)})</span>}<ChevronDown aria-hidden="true" className={`ml-1 h-4 w-4 shrink-0 transition-transform ${expanded.has(key) ? 'rotate-180' : ''}`} /></span>
        </button>
        {manualCategoryPrices && editable && <button type="button" onClick={() => open({ id: key, name: group.name })}
          className="my-auto inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs text-accent-300 hover:bg-gray-700/50"
          aria-label={`Добавить сотрудника: ${group.name}`}><Plus size={16} /><span className="hidden xl:inline">Добавить сотрудника</span></button>}
        {editable && <button type="button" aria-label={`Скопировать людей из работы ${accountingWorkLabel(group.name)}`} title="Скопировать людей в другую работу" disabled={!group.rows.length || orderedGroups.length < 2} onClick={() => setCopySource(key)} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-3 text-gray-300 hover:bg-gray-700/50 disabled:opacity-30"><Copy className="h-4 w-4" /></button>}
        </div>
        {expanded.has(key) && <div className="space-y-3 p-3">
          {showPrices && !!group.transportAmount && <p className="text-sm text-gray-300">Затраты на транспорт: {money(group.transportAmount)} BYN</p>}
          {vehicles.map(row => <div key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-gray-800 px-3 py-2 text-sm">
            <div className="flex min-w-0 basis-full items-start gap-2 sm:grow sm:basis-48">
              <Truck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
              <div className="min-w-0">
                <p className="break-words">{row.vehicle}{row.journey?.kilometers ? ` · ${row.journey.kilometers} км` : ''}</p>
                {row.journey && !row.journey.owner && <p className="text-xs text-gray-400">Владелец не указан</p>}
              </div>
            </div>
            <div className="flex min-w-0 grow flex-wrap items-center justify-between gap-x-2 sm:grow-0">
              {showPrices && (row.journey || row.trip_price !== undefined) && <span className="shrink-0 tabular-nums">{money(transportCost(row))} BYN</span>}
              {onTransportChange && <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
                {row.vehicle_id && <button type="button" className="min-h-11 rounded-lg px-2 text-accent-400 hover:bg-gray-800" onClick={() => setVehicleForm({ work: { id: key, name: group.name }, previous: row })}>Изменить поездку</button>}
                <button type="button" aria-label={`Удалить автомобиль ${row.vehicle}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-red-400 hover:bg-red-900/20" onClick={() => onTransportChange(transport.filter(item => item.id !== row.id))}><Trash2 className="h-4 w-4" /></button>
              </div>}
            </div>
          </div>)}
          {payees.map(payee => <div key={payee.id} className="space-y-1 rounded-lg border border-gray-800 p-3 text-sm">
            <p className="font-medium text-gray-200">{payee.name}</p>
            {payouts.filter(row => row.person.id === payee.id).map(row => <div key={row.id} className="flex flex-wrap justify-between gap-x-3 text-xs text-gray-400">
              <span>{row.label} · {row.vehicle}</span>
              {showPrices && <span className="tabular-nums text-gray-200">{money(row.amount)} BYN</span>}
              {claimLink(row.id)}
            </div>)}
          </div>)}
          {claimEntries.filter(entry => !entry.assignmentId).map(({claim, line, index}) => <button key={`${claim.id}:${index}`} type="button"
            onClick={() => onOpenClaim?.(claim)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-800 px-3 py-2 text-left text-sm hover:bg-gray-800">
            <span className="min-w-0 break-words">{claim.employee_name}
              <span className="block text-xs text-gray-400">По заявке{claim.state === 'paid' ? ' · Выплачено' : ''}{line.kind === 'trip' && line.kilometers ? ` · ${line.kilometers} км` : line.minutes ? ` · ${Math.floor(line.minutes / 60)} ч ${line.minutes % 60} мин` : ''}</span>
            </span>
            {showPrices && <span className="tabular-nums">{money(Number(line.amount) || 0)} BYN</span>}
          </button>)}
          <div className={manualCategoryPrices ? 'accounting-rows divide-y divide-gray-800' : 'space-y-3'}>
          {manualCategoryPrices && group.rows.length > 0 && <div className="accounting-line work-heading px-2 pb-2 text-xs text-gray-400">
            <span>Сотрудник</span><span>Начало</span><span>Окончание</span><span>Объём</span><span>Ставка</span><span className="text-right">Сумма</span>
          </div>}
          {group.rows.map(saved => {
          const active = editing?.draft.id === saved.id;
          const person = active ? editing.draft : saved;
          const updatePerson = (changes: Partial<ProjectPerson>) => {
            if (!manualCategoryPrices) patch(person.id, changes);
            else setEditing(current => current && ({ ...current, draft: { ...current.draft, ...changes } }));
          };
          const hours = personWorkHours(person);
          const personPeriod = personWorkPeriod(person, eventDate);
          const fields = (!manualCategoryPrices || active) && <>
          {manualCategoryPrices && <p className="-mb-3 text-xs text-gray-400">Сотрудник</p>}
          <div className="flex items-start gap-2">
          {editable ? <div className="min-w-0 flex-1 space-y-2"><label className="relative block">
            <select aria-label="Сотрудник" value={person.personnel_id} onChange={event => {
              const next = personnel.find(row => row.id === event.target.value);
              if (!next) { updatePerson({ personnel_id: '' }); return; }
              updatePerson({ personnel_id: next.id, name: next.full_name, group: next.employment_type === 'freelance' ? 'freelance' : 'team', rate: person.trip || roadWork ? person.rate : peopleWorkRate(next, group.name) });
            }} className={`${input} block`}><option value="">Указать вручную</option>{person.personnel_id && !personnel.some(row => row.id === person.personnel_id) && <option value={person.personnel_id}>{person.name}</option>}{personnel.filter(row => row.id === person.personnel_id || (isAssignablePersonnel(row) && !group.rows.some(existing => existing.personnel_id === row.id && (!supportsWorkDates(group.name) || sameWorkDay(existing, person, eventDate))))).map(row => <option key={row.id} value={row.id}>{row.full_name} — {row.employment_type === 'freelance' ? 'Фриланс' : 'Штат'}</option>)}</select>
          </label>{!person.personnel_id && <input aria-label="ФИО вручную" placeholder="ФИО вручную" value={person.name} onChange={event => updatePerson({ name: event.target.value })} className={input} />}</div> : <p className="text-sm text-gray-200">{person.name}</p>}
          {editable && <button type="button" aria-label={`Удалить ${person.name} из работы ${accountingWorkLabel(group.name)}`} onClick={() => {
            if (manualCategoryPrices && !window.confirm('Удалить участника из работы?')) return;
            setEditing(undefined);
            onChange(people.filter(row => row.id !== person.id));
          }} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg p-2 text-red-400 hover:bg-red-900/20"><Trash2 className="h-4 w-4" /></button>}
          </div>
          {!manualCategoryPrices && claimLink(person.id)}
          {!person.trip && !roadWork && showPrices && editable && <ContractFields amount={person.contract_amount}
            onChange={contract_amount => updatePerson({ contract_amount })} />}
          {person.contract_amount !== undefined ? (!editable || !showPrices) && <p className="text-sm text-gray-300">
            Субподряд (оплачено по договору){showPrices && ' · ' + money(personWorkAmount(person)) + ' BYN'}
          </p> : person.trip ? <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-300">
            <span>{person.trip.kilometers} км{person.trip.own_car && ' · Своя машина'}{person.trip.own_fuel && ' · Своё топливо'}{showPrices && ` · ${money(personWorkAmount(person))} BYN`}</span>
            {editable && !manualCategoryPrices && <button type="button" onClick={() => setTripEditor(person)} className="min-h-11 rounded-lg px-2 text-accent-400 hover:bg-gray-800">Изменить поездку</button>}
          </div> : roadWork ? <RoadWorkFields value={person} eventDate={eventDate} onChange={change => updatePerson(change)} editable={editable} showPrices={showPrices} /> : <>
          <div className={manualCategoryPrices ? 'grid gap-3' : 'grid grid-cols-1 gap-2 min-[540px]:grid-cols-2'}>
            {dateField(`${person.id}:start`, manualCategoryPrices ? 'Начало' : 'С', 'С — начало работы', personPeriod.starts_at, starts_at => updatePerson({ ...personPeriod, starts_at, hours: undefined }))}
            {dateField(`${person.id}:end`, manualCategoryPrices ? 'Окончание' : 'По', 'По — окончание работы', personPeriod.ends_at, ends_at => updatePerson({ ...personPeriod, ends_at, hours: undefined }))}
          </div>
          <p className="text-xs tabular-nums text-gray-400">Часы: {hours.toLocaleString('ru-RU')}</p>
          {showPrices && <div className="grid grid-cols-2 gap-2">
            <label className="relative block min-w-0"><span className={insetLabel}>Ставка, BYN/час</span><input type="number" inputMode="decimal" min="0" step="any" disabled={!editable} value={person.rate} onChange={event => updatePerson({ rate: event.target.value })} className={insetInput} /></label>
            <label className="relative block min-w-0"><span className={insetLabel}>Сумма, BYN</span><input
              aria-label={`Сумма: ${person.name || 'новый участник'}`}
              type="number" inputMode="numeric" min="0" step="1"
              disabled={!editable || hours <= 0}
              value={amountDrafts[person.id] ?? String(Math.round(personWorkAmount(person)))}
              onChange={event => {
                const raw = event.target.value;
                const value = raw === '' ? '' : String(Math.round(Number(raw)));
                setAmountDrafts(current => ({ ...current, [person.id]: value }));
                const rate = value.trim() ? rateForWorkAmount(Number(value), String(hours)) : null;
                if (rate !== null) updatePerson({ rate });
              }}
              onBlur={() => setAmountDrafts(current => { const next = { ...current }; delete next[person.id]; return next; })}
              className={`${insetInput} text-gray-100 tabular-nums disabled:opacity-50`}
            /></label>
          </div>}
          </>}
          </>;
          if (!manualCategoryPrices) return <div key={person.id} className="space-y-2 rounded-lg border border-gray-800 p-3">{fields}</div>;
          const period = personWorkPeriod(saved, eventDate);
          const formatTime = (date: string) => !date ? '—' :
            (date.slice(0, 10) !== eventDate ? date.slice(5, 10).split('-').reverse().join('.') + ' ' : '') + date.slice(11,16);
          const start = formatTime(period.starts_at);
          const end = formatTime(period.ends_at);
          const quantity = saved.contract_amount !== undefined ? 'Договор' : saved.trip ? saved.trip.kilometers + ' км'
            : personWorkQuantity(saved).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + (saved.days !== undefined ? ' дн.' : ' ч');
          const conflict = active && JSON.stringify(saved) !== JSON.stringify(editing.original);
          const invalid = conflict ? 'Данные изменились. Закройте форму и откройте её заново.'
            : !person.name.trim() ? 'Укажите имя участника.'
            : person.contract_amount !== undefined ? validContractAmount(person.contract_amount) ? undefined : 'Проверьте сумму по договору.'
            : (person.starts_at || person.ends_at) && hours <= 0 ? 'Проверьте начало и окончание работы.'
            : [person.rate, person.days].some(value => value && (!Number.isFinite(Number(value)) || Number(value) < 0))
              ? 'Ставка и количество дней должны быть неотрицательными.' : undefined;
          return <div key={saved.id}>
            <button type="button" disabled={!editable} onClick={() => setEditing({ original: saved, draft: saved })}
              className={`accounting-line min-h-12 w-full rounded-lg px-2 py-2 text-left text-xs tabular-nums enabled:hover:bg-gray-800 ${active ? 'bg-accent-900' : ''}`}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gray-800 text-gray-300">{initials(saved.name)}</span>
                <span className="min-w-0 break-words text-sm">{saved.name || 'Указать имя'}
                  <span className="work-mobile block text-xs text-gray-400">{start !== '—' && `${start}–${end} · `}{quantity}{saved.contract_amount === undefined && ' × ' + (saved.rate || '—')}</span>
                </span>
              </span>
              <span className="work-detail" title={period.starts_at}>{start}</span>
              <span className="work-detail" title={period.ends_at}>{end}</span>
              <span className="work-detail break-words">{quantity}</span>
              <span className="work-detail break-words">{saved.contract_amount !== undefined ? '—' : saved.rate || '—'}</span>
              <strong className="break-words text-right">{money(personWorkAmount(saved))} BYN</strong>
              {editable && <Pencil size={15} className="text-gray-300" />}
            </button>
            {!editable && saved.comment && <p className="break-words px-2 pb-2 text-sm text-gray-400">{saved.comment}</p>}
            {saved.trip && <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
              {saved.trip.own_car && 'Своя машина '}{saved.trip.own_fuel && 'Своё топливо'}
              {editable && <button type="button" onClick={() => setTripEditor(saved)} className="min-h-11 text-accent-300">Изменить поездку</button>}
            </div>}
            {claimLink(saved.id)}
            {active && editable && <AccountingWorkDrawer eventName={eventName} category={accountingWorkLabel(group.name)}
              person={person} error={invalid} onClose={() => {
                if (!draftDirty || window.confirm('Закрыть без сохранения изменений?')) setEditing(undefined);
              }} onSave={() => { patch(person.id, person); setEditing(undefined); }}>
              {fields}
              <label className="block space-y-2 text-sm text-gray-300">Комментарий
                <textarea rows={3} className={input} value={person.comment ?? ''} maxLength={2000}
                  onChange={event => updatePerson({ comment: event.target.value })} placeholder="Комментарий к работе" />
              </label>
            </AccountingWorkDrawer>}
          </div>;
        })}</div>{editable && <div className="flex flex-wrap gap-3">{category && onTransportChange && <button type="button" onClick={() => setVehicleForm({ work: { id: key, name: group.name } })} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-700 px-3 py-2 text-xs text-accent-400"><Truck className="h-4 w-4" />Добавить автомобиль</button>}<button type="button" onClick={() => open({ id: key, name: group.name })} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-700 px-3 py-2 text-xs text-accent-400"><Plus className="h-4 w-4" />Добавить людей</button><button type="button" onClick={() => { if (deliveryCategory(group.name)) { open({ id: key, name: group.name }); setManualDriver(true); return; } onChange([...people, { id: newProjectId(), personnel_id: '', name: '', group: 'external', rate: '', ...emptyPeriod, work_id: key, work_name: group.name }]); }} className="min-h-11 rounded-lg border border-gray-700 px-3 py-2 text-xs text-gray-300 hover:bg-gray-800">{deliveryCategory(group.name) ? 'Добавить водителя вручную' : 'Добавить строку'}</button></div>}</div>}
      </div>;
  };
  const content = <>
    {budgets.length > 1 && <label className="mb-4 block space-y-1 text-xs text-gray-400">{showPrices ? 'Смета для сравнения' : 'Смета для списка работ'}<select aria-label="Смета для сравнения работ" disabled={!editable || loadingWorks} value={selectedBudgetId} onChange={event => onBudgetChange?.(event.target.value)} className={input}>{budgets.map(budget => <option key={budget.id} value={budget.id}>{budget.name}</option>)}</select></label>}
    {error && <p role="alert" className="mb-3 text-xs text-amber-400">{error}</p>}
    {loadingWorks && <p role="status" className="mb-3 text-xs text-gray-500">Загрузка работ из сметы…</p>}
    {showPrices && <p className="mb-3 text-xs text-gray-400">{workSummary}</p>}
    <div ref={workList} onDragEnd={cancelDrag} className="space-y-3">
      {order.category.map(id => id !== installationCategoryId ? renderGroup(groupEntry(id)) : transportOnly ? null :
        <section key={id} {...dropTarget('category', id)} aria-label={installationWorkName}
          className={`space-y-3 rounded-xl border border-gray-800 p-3 ${dragOver === id ? 'budget-touch-target' : ''}`}>
        <div className="flex items-center gap-1">
          {dragHandle('category', id, installationWorkName)}
          <h4 className="text-sm font-semibold text-gray-100">{installationWorkName}</h4>
        </div>
        {showPrices && <dl className="flex flex-wrap gap-x-5 gap-y-2 pb-1 text-xs tabular-nums">
          <div><dt className="text-gray-400">По смете</dt><dd className="mt-1 text-gray-200">{money(installationTotals.budgetAmount)} BYN</dd></div>
          <div><dt className="text-gray-400">Начислено</dt><dd className="mt-1 text-gray-200">{money(installationTotals.amount)} BYN</dd></div>
          <div><dt className="text-gray-400">Остаток</dt><dd className={`mt-1 ${installationTotals.difference < 0 ? 'text-red-400' : 'text-gray-200'}`}>{money(installationTotals.difference)} BYN</dd></div>
        </dl>}
        {order.item.map(id => renderGroup(groupEntry(id)))}
      </section>)}
    </div>
    {transportOnly && !orderedGroups.some(([id, group]) => deliveryCategory(group.name) || group.rows.some(row => row.trip) ||
      claimsByGroup.get(id)?.some(entry => entry.line.kind === 'trip')) &&
      <p className="text-sm text-gray-400">Поездок пока нет.</p>}
    {!transportOnly && !orderedGroups.length && !automatic.length && !loadingWorks && <p className="text-sm text-gray-500">{editable ? 'В смете нет работ. Добавьте свою работу через кнопку «Добавить».' : 'Назначенных работ пока нет.'}</p>}
    {!transportOnly && !!automatic.length && <div className="mt-4 space-y-2"><h4 className="text-xs text-gray-500">Назначения из сметы</h4>{automatic.map(person => <p key={person.id} className="text-sm text-gray-300">{person.full_name} <span className="text-xs text-gray-500">{person.employment_type === 'freelance' ? 'Фриланс' : 'Штат'}</span></p>)}</div>}
    {manualCategoryPrices && editable && <button type="button" onClick={() => open()}
      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-accent-700 px-3 text-sm text-accent-300 hover:bg-accent-900">
      <Plus size={16} />Добавить категорию
    </button>}
    {onTransportChange && vehicleForm && <EventDeliveryVehicleForm
      workName={vehicleForm.work.name} defaultCategory={deliveryCategory(vehicleForm.work.name) ?? 'cargo'}
      allowPassenger={!passenger && deliveryCategory(vehicleForm.work.name) === 'cargo'}
      previous={vehicleForm.previous} people={personnel} onClose={() => setVehicleForm(null)}
      onSave={row => {
        onTransportChange(vehicleForm.previous ? transport.map(item => item.id === row.id ? row : item) : [...transport, row]);
        setExpanded(current => new Set(current).add(vehicleForm.work.id).add(equipment?.id ?? vehicleForm.work.id));
        setVehicleForm(null);
      }} />}
    {editable && copySource && groups.has(copySource) && <PeoplePicker
      title={copyTarget ? 'Расчёт поездки' : `Копировать людей: ${groups.get(copySource)!.name}`}
      onClose={() => { setCopySource(null); setCopyTarget(null); }}>
      {copyTarget ? <>
        <button type="button" onClick={() => setCopyTarget(null)} className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm text-accent-400"><ArrowLeft className="h-4 w-4" />К списку работ</button>
        <EventDriverTrip showPrices={showPrices} saveLabel="Скопировать людей" onSave={(trip, rate) => copyTo(copyTarget, { trip, rate })} />
      </> : <>
        <p className="mb-4 text-sm text-gray-400">Выберите работу, куда скопировать людей. Уже добавленные участники не дублируются.</p>
        <div className="space-y-2">{orderedGroups.filter(([key]) => key !== copySource).map(([key, group]) => <button type="button" key={key} onClick={() => copyTo({ id: key, name: group.name })}
          className="flex w-full items-center gap-2 rounded-xl border border-gray-700 px-4 py-3 text-left text-sm text-gray-200 hover:border-accent-600"><Copy className="h-4 w-4 text-accent-400" />{accountingWorkLabel(group.name)}</button>)}</div>
      </>}
    </PeoplePicker>}
    {editable && tripEditor && <PeoplePicker title="Изменить поездку" onClose={() => setTripEditor(null)}>
      <EventDriverTrip initial={tripEditor.trip} initialRate={tripEditor.rate} showPrices={showPrices} saveLabel="Сохранить поездку"
        onSave={(trip, rate) => { patch(tripEditor.id, { trip, rate }); setTripEditor(null); }} />
    </PeoplePicker>}
    {editable && adding && <PeoplePicker onClose={() => setAdding(false)} title={editingPeriod ? (enteringRoad ? 'Расчёт дороги' : deliveryCategory(work?.name || '') ? 'Расчёт поездки' : contractAmount !== undefined ? 'Субподряд' : 'Время работы') : work ? accountingWorkLabel(work.name) : 'Выберите работу'}>
      {work && deliveryCategory(work.name) && (manualDriver || editingPeriod) ? <>
        {!manualDriver && <button type="button" onClick={() => setEditingPeriod(false)} className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm text-accent-400"><ArrowLeft className="h-4 w-4" />К выбору сотрудников</button>}
        <EventDriverTrip manual={manualDriver} showPrices={showPrices} saveLabel={manualDriver ? 'Добавить водителя' : `Добавить выбранных (${selected.size})`} onSave={addTrip} />
      </> : work && editingPeriod ? <form className="space-y-3" onSubmit={event => { event.preventDefault(); event.stopPropagation(); addSelected(); }}>
        <button type="button" onClick={() => setEditingPeriod(false)} className="inline-flex min-h-11 items-center gap-2 text-sm text-accent-400"><ArrowLeft className="h-4 w-4" />К выбору сотрудников</button>
        <p className="text-sm text-gray-300">{accountingWorkLabel(work.name)} · Выбрано сотрудников: {selected.size}</p>
        {showPrices && !enteringRoad && <ContractFields amount={contractAmount} multiple={selected.size > 1} onChange={setContractAmount} />}
        {contractAmount !== undefined ? null : enteringRoad ? <RoadWorkFields value={road} eventDate={eventDate} onChange={change => setRoad(current => ({ ...current, ...change }))} showPrices={showPrices} /> : <>
          {dateField('shared:start', 'С', 'С — общее начало работы', period.starts_at, starts_at => setPeriod(current => ({ ...current, starts_at })), true)}
          {dateField('shared:end', 'По', 'По — общее окончание работы', period.ends_at, ends_at => setPeriod(current => ({ ...current, ends_at })), true)}
          {period.starts_at && period.ends_at && !validPeriod && <p role="alert" className="text-sm text-red-300">Окончание должно быть позже начала. Для ночной смены укажите следующую дату.</p>}
        </>}
        {conflicts.length > 0 && <p role="alert" className="text-sm text-red-300">
          На эту дату уже назначены: {conflicts.map(person => person.full_name).join(', ')}. {contractAmount !== undefined ? 'Откройте существующую строку, чтобы изменить способ оплаты.' : 'Измените дату начала или выбор сотрудников.'}
        </p>}
        <button type="submit" disabled={!validCalculation} className="w-full min-h-11 rounded-lg bg-accent-500 px-4 py-3 text-sm font-semibold text-gray-950 hover:bg-accent-400 disabled:opacity-40">Добавить выбранных ({selected.size})</button>
      </form> : work ? <>
        <button type="button" onClick={() => { setWork(null); setContractAmount(undefined); setSelected(new Set()); setSearch(''); }} className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm text-accent-400"><ArrowLeft className="h-4 w-4" />К списку работ</button>
        <div role="tablist" aria-label="Тип сотрудников" className="mb-3 flex gap-2">{(['staff', 'freelance'] as const).map(type => <button type="button" key={type} role="tab" aria-selected={tab === type} onClick={() => setTab(type)} className={`min-h-11 rounded-lg px-4 py-2 text-sm ${tab === type ? 'bg-accent-500 text-gray-950' : 'bg-gray-800 text-gray-400'}`}>{type === 'staff' ? 'Штат' : 'Фриланс'}</button>)}</div>
        <input aria-label="Поиск сотрудника" placeholder="Поиск по ФИО" {...searchInputProps} value={search} onChange={event => setSearch(event.target.value)} className={`${input} mb-3`} />
        <div className="max-h-[40dvh] overflow-y-auto">{personnel.filter(person => isAssignablePersonnel(person) && (person.employment_type || 'staff') === tab && person.full_name.toLowerCase().includes(search.toLowerCase())).map(person => { const exists = unavailable(person.id); return <label key={person.id} className="flex min-h-12 items-center gap-3 border-b border-gray-800 py-3 text-sm text-gray-200"><input type="checkbox" disabled={exists} checked={exists || selected.has(person.id)} onChange={event => setSelected(current => { const next = new Set(current); if (event.target.checked) next.add(person.id); else next.delete(person.id); return next; })} className="h-4 w-4 accent-accent-500" /><span className="min-w-0 flex-1 break-words">{person.full_name}</span>{(exists || showPrices) && <span className="shrink-0 text-xs text-gray-500">{exists ? 'Добавлен' : deliveryCategory(work.name) || enteringRoad ? '' : `${peopleWorkRate(person, work.name)} BYN/час`}</span>}</label>; })}{!personnel.some(person => isAssignablePersonnel(person) && (person.employment_type || 'staff') === tab && person.full_name.toLowerCase().includes(search.toLowerCase())) && <p className="py-6 text-center text-sm text-gray-500">Сотрудники не найдены</p>}</div>
        {(templates.length > 0 || onSaveTemplate) && <div className="mt-3 space-y-2 border-t border-gray-800 pt-3">
          {templates.length > 0 && <label className="block space-y-1 text-xs text-gray-400">Выбрать шаблон
            <select className={input} value="" onChange={event => {
              const template = templates.find(row => row.id === event.target.value);
              if (!template) return;
              setSelected(new Set(personnel.filter(person => isAssignablePersonnel(person) &&
                template.personnel_ids.includes(person.id) && !unavailable(person.id)).map(person => person.id)));
            }}><option value="">Шаблон состава</option>{templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}</select>
          </label>}
          {onSaveTemplate && selected.size > 0 && <div className="flex flex-wrap gap-2">
            <input aria-label="Название шаблона" placeholder="Название шаблона" maxLength={120} className={`${input} flex-1 basis-32`}
              value={templateName} onChange={event => setTemplateName(event.target.value)} />
            <button type="button" disabled={!templateName.trim() || templateSaving} className="min-h-11 rounded-lg border border-gray-700 px-3 text-sm text-accent-300 disabled:opacity-50"
              onClick={async () => {
                setTemplateSaving(true); setTemplateError('');
                try { await onSaveTemplate(templateName.trim(), [...selected]); setTemplateName(''); }
                catch { setTemplateError('Не удалось сохранить шаблон.'); }
                finally { setTemplateSaving(false); }
              }}>Сохранить как шаблон</button>
          </div>}
          {templateError && <p role="alert" className="text-xs text-red-300">{templateError}</p>}
        </div>}
        <button type="button" disabled={!selected.size} onClick={() => setEditingPeriod(true)} className="mt-4 w-full min-h-11 rounded-lg bg-accent-500 px-4 py-3 text-sm font-semibold text-gray-950 hover:bg-accent-400 disabled:opacity-40">Далее ({selected.size})</button>
      </> : <div className="space-y-3">
        {loadingWorks ? <p className="text-sm text-gray-400">Загрузка работ…</p> : orderedWorkOptions.map(row => <button type="button" key={row.id} onClick={() => { setWork(row); setSelected(new Set()); }} className="flex w-full items-center justify-between gap-2 rounded-xl border border-gray-700 px-4 py-3 text-left text-sm text-gray-200 hover:border-accent-600"><span>{accountingWorkLabel(row.name)}</span>{showPrices && !(hasInstallation && isInstallationGroupWork(row.name)) && <span className="text-xs text-gray-500">{money(row.budgetAmount || 0)} BYN</span>}</button>)}
        {!workOptions.length && !loadingWorks && <p className="text-sm text-gray-500">В выбранной смете нет работ.</p>}
        {onCustomWorksChange && <div className="space-y-2 border-t border-gray-700 pt-3"><label className="block space-y-1 text-xs text-gray-400">Добавить работу из справочника<select aria-label="Работа из справочника" value={newWorkId} onChange={event => setNewWorkId(event.target.value)} className={input}><option value="">Выберите работу</option>{catalogWorks.filter(row => !(hasInstallation && isInstallationGroupWork(row.name)) && !workOptions.some(existing => existing.id === row.id || sameName(existing.name, row.name))).map(row => <option key={row.id} value={row.id}>{accountingWorkLabel(row.name)}</option>)}</select></label>{manualCategoryPrices && <label className="block space-y-1 text-xs text-gray-400">Сумма категории, BYN
          <input type="number" min="0" step="0.01" value={newWorkAmount} onChange={event => setNewWorkAmount(event.target.value)} className={input} />
        </label>}<button type="button" disabled={!newWorkId || (manualCategoryPrices && (!Number.isFinite(Number(newWorkAmount)) || Number(newWorkAmount) < 0))} onClick={createCustomWork} className="min-h-11 rounded-lg bg-gray-800 px-3 py-2 text-sm text-accent-400 disabled:opacity-40">Добавить работу</button></div>}
      </div>}
    </PeoplePicker>}
  </>;
  return manualCategoryPrices ? <div className="space-y-3">{content}</div> : <ProjectSection title="Люди"
    count={people.length + automatic.length} defaultOpen
    titleActions={editable && <button type="button" onClick={() => open()} className="inline-flex min-h-11 items-center gap-1 rounded-lg p-2 text-sm text-accent-400 hover:bg-gray-800"><Plus className="h-4 w-4" />Добавить</button>}>{content}</ProjectSection>;
}
