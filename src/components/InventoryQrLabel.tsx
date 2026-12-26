import { useMemo } from 'react';
import { inventoryQrSvg } from '../lib/inventoryQr';

export function InventoryQrLabel({code,name,serial}:{code:string;name:string;serial?:string|null}) {
  const svg=useMemo(()=>inventoryQrSvg(code),[code]);
  const image='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  function download() {
    const a=document.createElement('a');a.href=image;a.download=code+'.svg';a.click();
  }
  return <div className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-700 p-3">
    <img src={image} alt={'QR '+code} className="h-28 w-28 bg-white" />
    <div className="min-w-0 flex-1 space-y-1">
      <div className="text-sm font-medium text-white">{name}</div>
      <div className="text-xs text-gray-300">{serial || 'Серийный номер не указан'}</div>
      <code className="break-all text-xs text-gray-400">{code}</code>
      <div className="flex flex-wrap gap-3 text-sm text-accent-400">
        <button type="button" className="min-h-11 underline" onClick={download}>Скачать QR (SVG)</button>
        <button type="button" className="min-h-11 underline" onClick={()=>void navigator.clipboard.writeText(code)}>Копировать код</button>
      </div>
    </div>
  </div>;
}
