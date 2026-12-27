import type { EquipmentModule } from './equipmentCompositions';
export type LedLine = { id: string; name: string; sku: string; quantity: number };
const normalize = (s: string) => s.toLowerCase().replace(/,/g, '.').replace(/р/g,'p');
export function dimensions(text: string) {
  const match = normalize(text).match(/(\d+(?:\.\d+)?)\s*[xх×]\s*(\d+(?:\.\d+)?)/);
  return match && {width: Number(match[1]), height: Number(match[2])};
}
export function screenSize(text: string) {
  const size = dimensions(text);
  return {size, area: size ? size.width * size.height : Number(normalize(text).match(/(\d+(?:\.\d+)?)\s*м(?:²|2|\.\s*кв)/)?.[1] || 0)};
}
export function compatibleModules(screen: string, modules: EquipmentModule[]) {
  const pitch = (s: string) => normalize(s).match(/p\s*(\d+(?:\.\d+)?)/)?.[1];
  return modules.flatMap(m => {
    const text = m.name + ('note' in m ? ' '+m.note : '');
    const size = dimensions(text);
    if (!size || !/модуль/i.test(text) || /кейс|[сc]ase/i.test(m.name) ||
      ('object_type' in m && m.object_type === 'virtual') ||
      (pitch(screen) && pitch(text) !== pitch(screen))) return [];
    if (size.width !== 0.5 || ![0.5,1].includes(size.height)) return [];
    return [{id:m.id,name:m.name,sku:m.sku,area:size.width*size.height,quantity:0}];
  }).sort((a,b)=>b.area-a.area);
}

export function recommend(modules: (LedLine & {area:number})[], target: ReturnType<typeof screenSize>, count: number) {
  const result = modules.map(m=>({...m,quantity:0}));
  const large = result.find(m=>m.area===0.5);
  const small = result.find(m=>m.area===0.25);
  const {size,area} = target;
  if (!area) return result;
  // A half-height row needs one square module in each column, per screen.
  const columns = size ? Math.ceil(size.width*2) : 1;
  let quarters = size ? columns*Math.ceil(size.height*2) : Math.ceil(area*4);
  if (large) {
    const pairs = quarters/(2*columns);
    large.quantity = columns*(small ? Math.floor(pairs) : Math.ceil(pairs));
    quarters -= large.quantity*2;
  }
  if (small) small.quantity = quarters;
  return result.map(m=>({...m,quantity:m.quantity*count}));
}
