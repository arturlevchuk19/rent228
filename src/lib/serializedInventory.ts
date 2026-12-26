import { supabase } from './supabase';

import type { SerialAsset, InventoryBooking } from './inventoryMath';
export * from './inventoryMath';
const table = (isCase: boolean) => isCase ? 'inventory_cases' : 'equipment_serial_units';
export async function listSerialAssets(equipmentId: string, isCase:boolean): Promise<SerialAsset[]> {
  const {data,error} = await supabase.from(table(isCase)).select('*').eq('equipment_id',equipmentId).order('created_at').order('id');
  if(error) throw error; return (data ?? []) as SerialAsset[];
}
export async function createSerialAsset(equipmentId:string,isCase:boolean,serial:string) {
  const value=serial.trim();
  if(!value)throw new Error('Введите серийный номер');
  const {error}=await supabase.from(table(isCase)).insert({equipment_id:equipmentId,serial_number:value});
  if(error)throw error;
}
export async function updateSerialAsset(id:string,isCase:boolean,patch:Partial<Pick<SerialAsset,'serial_number'|'status'|'sealed'|'case_id'>>) {
  const {error}=await supabase.from(table(isCase)).update(patch).eq('id',id).select('id').single();
  if(error)throw error;
}
export async function listCaseContents(caseId:string):Promise<(SerialAsset & {equipment:{name:string}|null})[]> {
  const {data,error}=await supabase.from('equipment_serial_units').select('*,equipment:equipment_items(name)').eq('case_id',caseId).order('created_at');
  if(error)throw error; return (data ?? []) as unknown as (SerialAsset & {equipment:{name:string}|null})[];
}
export async function packUnitByQr(caseId:string,qr:string) {
  const code=qr.trim().toUpperCase();
  if(!code.startsWith('RM-U-')) throw new Error('Отсканируйте QR-код отдельного прибора');
  const {data,error}=await supabase.from('equipment_serial_units').select('id,case_id').eq('qr_code','RM-U-'+code.slice(5).toLowerCase()).single();
  if(error)throw new Error('Экземпляр не найден');
  if(data.case_id && data.case_id!==caseId)throw new Error('Сначала извлеките экземпляр из другого кейса');
  await updateSerialAsset(data.id,false,{case_id:caseId});
}
export async function listInventoryBookings(eventId:string,budgetId:string):Promise<InventoryBooking[]> {
  const rows: InventoryBooking[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await supabase.from('inventory_scan_bookings').select('*').eq('event_id',eventId).eq('budget_id',budgetId).order('booked_at').order('id').range(offset,offset+499);
    if(error)throw error; rows.push(...(data??[]) as InventoryBooking[]); if(!data||data.length<500)return rows;
  }
}
export async function scanInventoryAsset(eventId:string,budgetId:string,code:string,action:'pack'|'return'|'undo') {
  if(!navigator.onLine)throw new Error('Для QR-комплектации требуется подключение к интернету');
  const {data,error}=await supabase.rpc('scan_inventory_asset',{p_event_id:eventId,p_budget_id:budgetId,p_code:code.trim(),p_action:action});
  if(error)throw error; return Number(data);
}
