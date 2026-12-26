import { useCallback, useEffect, useState } from 'react';
import { Package, QrCode, Lock, Unlock, Plus } from 'lucide-react';
import type { EquipmentItem } from '../lib/equipment';
import { createSerialAsset, isCaseType, listCaseContents, listSerialAssets, packUnitByQr, updateSerialAsset, type SerialAsset, type AssetStatus } from '../lib/serializedInventory';
import { InventoryQrLabel } from './InventoryQrLabel';
import { getErrorMessage } from '../lib/errors';

function CaseContents({asset, editable, onChanged}:{asset:SerialAsset;editable:boolean;onChanged:()=>void}) {
  const [rows,setRows]=useState<Awaited<ReturnType<typeof listCaseContents>>>([]);
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const refresh=useCallback(async()=>{try{setRows(await listCaseContents(asset.id));setError('');}catch(e){setError(getErrorMessage(e));}},[asset.id]);
  useEffect(()=>{void refresh();},[refresh]);
  const act=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await fn();setCode('');await refresh();onChanged();}catch(e){setError(getErrorMessage(e));}finally{setBusy(false);}};
  return <div className="space-y-3 rounded-lg border border-gray-800 p-3">
    <div className="flex items-center justify-between gap-2">
      <h4 className="text-sm font-medium text-white">Фактическое содержимое · {rows.length} шт.</h4>
      <button type="button" disabled={!editable||busy} onClick={()=>void act(()=>updateSerialAsset(asset.id,true,{sealed:!asset.sealed}))}
        className="flex min-h-11 items-center gap-2 rounded border border-gray-700 px-3 text-xs text-accent-400 disabled:opacity-40">
        {asset.sealed?<Unlock size={15}/>:<Lock size={15}/>} {asset.sealed?'Снять пломбу':'Опломбировать'}
      </button>
    </div>
    {asset.sealed && <p className="text-xs text-green-400">Кейс закрыт; при сканировании учитываются все перечисленные приборы.</p>}
    {editable&&!asset.sealed&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(code.trim())void act(()=>packUnitByQr(asset.id,code));}}>
      <input className="min-h-11 min-w-0 flex-1 rounded bg-gray-950 border border-gray-700 px-3 text-sm text-white" placeholder="QR прибора" value={code} onChange={e=>setCode(e.target.value)} />
      <button disabled={busy||!code.trim()} className="min-h-11 rounded bg-accent-500 px-3 text-sm text-gray-950 disabled:opacity-40">Вложить</button>
    </form>}
    {!rows.length&&<p className="text-sm text-gray-400">Кейс пока пуст. Зарегистрируйте экземпляры приборов и добавьте по их QR.</p>}
    {rows.map(row=><div key={row.id} className="flex items-center justify-between gap-3 border-t border-gray-800 pt-2 text-sm">
      <div className="min-w-0"><div className="text-white">{row.equipment?.name||'Прибор'}</div><div className="text-xs text-gray-400">{row.serial_number} · {row.qr_code}</div></div>
      {editable&&!asset.sealed&&<button type="button" disabled={busy} onClick={()=>void act(()=>updateSerialAsset(row.id,false,{case_id:null}))} className="min-h-11 text-xs text-accent-400">Извлечь</button>}
    </div>)}
    {error&&<p role="alert" className="text-sm text-red-400">{error}</p>}
  </div>;
}

