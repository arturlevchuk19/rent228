export const CASE_TYPES = ['case','cases','кейс','кейсы','flightcase'] as const;
export const isCaseType = (type: string | null | undefined) => CASE_TYPES.some(value => value === type?.trim().toLowerCase());
export type AssetStatus = 'in_stock' | 'maintenance' | 'retired';
export interface SerialAsset {
  id: string;
  equipment_id: string;
  serial_number: string | null;
  qr_code: string;
  status: AssetStatus;
  created_at: string;
  case_id?: string | null;
  sealed?: boolean;
}
export interface InventoryBooking {
  id: string; event_id: string; budget_id: string; equipment_id: string;
  unit_id: string | null; case_id: string | null; source_case_id: string | null;
  serial_number: string | null; qr_code: string; equipment_name: string;
  booked_at: string; closed_at: string | null; disposition: 'returned' | 'cancelled' | null;
}
export interface InventoryPlan { equipmentId: string; name: string; quantity: number; }
export function inventoryProgress(plan: InventoryPlan[], bookings: InventoryBooking[]) {
  const counts = new Map<string,{name:string; planned:number; packed:number; returned:number; active:number}>();
  for (const row of plan) {
    const count = counts.get(row.equipmentId) ?? {name:row.name,planned:0,packed:0,returned:0,active:0};
    count.planned += row.quantity; counts.set(row.equipmentId,count);
  }
  for(const row of bookings) {
    if(row.disposition==='cancelled') continue;
    // Unplanned containers are represented in the case list, not counted as devices.
    if(row.case_id && !counts.has(row.equipment_id)) continue;
    const count = counts.get(row.equipment_id) ?? {name:row.equipment_name,planned:0,packed:0,returned:0,active:0};
    count.packed++;
    if(row.disposition==='returned') count.returned++; else count.active++;
    counts.set(row.equipment_id,count);
  }
  return [...counts].map(([equipmentId,row])=>({equipmentId,...row,remaining:Math.max(0,row.planned-row.packed),extra:Math.max(0,row.packed-row.planned)}));
}

// Allocate a scanned unit once, even when several screens use the same model.
export function allocateScans<T extends InventoryPlan & {budgetItemId:string}>(plan:T[], bookings:InventoryBooking[]) {
  const totals=new Map(inventoryProgress(plan,bookings).map(row=>[row.equipmentId,row]));
  const result=new Map<string,{packed:number;returned:number}>();
  for(const item of plan) {
    const row=totals.get(item.equipmentId);
    if(!row?.packed) continue;
    const packed=Math.min(row.packed,item.quantity);
    const returned=Math.min(row.returned,packed);
    row.packed-=packed;
    row.returned-=returned;
    result.set(item.budgetItemId,{packed,returned});
  }
  return result;
}
