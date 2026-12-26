import { useEffect, useState } from 'react';
import { Package, ChevronDown, ChevronRight } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { EquipmentItem } from '../lib/equipment';
import type { SerialAsset } from '../lib/serializedInventory';
import { getErrorMessage } from '../lib/errors';

type CaseRow=SerialAsset & {equipment:EquipmentItem|null};
export function CaseInventoryOverview({openModel,revision}:{openModel:(model:EquipmentItem)=>void;revision:number}) {
  const [shown,setShown]=useState(true);
  const [rows,setRows]=useState<CaseRow[]>([]);
  const [booked,setBooked]=useState<Set<string>>(new Set());
  const [search,setSearch]=useState('');
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    let current=true;
    async function load(){
      setLoading(true);
      try {
        const cases:CaseRow[]=[], activeIds=new Set<string>();
        for(let offset=0;;offset+=500){
          const {data,error}=await supabase.from('inventory_cases').select('*,equipment:equipment_items(*)').order('created_at').order('id').range(offset,offset+499);
          if(error)throw error;
          cases.push(...(data??[]) as unknown as CaseRow[]);
          if(!data||data.length<500)break;
        }
        for(let offset=0;;offset+=500){
          const {data,error}=await supabase.from('inventory_scan_bookings').select('case_id').not('case_id','is',null).is('closed_at',null).order('id').range(offset,offset+499);
          if(error)throw error;
          for(const row of data??[]) if(row.case_id)activeIds.add(row.case_id);
          if(!data||data.length<500)break;
        }
        if(current){setRows(cases);setBooked(activeIds);setError('');}
      }catch(e){if(current)setError(getErrorMessage(e));}finally{if(current)setLoading(false);}
    }
    void load();
    return()=>{current=false;};
  },[revision]);
  const filtered=rows.filter(row=>[row.equipment?.name,row.serial_number,row.qr_code].some(v=>v?.toLowerCase().includes(search.trim().toLowerCase())));
  return <section className="space-y-3 rounded-xl border border-gray-800 bg-gray-900 p-3">
    <button type="button" className="flex min-h-11 w-full items-center gap-2 text-left font-semibold text-white" onClick={()=>setShown(!shown)} aria-expanded={shown}>
      <Package size={18}/><span className="flex-1">Физические кейсы · {rows.length}</span>{shown?<ChevronDown size={18}/>:<ChevronRight size={18}/>}
    </button>
    {shown&&<>
      <input type="search" aria-label="Поиск физического кейса" placeholder="Модель, серийный номер, QR" value={search} onChange={e=>setSearch(e.target.value)} className="min-h-11 w-full rounded border border-gray-700 bg-gray-950 px-3 text-sm text-white"/>
      {loading&&<p className="text-sm text-gray-400">Загрузка кейсов…</p>}
      {error&&<p role="alert" className="text-sm text-red-400">{error}</p>}
      {!loading&&!error&&!filtered.length&&<p className="text-sm text-gray-400">Кейсы не найдены. Зарегистрируйте экземпляр в карточке модели.</p>}
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-left text-sm"><thead className="sticky top-0 bg-gray-800 text-xs text-gray-400"><tr><th className="p-3">Модель</th><th className="p-3">Номер / QR</th><th className="p-3">Статус</th></tr></thead>
          <tbody>{filtered.map(row=><tr key={row.id} className="border-t border-gray-800">
            <td className="p-3"><button type="button" disabled={!row.equipment} className="text-left text-accent-400 hover:underline" onClick={()=>{if(row.equipment)openModel(row.equipment);}}>{row.equipment?.name||'Кейс'}</button></td>
            <td className="p-3"><div className="text-white">{row.serial_number||'Без номера'}</div><div className="text-xs text-gray-400">{row.qr_code}</div></td>
            <td className="p-3 text-gray-300">{booked.has(row.id)?'На комплектации / выдан':row.status==='maintenance'?'Ремонт':row.status==='retired'?'Списан':row.sealed?'На складе · закрыт':'На складе · открыт'}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>;
}
