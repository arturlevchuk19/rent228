import { GARAGE_GROUPS, type EventGarageVehicle } from '../lib/garage';
import { searchInputProps } from '../lib/searchInput';

export type GarageVehicleChoice = Pick<EventGarageVehicle, 'id' | 'name' | 'plate_number' | 'employment_type'>;

export function GarageVehicleChoices({ vehicles, group, onGroupChange, search, onSearchChange, loading, error, onSelect, inputClass }: {
  vehicles: GarageVehicleChoice[]; group: GarageVehicleChoice['employment_type'];
  onGroupChange: (group: GarageVehicleChoice['employment_type']) => void;
  search: string; onSearchChange: (search: string) => void; loading: boolean; error: boolean;
  onSelect: (vehicle: GarageVehicleChoice) => void; inputClass: string;
}) {
  const query = search.trim().toLocaleLowerCase('ru-RU');
  const visible = vehicles.filter(vehicle => vehicle.employment_type === group &&
    `${vehicle.name} ${vehicle.plate_number}`.toLocaleLowerCase('ru-RU').includes(query));
  return <>
    <div className="flex gap-2" role="group" aria-label="Группа автомобилей">
      {(['staff', 'freelance'] as const).map(value => <button key={value} type="button" aria-pressed={group === value}
        onClick={() => onGroupChange(value)}
        className={`min-h-11 rounded-lg px-4 py-2 text-sm ${group === value ? 'bg-accent-500 text-gray-950' : 'bg-gray-800 text-gray-300'}`}>
        {GARAGE_GROUPS[value]}
      </button>)}
    </div>
    <input autoFocus aria-label="Поиск автомобиля" placeholder="Название или номер" {...searchInputProps}
      value={search} onChange={event => onSearchChange(event.target.value)} className={inputClass} />
    {loading && <p role="status" className="text-sm text-gray-400">Загрузка автомобилей…</p>}
    {error && <p role="alert" className="text-sm text-red-300">Не удалось загрузить автомобили из гаража.</p>}
    {!loading && !error && !visible.length && <p className="py-2 text-sm text-gray-400">Автомобили не найдены.</p>}
    <ul className="max-h-[40dvh] overflow-y-auto">
      {visible.map(vehicle => <li key={vehicle.id} className="border-b border-gray-800">
        <button type="button" onClick={() => onSelect(vehicle)} className="flex min-h-11 w-full flex-wrap items-center gap-x-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-gray-800">
          <span className="break-words">{vehicle.name}</span><span className="text-gray-400">{vehicle.plate_number}</span>
        </button>
      </li>)}
    </ul>
  </>;
}
