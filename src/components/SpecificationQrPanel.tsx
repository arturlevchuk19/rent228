import { useCallback, useEffect, useState } from 'react';
import { Package, QrCode, RefreshCw, Undo2 } from 'lucide-react';
import { inventoryProgress, listInventoryBookings, scanInventoryAsset, type InventoryBooking, type InventoryPlan } from '../lib/serializedInventory';
import { getErrorMessage } from '../lib/errors';

export function SpecificationQrPanel({eventId,budgetId,plan,editable,shipped,returned}:{eventId:string;budgetId:string;plan:InventoryPlan[];editable:boolean;shipped:boolean;returned:boolean}) {
  const [bookings,setBookings]=useState<InventoryBooking[]>([]);
  const [code,setCode]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [loaded,setLoaded]=useState(false);
  const refresh=useCallback(async()=>{try{setBookings(await listInventoryBookings(eventId,budgetId));setLoaded(true);setError('');}catch(e){setError(getErrorMessage(e));}},[eventId,budgetId]);
  useEffect(()=>{
    void refresh();
    const timer=window.setInterval(()=>void refresh(),15000);
    return()=>window.clearInterval(timer);
  },[refresh]);
  const action=async(qr:string,mode:'pack'|'return'|'undo')=>{
    setBusy(true);setError('');setMessage('');
    try{const count=await scanInventoryAsset(eventId,budgetId,qr,mode);setCode('');await refresh();setMessage(mode==='pack'?'Учтено физических объектов: '+count:mode==='undo'?'Сборка отменена':'Принято физических объектов: '+count);}
    catch(e){setError(getErrorMessage(e));}finally{setBusy(false);}
  };
  const progress=inventoryProgress(plan,bookings);
  const roots=bookings.filter(b=>!b.source_case_id&&b.disposition!=='cancelled');
  const canScan=editable&&!returned;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-semibold text-white"><QrCode size={18}/> QR-комплектация</h3>
      <button type="button" className="flex min-h-11 items-center gap-2 rounded border border-gray-700 px-3 text-sm text-gray-300" onClick={()=>void refresh()}><RefreshCw size={15}/> Обновить</button>
    </div>
    <p className="text-sm text-gray-400">Сканирование комплектует физические экземпляры, не меняя смету. Один код закрытого кейса учитывает его фактическое содержимое. Ручные отметки основного списка остаются отдельными.</p>
    {canScan&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(code.trim())void action(code,shipped?'return':'pack');}}>
      <input autoComplete="off" autoFocus aria-label="QR-код кейса или прибора" value={code} onChange={e=>setCode(e.target.value)} placeholder="Отсканируйте QR (или введите код)" className="min-h-12 min-w-0 flex-1 rounded border border-gray-700 bg-gray-950 px-3 text-sm text-white"/>
      <button disabled={busy||!loaded||!code.trim()} className="min-h-12 rounded bg-accent-500 px-4 font-medium text-gray-950 disabled:opacity-40">{shipped?'Принять':'Собрать'}</button>
    </form>}
    {error&&<p role="alert" className="rounded border border-red-800 p-3 text-sm text-red-400">{error}</p>}
    {message&&<p role="status" className="text-sm text-green-400">{message}</p>}
    {loaded&&<div className="overflow-x-auto rounded border border-gray-800">
      <table className="w-full text-left text-sm"><thead className="bg-gray-800 text-xs text-gray-400"><tr>{['Оборудование','План','Собрано','Осталось','Сверх плана','Возврат'].map(label=><th key={label} className="p-3">{label}</th>)}</tr></thead>
      <tbody>{progress.map(row=><tr key={row.equipmentId} className="border-t border-gray-800 text-gray-200"><td className="p-3 text-white">{row.name}</td><td className="p-3">{row.planned}</td><td className="p-3 text-green-400">{row.packed}</td><td className={'p-3 '+(row.remaining?'text-amber-400':'text-gray-400')}>{row.remaining}</td><td className={'p-3 '+(row.extra?'text-amber-400':'text-gray-400')}>{row.extra}</td><td className="p-3">{row.returned}</td></tr>)}</tbody></table>
    </div>}
    <h4 className="text-sm font-semibold text-white">Физические объекты</h4>
    {loaded&&!roots.length&&<p className="text-sm text-gray-400">Ещё ничего не сканировали.</p>}
    {roots.map(row=><article key={row.id} className="space-y-2 rounded border border-gray-800 bg-gray-900 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0"><div className="flex items-center gap-2 font-medium text-white">{row.case_id?<Package size={17}/>:<QrCode size={17}/>} {row.equipment_name} · {row.serial_number||row.qr_code.slice(-8)}</div><p className="break-all text-xs text-gray-400">{row.qr_code} · {row.disposition==='returned'?'Возвращено':'Собрано'}</p></div>
        {canScan&&!row.closed_at&&!shipped&&<button type="button" disabled={busy} onClick={()=>void action(row.qr_code,'undo')} className="flex min-h-11 items-center gap-1 text-xs text-accent-400"><Undo2 size={15}/> Отменить сборку</button>}
      </div>
      {row.case_id&&bookings.filter(b=>b.source_case_id===row.case_id&&b.booked_at===row.booked_at&&b.disposition!=='cancelled').map(child=><div key={child.id} className="ml-4 border-l border-gray-700 pl-3 text-sm text-gray-300">↳ {child.equipment_name} · {child.serial_number||child.qr_code.slice(-8)}</div>)}
    </article>)}
  </div>;
}
