import { searchInputProps } from '../lib/searchInput';
import { useAuth } from '../contexts/authContext';
import { canAccess } from '../lib/roles';
import { MobileHeaderContent } from '../components/MobileHeaderContent';
import { useState, useEffect } from 'react';
import { Users, Building2, Plus, Pencil, Trash2, Search, Briefcase, Calendar } from 'lucide-react';
import { getClients, getVenues, getEvents, getEventTypes, createEventType, updateEventType, deleteEventType, deleteClient, deleteVenue, Client, Venue, Event, EventTypeItem } from '../lib/events';
import { addEquipmentUnit, getEquipmentUnits } from '../lib/equipment';
import { getErrorMessage } from '../lib/errors';
import { getWorkItems, createWorkItem, updateWorkItem, deleteWorkItem, WorkItem } from '../lib/personnel';

type Tab = 'clients' | 'venues' | 'works' | 'events' | 'units';

interface ContactsProps {
  onClientFormOpen?: (client?: Client) => void;
  onVenueFormOpen?: (venue?: Venue) => void;
  refreshSignal?: number;
}

export function Contacts({ onClientFormOpen, onVenueFormOpen, refreshSignal }: ContactsProps) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<Tab>('clients');
  const [clients, setClients] = useState<Client[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [, setEvents] = useState<Event[]>([]);
  const [eventTypes, setEventTypes] = useState<EventTypeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [workDialogOpen, setWorkDialogOpen] = useState(false);
  const [eventTypeDialogOpen, setEventTypeDialogOpen] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{ kind: 'work' | 'eventType'; id: string; title: string } | null>(null);
  const [editingWork, setEditingWork] = useState<WorkItem | null>(null);
  const [editingEventType, setEditingEventType] = useState<EventTypeItem | null>(null);
  const [workName, setWorkName] = useState('');
  const [subcontract, setSubcontract] = useState(false);
  const [workUnit, setWorkUnit] = useState('шт');
  const [eventTypeName, setEventTypeName] = useState('');
  const [units, setUnits] = useState<string[] | null>(null);
  const [unitName, setUnitName] = useState('');
  const [unitsLoadError, setUnitsLoadError] = useState(false);
  const [unitSaveError, setUnitSaveError] = useState('');
  const [savingUnit, setSavingUnit] = useState(false);
  const [unitsRefresh, setUnitsRefresh] = useState(0);

  useEffect(() => {
    if (activeTab !== 'units') return;
    let active = true;
    setUnitsLoadError(false);
    getEquipmentUnits()
      .then((values) => { if (active) setUnits(values); })
      .catch(() => { if (active) setUnitsLoadError(true); });
    return () => { active = false; };
  }, [activeTab, unitsRefresh]);

  const handleAddUnit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!unitName.trim() || savingUnit || !canAccess(user, 'contacts', 2)) return;
    setSavingUnit(true);
    setUnitSaveError('');
    try {
      await addEquipmentUnit(unitName);
      setUnitsRefresh((value) => value + 1);
      setUnitName('');
    } catch (error) {
      setUnitSaveError(getErrorMessage(error));
    } finally {
      setSavingUnit(false);
    }
  };


  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    loadData();
  }, [refreshSignal]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [clientsResult, venuesResult, workItemsResult, eventsResult, eventTypesResult] = await Promise.allSettled([
        getClients(),
        getVenues(),
        getWorkItems(),
        getEvents(),
        getEventTypes()
      ]);

      setClients(clientsResult.status === 'fulfilled' ? clientsResult.value : []);
      setVenues(venuesResult.status === 'fulfilled' ? venuesResult.value : []);
      setWorkItems(workItemsResult.status === 'fulfilled' ? workItemsResult.value : []);
      setEvents(eventsResult.status === 'fulfilled' ? eventsResult.value : []);
      setEventTypes(eventTypesResult.status === 'fulfilled' ? eventTypesResult.value : []);
    } catch (error) {
      console.error('Error loading data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteClient = async (id: string) => {
    if (!confirm('Удалить этого заказчика?')) return;
    try {
      await deleteClient(id);
      await loadData();
    } catch (error) {
      console.error('Error deleting client:', error);
      alert('Ошибка при удалении');
    }
  };

  const handleDeleteVenue = async (id: string) => {
    if (!confirm('Удалить эту площадку?')) return;
    try {
      await deleteVenue(id);
      await loadData();
    } catch (error) {
      console.error('Error deleting venue:', error);
      alert('Ошибка при удалении');
    }
  };

  const filteredClients = clients.filter(c =>
    c.organization.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.full_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (c.signatory_initials && c.signatory_initials.toLowerCase().includes(searchTerm.toLowerCase())) ||
    c.phone.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredVenues = venues.filter(v =>
    v.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    v.address.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (v.city && v.city.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const filteredWorkItems = workItems.filter(w =>
    w.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    w.unit.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredUnits = units?.filter((unit) => unit.toLowerCase().includes(searchTerm.trim().toLowerCase()));

  const filteredEventTypes = eventTypes.filter((type) => type.name.toLowerCase().includes(searchTerm.toLowerCase()));

  const handleDeleteWorkItem = async (id: string) => {
    try {
      await deleteWorkItem(id);
      await loadData();
    } catch (error) {
      console.error('Error deleting work item:', error);
      alert('Ошибка при удалении');
    }
  };

  const handleDeleteEventType = async (eventType: EventTypeItem) => {
    try {
      await deleteEventType(eventType.id);
      await loadData();
    } catch (error) {
      console.error('Error deleting event type:', error);
      alert('Ошибка при удалении');
    }
  };

  const handleUpsertWorkItem = async (workItem?: WorkItem) => {
    try {
      if (!workName.trim()) return alert('Название не может быть пустым');
      if (workItem) await updateWorkItem(workItem.id, { name: workName.trim(), unit: workUnit.trim() || 'шт', is_subcontract: subcontract });
      else await createWorkItem({ name: workName.trim(), unit: workUnit.trim() || 'шт', is_subcontract: subcontract });
      await loadData();
    } catch (error) {
      console.error('Error saving work item:', error);
      alert('Ошибка при сохранении');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-400">Загрузка...</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div hidden>
        <div className="flex items-center gap-2">
          <Users className="w-6 h-6 text-accent-500" />
          <h1 className="text-xl font-semibold text-white">Справочники</h1>
        </div>
      </div>

      <div className="bg-gray-900 rounded-xl border border-gray-800">
        <div className="border-b border-gray-800">
          <nav aria-label="Разделы справочников" className="grid min-w-0 grid-cols-2 sm:flex sm:flex-wrap">
            <button
              onClick={() => { setActiveTab('clients'); setSearchTerm(''); }}
              className={`flex min-w-0 items-center justify-center gap-1.5 min-h-11 px-2 sm:px-4 py-2 text-xs sm:text-sm font-medium transition-colors border-b-2 ${
                activeTab === 'clients'
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-gray-400 hover:text-gray-300'
              }`}
            >
              <Building2 className="hidden sm:block w-4 h-4 shrink-0" />
              Заказчики ({clients.length})
            </button>
            <button
              onClick={() => { setActiveTab('venues'); setSearchTerm(''); }}
              className={`flex min-w-0 items-center justify-center gap-1.5 min-h-11 px-2 sm:px-4 py-2 text-xs sm:text-sm font-medium transition-colors border-b-2 ${
                activeTab === 'venues'
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-gray-400 hover:text-gray-300'
              }`}
            >
              <Building2 className="hidden sm:block w-4 h-4 shrink-0" />
              Площадки ({venues.length})
            </button>
            <button
              onClick={() => { setActiveTab('works'); setSearchTerm(''); }}
              className={`flex min-w-0 items-center justify-center gap-1.5 min-h-11 px-2 sm:px-4 py-2 text-xs sm:text-sm font-medium transition-colors border-b-2 ${
                activeTab === 'works'
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-gray-400 hover:text-gray-300'
              }`}
            >
              <Briefcase className="hidden sm:block w-4 h-4 shrink-0" />
              Работы ({workItems.length})
            </button>
            <button
              onClick={() => { setActiveTab('events'); setSearchTerm(''); }}
              className={`flex min-w-0 items-center justify-center gap-1.5 min-h-11 px-2 sm:px-4 py-2 text-xs sm:text-sm font-medium transition-colors border-b-2 ${
                activeTab === 'events'
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-gray-400 hover:text-gray-300'
              }`}
            >
              <Calendar className="hidden sm:block w-4 h-4 shrink-0" />
              События ({eventTypes.length})
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'units'}
              onClick={() => { setActiveTab('units'); setSearchTerm(''); }}
              className={`flex min-w-0 items-center justify-center min-h-11 px-2 sm:px-4 py-2 text-xs sm:text-sm font-medium transition-colors border-b-2 ${
                activeTab === 'units'
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-gray-400 hover:text-gray-300'
              }`}
            >
              Единицы измерения
            </button>
          </nav>
        </div>

        <div className="p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="relative flex-1 max-w-xs">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-500" />
              <input
                type="text"
                placeholder="Поиск..."
                {...searchInputProps} value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="min-h-11 w-full pl-9 pr-4 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-accent-500"
              />
            </div>
            {activeTab !== 'units' && <MobileHeaderContent><button disabled={!canAccess(user, 'contacts', 2)}
              onClick={() => {
                if (activeTab === 'clients') onClientFormOpen?.();
                if (activeTab === 'venues') onVenueFormOpen?.();
                if (activeTab === 'works') { setEditingWork(null); setWorkName(''); setWorkUnit('шт'); setSubcontract(false); setWorkDialogOpen(true); }
                if (activeTab === 'events') {
                  setEditingEventType(null); setEventTypeName(''); setEventTypeDialogOpen(true);
                }
              }}
              className="flex min-h-11 items-center gap-2 px-3 py-2 bg-accent-500 hover:bg-accent-400 text-gray-950 font-semibold rounded-lg transition-colors text-sm"
            >
              <Plus className="w-4 h-4" />
              Добавить
            </button></MobileHeaderContent>}
          </div>

          {activeTab === 'units' && (
            <div className="space-y-3">
              {canAccess(user, 'contacts', 2) && (
                <form onSubmit={handleAddUnit} className="max-w-md space-y-1">
                  <label htmlFor="new-equipment-unit" className="block text-sm text-gray-300">Новая единица оборудования</label>
                  <div className="flex gap-2">
                    <input
                      id="new-equipment-unit"
                      value={unitName}
                      onChange={(event) => { setUnitName(event.target.value); setUnitSaveError(''); }}
                      disabled={savingUnit}
                      required
                      className="min-w-0 flex-1 min-h-11 px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-accent-500"
                    />
                    <button type="submit" disabled={savingUnit || !unitName.trim()} className="min-h-11 px-3 py-2 bg-accent-500 hover:bg-accent-400 disabled:opacity-50 rounded-lg text-sm font-semibold text-gray-950">
                      {savingUnit ? 'Сохранение…' : 'Добавить'}
                    </button>
                  </div>
                  {unitSaveError && <p role="alert" className="text-sm text-red-400">{unitSaveError}</p>}
                </form>
              )}
              {unitsLoadError && (
                <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-red-400">
                  Не удалось загрузить единицы измерения.
                  <button type="button" onClick={() => setUnitsRefresh((value) => value + 1)} className="min-h-11 text-accent-400 hover:text-accent-300">
                    Повторить
                  </button>
                </div>
              )}
              {filteredUnits === undefined ? (
                !unitsLoadError && <p role="status" className="text-sm text-gray-400">Загрузка…</p>
              ) : filteredUnits.length === 0 ? (
                <p className="px-3 py-4 text-sm text-gray-400">Единицы измерения не найдены.</p>
              ) : (
                <ul className="divide-y divide-gray-800">
                  {filteredUnits.map((unit) => (
                    <li key={unit} className="px-3 py-2 text-sm text-white break-words">{unit}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'clients' && (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-800 border-b border-gray-700">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Организация</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">ФИО</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Должность</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Телефон</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Email</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-400">Действия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800">
                    {filteredClients.length === 0 ? (
                      <tr><td colSpan={6} className="px-3 py-8 text-center text-gray-500 text-sm">Заказчики не найдены</td></tr>
                    ) : (
                      filteredClients.map((client) => (
                        <tr key={client.id} className="hover:bg-gray-800/50 transition-colors">
                          <td className="px-3 py-2 text-white font-medium text-sm whitespace-pre-line">{client.organization}</td>
                          <td className="px-3 py-2 text-white text-sm">{client.full_name || '-'}</td>
                          <td className="px-3 py-2 text-gray-400 text-sm">{client.position || '-'}</td>
                          <td className="px-3 py-2 text-accent-400 text-sm">{client.phone || '-'}</td>
                          <td className="px-3 py-2 text-gray-400 text-sm">{client.email || '-'}</td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button disabled={!canAccess(user, 'contacts', 2)} onClick={() => onClientFormOpen?.(client)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-gray-300 hover:text-accent-300 hover:bg-gray-800 rounded-lg transition-colors" aria-label="Редактировать"><Pencil className="w-3.5 h-3.5" /></button>
                              <button disabled={!canAccess(user, 'contacts', 3)} onClick={() => handleDeleteClient(client.id)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-red-400 hover:bg-red-900/30 rounded-lg transition-colors" aria-label="Удалить"><Trash2 className="w-3.5 h-3.5" /></button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-gray-800">
                {filteredClients.length === 0 ? (
                  <div className="px-3 py-8 text-center text-gray-500 text-sm">Заказчики не найдены</div>
                ) : (
                  filteredClients.map((client) => (
                    <div key={client.id} className="p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="text-white font-medium text-sm whitespace-pre-line">{client.organization}</div>
                          {client.full_name && <div className="text-xs text-gray-400">{client.full_name}{client.position && ` · ${client.position}`}</div>}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button disabled={!canAccess(user, 'contacts', 2)} onClick={() => onClientFormOpen?.(client)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-gray-300 hover:text-accent-300 hover:bg-gray-800 rounded-lg transition-colors" aria-label="Редактировать"><Pencil className="w-4 h-4" /></button>
                          <button disabled={!canAccess(user, 'contacts', 3)} onClick={() => handleDeleteClient(client.id)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-red-400 hover:bg-red-900/30 rounded-lg transition-colors" aria-label="Удалить"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs">
                        {client.phone && <span className="text-accent-400">{client.phone}</span>}
                        {client.email && <span className="text-gray-400">{client.email}</span>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {activeTab === 'venues' && (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-800 border-b border-gray-700">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Название</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Адрес</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Город</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Вместимость</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Контакт</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-400">Действия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-800">
                    {filteredVenues.length === 0 ? (
                      <tr><td colSpan={6} className="px-3 py-8 text-center text-gray-500 text-sm">Площадки не найдены</td></tr>
                    ) : (
                      filteredVenues.map((venue) => (
                        <tr key={venue.id} className="hover:bg-gray-800/50 transition-colors">
                          <td className="px-3 py-2 text-white font-medium text-sm">{venue.name}</td>
                          <td className="px-3 py-2 text-gray-400 text-sm">{venue.address || '-'}</td>
                          <td className="px-3 py-2 text-gray-400 text-sm">{venue.city || '-'}</td>
                          <td className="px-3 py-2 text-white text-sm">{venue.capacity || '-'}</td>
                          <td className="px-3 py-2 text-accent-400 text-sm">{venue.contact || '-'}</td>
                          <td className="px-3 py-2 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button disabled={!canAccess(user, 'contacts', 2)} onClick={() => onVenueFormOpen?.(venue)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-gray-300 hover:text-accent-300 hover:bg-gray-800 rounded-lg transition-colors" aria-label="Редактировать"><Pencil className="w-3.5 h-3.5" /></button>
                              <button disabled={!canAccess(user, 'contacts', 3)} onClick={() => handleDeleteVenue(venue.id)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-red-400 hover:bg-red-900/30 rounded-lg transition-colors" aria-label="Удалить"><Trash2 className="w-3.5 h-3.5" /></button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-gray-800">
                {filteredVenues.length === 0 ? (
                  <div className="px-3 py-8 text-center text-gray-500 text-sm">Площадки не найдены</div>
                ) : (
                  filteredVenues.map((venue) => (
                    <div key={venue.id} className="p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="text-white font-medium text-sm">{venue.name}</div>
                          {(venue.city || venue.address) && (
                            <div className="text-xs text-gray-400 truncate">{[venue.city, venue.address].filter(Boolean).join(', ')}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button disabled={!canAccess(user, 'contacts', 2)} onClick={() => onVenueFormOpen?.(venue)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-gray-300 hover:text-accent-300 hover:bg-gray-800 rounded-lg transition-colors" aria-label="Редактировать"><Pencil className="w-4 h-4" /></button>
                          <button disabled={!canAccess(user, 'contacts', 3)} onClick={() => handleDeleteVenue(venue.id)} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-red-400 hover:bg-red-900/30 rounded-lg transition-colors" aria-label="Удалить"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs">
                        {venue.capacity && <span className="text-gray-400">Вместимость: <span className="text-white">{venue.capacity}</span></span>}
                        {venue.contact && <span className="text-accent-400">{venue.contact}</span>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {activeTab === 'works' && (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-800 border-b border-gray-700"><tr><th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Название</th><th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Единица</th><th className="px-3 py-2 text-right text-xs font-medium text-gray-400">Действия</th></tr></thead>
                <tbody className="divide-y divide-gray-800">{filteredWorkItems.length === 0 ? <tr><td colSpan={3} className="px-3 py-8 text-center text-gray-500 text-sm">Работы не найдены</td></tr> : filteredWorkItems.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-800/50 transition-colors"><td className="px-3 py-2 text-white text-sm">{item.name}{item.is_subcontract && <span className="ml-2 text-xs text-amber-300">Субподряд</span>}</td><td className="px-3 py-2 text-gray-400 text-sm">{item.unit}</td><td className="px-3 py-2 text-right"><div className="flex items-center justify-end gap-1"><button disabled={!canAccess(user, 'contacts', 2)} onClick={() => { setEditingWork(item); setWorkName(item.name); setWorkUnit(item.unit); setSubcontract(!!item.is_subcontract); setWorkDialogOpen(true); }} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-gray-300 hover:text-accent-300 hover:bg-gray-800 rounded-lg transition-colors" aria-label="Редактировать"><Pencil className="w-3.5 h-3.5" /></button><button disabled={!canAccess(user, 'contacts', 3)} onClick={() => setDeleteDialog({ kind: 'work', id: item.id, title: item.name })} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-red-400 hover:bg-red-900/30 rounded-lg transition-colors" aria-label="Удалить"><Trash2 className="w-3.5 h-3.5" /></button></div></td></tr>
                ))}</tbody>
              </table>
            </div>
          )}

          {activeTab === 'events' && (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-800 border-b border-gray-700"><tr><th className="px-3 py-2 text-left text-xs font-medium text-gray-400">Тип мероприятия</th><th className="px-3 py-2 text-right text-xs font-medium text-gray-400">Действия</th></tr></thead>
                <tbody className="divide-y divide-gray-800">{filteredEventTypes.length === 0 ? <tr><td colSpan={2} className="px-3 py-8 text-center text-gray-500 text-sm">Типы мероприятий не найдены</td></tr> : filteredEventTypes.map((type) => (
                  <tr key={type.id} className="hover:bg-gray-800/50 transition-colors"><td className="px-3 py-2 text-white text-sm">{type.name}</td><td className="px-3 py-2 text-right"><div className="flex items-center justify-end gap-1"><button disabled={!canAccess(user, 'contacts', 2)} onClick={() => { setEditingEventType(type); setEventTypeName(type.name); setEventTypeDialogOpen(true); }} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-gray-300 hover:text-accent-300 hover:bg-gray-800 rounded-lg transition-colors" aria-label="Редактировать"><Pencil className="w-3.5 h-3.5" /></button><button disabled={!canAccess(user, 'contacts', 3)} onClick={() => setDeleteDialog({ kind: 'eventType', id: type.id, title: type.name })} className="inline-flex min-h-11 min-w-11 md:min-h-9 md:min-w-9 items-center justify-center text-red-400 hover:bg-red-900/30 rounded-lg transition-colors" aria-label="Удалить"><Trash2 className="w-3.5 h-3.5" /></button></div></td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>
      {workDialogOpen && <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"><div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-4 space-y-3"><h3 className="text-white font-semibold">{editingWork ? 'Редактировать работу' : 'Новая работа'}</h3><input value={workName} onChange={(e)=>setWorkName(e.target.value)} className="min-h-11 w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded text-white" placeholder="Название" /><input value={workUnit} onChange={(e)=>setWorkUnit(e.target.value)} className="min-h-11 w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded text-white" placeholder="Ед. изм." />
        <label className="flex items-start gap-3 text-sm text-gray-200">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={subcontract} onChange={e => setSubcontract(e.target.checked)} />
          <span>Субподряд — оплата по договору
            <span className="mt-1 block text-xs text-gray-400">Исключить работу из расчёта выплат до назначения людей. После назначения способ оплаты выбирается у каждого человека.</span>
          </span>
        </label><div className="flex justify-end gap-2"><button disabled={!canAccess(user, 'contacts', 2)} onClick={()=>setWorkDialogOpen(false)} className="min-h-11 px-3 py-2 text-gray-300">Отмена</button><button disabled={!canAccess(user, 'contacts', 2)} onClick={async()=>{await handleUpsertWorkItem(editingWork||undefined); setWorkDialogOpen(false);}} className="min-h-11 px-3 py-2 bg-accent-500 rounded-lg text-gray-950 font-semibold">Сохранить</button></div></div></div>}
      {eventTypeDialogOpen && <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"><div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-4 space-y-3"><h3 className="text-white font-semibold">{editingEventType ? 'Редактировать тип мероприятия' : 'Новый тип мероприятия'}</h3><input value={eventTypeName} onChange={(e)=>setEventTypeName(e.target.value)} className="min-h-11 w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded text-white" placeholder="Название типа" /><div className="flex justify-end gap-2"><button disabled={!canAccess(user, 'contacts', 2)} onClick={()=>setEventTypeDialogOpen(false)} className="min-h-11 px-3 py-2 text-gray-300">Отмена</button><button disabled={!canAccess(user, 'contacts', 2)} onClick={async()=>{if(!eventTypeName.trim()) return; if(editingEventType) await updateEventType(editingEventType.id,eventTypeName.trim()); else await createEventType(eventTypeName.trim()); await loadData(); setEventTypeDialogOpen(false);}} className="min-h-11 px-3 py-2 bg-accent-500 rounded-lg text-gray-950 font-semibold">Сохранить</button></div></div></div>}
      {deleteDialog && <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"><div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-md p-4 space-y-3"><h3 className="text-white font-semibold">Удаление</h3><p className="text-gray-300 text-sm">Удалить «{deleteDialog.title}»?</p><div className="flex justify-end gap-2"><button disabled={!canAccess(user, 'contacts', 3)} onClick={()=>setDeleteDialog(null)} className="min-h-11 px-3 py-2 text-gray-300">Отмена</button><button disabled={!canAccess(user, 'contacts', 3)} onClick={async()=>{if(deleteDialog.kind==='work') await handleDeleteWorkItem(deleteDialog.id); else {const t=eventTypes.find(x=>x.id===deleteDialog.id); if(t) await handleDeleteEventType(t);} setDeleteDialog(null);}} className="min-h-11 px-3 py-2 bg-red-600 rounded text-white">Удалить</button></div></div></div>}
    </div>
  );
}
