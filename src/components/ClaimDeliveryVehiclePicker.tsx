import { useEffect, useState } from 'react';
import { getClaimGarageVehicles } from '../lib/garage';
import { GarageVehicleChoices, type GarageVehicleChoice } from './GarageVehicleChoices';
import { PeoplePicker } from './PeoplePicker';

export function ClaimDeliveryVehiclePicker({ onSelect, onClose, inputClass }: {
  onSelect: (vehicle: GarageVehicleChoice) => void; onClose: () => void; inputClass: string;
}) {
  const [vehicles, setVehicles] = useState<GarageVehicleChoice[]>([]);
  const [group, setGroup] = useState<GarageVehicleChoice['employment_type']>('staff');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    getClaimGarageVehicles().then(rows => { if (active) setVehicles(rows); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <PeoplePicker title="Выберите автомобиль" closeLabel="Закрыть выбор автомобиля" onClose={onClose}>
    <div className="space-y-3">
      <GarageVehicleChoices vehicles={vehicles} group={group} onGroupChange={setGroup} search={search}
        onSearchChange={setSearch} loading={loading} error={error} onSelect={onSelect} inputClass={inputClass} />
    </div>
  </PeoplePicker>;
}