export function SerialAssetsPanel({item,editable}:{item:EquipmentItem;editable:boolean}) {
  const caseModel=isCaseType(item.type);
  const [assets,setAssets]=useState<SerialAsset[]>([]);
  const [serial,setSerial]=useState('');
  const [selected,setSelected]=useState<string|null>(null);
  const [editSerial,setEditSerial]=useState('');
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const refresh=useCallback(async()=>{try{setAssets(await listSerialAssets(item.id,caseModel));setError('');}catch(e){setError(getErrorMessage(e));}finally{setLoading(false);}},[item.id,caseModel]);
  useEffect(()=>{void refresh();},[refresh]);
  const active=assets.filter(asset=>asset.status!=='retired').length;
  const act=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await fn();await refresh();}catch(e){setError(getErrorMessage(e));}finally{setBusy(false);}};
  const current=assets.find(a=>a.id===selected);
  if(item.object_type==='virtual'||item.rental_type==='sublease')return <p className="text-sm text-gray-400">Экземпляры доступны для собственного физического оборудования.</p>;
  if(loading)return <p className="text-gray-400">Загрузка экземпляров…</p>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold text-white">{caseModel?'Физические кейсы':'Серийные экземпляры'}</h3>
      <span className="text-sm tabular-nums text-gray-400">Зарегистрировано {active} / {item.quantity}</span>
    </div>
    {editable&&active<item.quantity&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(serial.trim())void act(async()=>{await createSerialAsset(item.id,caseModel,serial);setSerial('');});}}>
      <input value={serial} onChange={e=>setSerial(e.target.value)} placeholder="Серийный / инвентарный номер" maxLength={160} className="min-h-11 min-w-0 flex-1 rounded bg-gray-950 border border-gray-700 px-3 text-sm text-white" required/>
      <button disabled={busy||!serial.trim()} className="flex min-h-11 items-center gap-2 rounded bg-accent-500 px-3 text-sm text-gray-950 disabled:opacity-40"><Plus size={16}/> Зарегистрировать</button>
    </form>}
    {error&&<div role="alert" className="rounded border border-red-800 p-3 text-sm text-red-400">{error}<button className="ml-2 underline" onClick={()=>void refresh()}>Повторить</button></div>}
    {!assets.length&&!error&&<p className="text-sm text-gray-400">Пока нет зарегистрированных экземпляров. Остаток каталога не изменяется при регистрации.</p>}
    <div className="overflow-x-auto rounded-lg border border-gray-800">
      <table className="w-full text-left text-sm"><thead className="bg-gray-800 text-xs text-gray-400"><tr><th className="p-3">Номер</th><th className="p-3">Состояние</th><th className="p-3">QR</th></tr></thead>
      <tbody>{assets.map(asset=><tr key={asset.id} className="border-t border-gray-800">
        <td className="p-3 text-white"><button className="text-left underline-offset-2 hover:underline" onClick={()=>{setSelected(asset.id);setEditSerial(asset.serial_number||'');}}>{asset.serial_number||'Без номера · '+asset.id.slice(0,8)}</button></td>
        <td className="p-3 text-gray-300">{asset.status==='in_stock'?'Исправен':asset.status==='maintenance'?'Ремонт':'Списан'} {asset.sealed?' · Закрыт':''} {asset.case_id?' · В кейсе':''}</td>
        <td className="p-3"><button type="button" aria-label="Открыть QR и карточку" onClick={()=>{setSelected(asset.id);setEditSerial(asset.serial_number||'');}} className="min-h-11 min-w-11 text-accent-400"><QrCode className="inline" size={18}/></button></td>
      </tr>)}</tbody></table>
    </div>
    {current&&<section className="space-y-3 rounded-lg border border-gray-700 p-3">
      <div className="flex items-center justify-between"><h4 className="flex items-center gap-2 text-white"><Package size={18}/> {caseModel?'Карточка кейса':'Карточка экземпляра'}</h4><button type="button" className="min-h-11 text-gray-400" onClick={()=>setSelected(null)}>Закрыть</button></div>
      <InventoryQrLabel code={current.qr_code} name={item.name} serial={current.serial_number}/>
      {editable&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(editSerial.trim())void act(()=>updateSerialAsset(current.id,caseModel,{serial_number:editSerial.trim()}));}}>
        <input aria-label="Серийный номер" maxLength={160} value={editSerial} onChange={e=>setEditSerial(e.target.value)} className="min-h-11 flex-1 rounded border border-gray-700 bg-gray-950 px-3 text-sm text-white"/>
        <button disabled={busy||!editSerial.trim()} className="min-h-11 rounded border border-gray-700 px-3 text-sm text-accent-400">Сохранить номер</button>
        <select aria-label="Состояние" value={current.status} disabled={busy} onChange={e=>void act(()=>updateSerialAsset(current.id,caseModel,{status:e.target.value as AssetStatus}))} className="rounded bg-gray-950 border border-gray-700 px-2 text-sm text-white">
          <option value="in_stock">Исправен</option><option value="maintenance">Ремонт</option><option value="retired">Списан</option>
        </select>
      </form>}
      {caseModel&&<CaseContents key={current.id} asset={current} editable={editable} onChanged={()=>void refresh()}/>}
    </section>}
  </div>;
}
