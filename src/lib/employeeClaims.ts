import type { BUDGET_MARKER_COLORS } from './budgetCoefficientGroups';
import { supabase } from './supabase';
import { prepareGaragePhoto } from './garagePhoto';
export type ClaimState = 'draft'|'submitted'|'approved'|'paid'|'rejected';
export type ClaimKind = 'time'|'trip'|'warehouse'|'expense'|'allowance';
export interface ClaimLine {
 warehouse_reference_amount?:number;
 id?:number; kind:ClaimKind; work_name?:string; starts_at?:string; ends_at?:string;
 break_minutes?:number|string; kilometers?:number|string; own_car?:boolean; own_fuel?:boolean;
 description?:string; receipt_path?:string; vehicle_id?:string; vehicle_name?:string; amount?:number|string; rate?:number|string; minutes?:number; calculation?:'fixed'|'hourly'; budget_id?:string;
}
export interface ClaimPerson {id:string;full_name:string;account_user_id?:string|null;employment_type?:'staff'|'freelance'|null;installation_rate:number;warehouse_rate:number;warehouse_work_rate?:number;}
export type AccountingMarkerColor = typeof BUDGET_MARKER_COLORS[number];
export interface ClaimEvent {id:string;name:string;event_date:string;venue?:string|null;event_end_date?:string;deadline:string|null;status?:string;accounting_cash?:boolean|null;accounting_marker_color?:AccountingMarkerColor|null;}
export interface ClaimRates {driver_rate:number;car_rate:number;fuel_rate:number;}
export interface EmployeeClaim {id:string;user_id:string|null;personnel_id:string;employee_name:string;event_id:string|null;event_name:string;state:ClaimState;lines:ClaimLine[];work_amount:number;expense_amount:number;total:number;revision:number;review_note:string;created_at:string;updated_at:string;submitted_at?:string|null;approved_at?:string|null;paid_at?:string|null;}
export interface ClaimAssignment { id: string; event_id: string; event_name: string; event_date: string; venue: string | null; work_name: string; hours: string | null; starts_at?: string | null; ends_at?: string | null; rate?: string | null; employee_name?: string | null; }
export interface ClaimBootstrap {personnel:ClaimPerson|null;people:ClaimPerson[];events:ClaimEvent[];settings:ClaimRates;today:string;assignments?:ClaimAssignment[];}
export const CLAIM_STATES:Record<ClaimState,string>={draft:'Черновик',submitted:'На проверке',approved:'Утверждено',paid:'Выплачено',rejected:'Отклонено'};
export async function claimBootstrap():Promise<ClaimBootstrap>{const {data,error}=await supabase.rpc('employee_claim_bootstrap');if(error)throw error;return data;}
export async function saveAccountingEventMarker(eventId: string, color: AccountingMarkerColor | null) {
  const markers = supabase.from('accounting_event_markers');
  const { error } = color
    ? await markers.upsert({ event_id: eventId, color })
    : await markers.delete().eq('event_id', eventId);
  if (error) throw error;
}
export async function getClaimRates(): Promise<ClaimRates> {
 const { data, error } = await supabase.from('employee_claim_settings').select('driver_rate, car_rate, fuel_rate').eq('id', true).single();
 if (error) throw error;
 return data;
}
export async function listAccountingAssignments(): Promise<ClaimAssignment[]> {
 const { data, error } = await supabase.rpc('event_work_assignments', { p_review: true });
 if (error) throw error;
 return data || [];
}
export async function claimWorks(eventId:string):Promise<{works:string[];fixed_rates:Record<string,number>;budget_name?:string}>{const {data,error}=await supabase.rpc('employee_claim_context',{p_event:eventId});if(error)throw error;return {...data,fixed_rates:data.fixed_rates||{}};}
export async function listClaims(userId?:string):Promise<EmployeeClaim[]>{let query=supabase.from('employee_claims').select('*').order('updated_at',{ascending:false});if(userId)query=query.eq('user_id',userId);const {data,error}=await query;if(error)throw error;return data||[];}
export async function findClaimById(id: string): Promise<EmployeeClaim | null> {
 const { data, error } = await supabase.from('employee_claims').select('*').eq('id', id).maybeSingle();
 if (error) throw error;
 return data;
}
function claimPayload(lines: ClaimLine[]) {
 const numeric=(value:unknown)=>{const parsed=Number(String(value??0).replace(',','.'));if(!Number.isFinite(parsed))throw Error('Проверьте числовые поля заявки');return parsed;};
 return lines.map(line=>({...line,break_minutes:0,kilometers:line.kind==='trip'?numeric(line.kilometers):undefined,amount:['expense','allowance'].includes(line.kind)||line.calculation==='fixed'?numeric(line.amount):undefined,rate:line.rate===undefined?undefined:numeric(line.rate),starts_at:(line.kind==='time'||line.kind==='warehouse')?minskInstant(line.starts_at||''):undefined,ends_at:(line.kind==='time'||line.kind==='warehouse')?minskInstant(line.ends_at||''):undefined}));
}
export async function submitClaimCorrection(claim: EmployeeClaim, lines: ClaimLine[]) {
 const { error } = await supabase.rpc('accounting_submit_claim_correction', { p_claim: claim.id, p_revision: claim.revision, p_lines: claimPayload(lines) });
 if (error) throw error;
}
export async function saveClaim(claim:EmployeeClaim|null,eventId:string,lines:ClaimLine[],submit:boolean,personnelId?:string,note='',requestId?:string):Promise<EmployeeClaim>{
 const {data,error}=await supabase.rpc('employee_claim_save',{p_id:claim?.id||requestId||null,p_event:eventId||null,p_lines:claimPayload(lines),p_submit:submit,p_revision:claim?.revision??null,p_personnel:personnelId||null,p_note:note});if(error)throw error;return data;
}
export async function accrueClaimVehicle(claim: Pick<EmployeeClaim, 'id' | 'revision'>, index: number, price: number): Promise<boolean> {
 const { data, error } = await supabase.rpc('accounting_claim_vehicle_accrual', {
   p_claim: claim.id, p_revision: claim.revision, p_line: index, p_price: price,
 });
 if (error) throw error;
 return data;
}
export async function deleteClaimDraft(claim: Pick<EmployeeClaim, 'id' | 'revision'>): Promise<void> {
 const { error } = await supabase.rpc('employee_claim_delete_draft', { p_id: claim.id, p_revision: claim.revision });
 if (error) throw error;
}
export async function reviewClaim(claim:EmployeeClaim,action:'approve'|'pay'|'reject'|'return'|'withdraw',note=''){const {data,error}=await supabase.rpc('employee_claim_review',{p_id:claim.id,p_action:action,p_revision:claim.revision,p_note:note});if(error)throw error;return data as EmployeeClaim;}
export async function claimHistory(id:string){const {data,error}=await supabase.from('employee_claim_history').select('id,action,actor_id,created_at,before_value,after_value').eq('claim_id',id).order('created_at',{ascending:false});if(error)throw error;return data||[];}
export async function saveClaimRates(rates:ClaimRates){const {error}=await supabase.rpc('employee_claim_set_rates',{p_driver:rates.driver_rate,p_car:rates.car_rate,p_fuel:rates.fuel_rate});if(error)throw error;}
export async function uploadClaimReceipt(file:File,folder:string){const photo=await prepareGaragePhoto(file);const path=`${folder}/${crypto.randomUUID()}.jpg`;const {error}=await supabase.storage.from('claim-receipts').upload(path,photo,{contentType:'image/jpeg',upsert:false});if(error)throw error;return path;}
export async function openClaimReceipt(path:string){const {data,error}=await supabase.storage.from('claim-receipts').createSignedUrl(path,120);if(error)throw error;return data.signedUrl;}
export { minskToday, minskInput, minskInstant, tripRate, lineEstimate, claimLineError, sumClaimAmounts } from './employeeClaimMath';
import { minskInstant } from './employeeClaimMath';

export async function cancelExpensePayment(claim: EmployeeClaim) {
  const { error } = await supabase.rpc('employee_claim_cancel_expense_payment', {
    p_claim: claim.id, p_revision: claim.revision,
  });
  if (error) throw error;
}
