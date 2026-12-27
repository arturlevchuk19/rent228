import { useEffect, useState } from 'react';
import { getLedModules } from '../lib/equipmentCompositions';
import { compatibleModules, recommend, screenSize, type LedLine } from '../lib/ledPlan';

interface Props {
  name: string;
  notes: string;
  count: number;
  initial: {equipmentId?:string|null; quantity:number}[];
  onClose: () => void;
  onSave: (items:LedLine[]) => void;
}

export function LedSpecificationPanel({name, notes, count, initial, onSave, onClose}:Props) {
  const target = screenSize(notes+' '+name);
  const [lines,setLines] = useState<ReturnType<typeof recommend>>([]);
  const [status,setStatus] = useState('Загрузка модулей…');
  const [saved] = useState(initial);
  useEffect(()=>{
    let current=true;
    getLedModules().then(data=>{
      if(!current) return;
      const options=compatibleModules(name+' '+notes,data);
      const suggested=recommend(options,screenSize(notes+' '+name),count);
      const restore=saved.some(row=>options.some(m=>m.id===row.equipmentId));
      setLines(restore ? options.map(m=>({...m,quantity:saved.find(r=>r.equipmentId===m.id)?.quantity ?? 0})) : suggested);
      setStatus(options.length ? '' : 'Не найдены совместимые модули');
    }).catch(()=>{if(current)setStatus('Не удалось загрузить модули')});
    return ()=>{current=false};
  },[name,notes,count,saved]);
  const area=lines.reduce((sum,m)=>sum+m.area*m.quantity,0);
  const required=target.area*count;
  const format=(value:number)=>value.toLocaleString('ru-RU',{maximumFractionDigits:3});
  const change=(id:string,n:number)=>setLines(old=>old.map(m=>m.id===id?{...m,quantity:Number.isSafeInteger(n)&&n>0?n:0}:m));
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-3">
    <section role="dialog" aria-modal="true" aria-label="Модули экрана" className="max-h-[90dvh] w-full max-w-xl space-y-4 overflow-auto rounded-xl border border-gray-700 bg-gray-900 p-5 text-white">
      <h3 className="text-lg font-semibold">{name}</h3>
      <p className="text-sm text-gray-300">{count} экр. · {required ? 'Нужно '+format(required)+' м²' : 'Площадь не задана'} · Выбрано {format(area)} м²</p>
      {status && <p>{status}</p>}
      {lines.map(m=><div key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-800 p-3">
        <span className="min-w-40 flex-1 text-sm">{m.name}</span>
        <div className="flex items-center">
          <button type="button" className="h-11 w-11" aria-label={'Уменьшить '+m.name} onClick={()=>change(m.id,m.quantity-1)}>−</button>
          <input type="number" min="0" aria-label={m.name} className="h-11 w-20 rounded bg-gray-950 text-center" value={m.quantity||''} placeholder="0" onChange={e=>change(m.id,e.target.valueAsNumber)}/>
          <button type="button" className="h-11 w-11" aria-label={'Увеличить '+m.name} onClick={()=>change(m.id,m.quantity+1)}>+</button>
        </div>
      </div>)}
      {!!required && <button type="button" className="text-sm text-accent-400" onClick={()=>setLines(recommend(lines,target,count))}>Восстановить рекомендацию</button>}
      {!!required && area!==required && <p className="text-sm text-amber-400">{area<required?'Не хватает':'Сверх плана'} {format(Math.abs(required-area))} м²</p>}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose}>Отмена</button>
        <button type="button" disabled={!area} className="rounded bg-accent-500 px-4 py-3 text-gray-950 disabled:opacity-40" onClick={()=>onSave(lines.filter(m=>m.quantity))}>Применить модули</button>
      </div>
    </section>
  </div>;
}
