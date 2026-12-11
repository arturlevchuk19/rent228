import fs from 'node:fs';import ts from 'typescript';import assert from 'node:assert/strict';
let html='';
let contentBottom=980;
const pageLabels=[];
globalThis.window={scrollX:0,scrollY:0,innerHeight:900};
const nativeTimeout=globalThis.setTimeout;globalThis.setTimeout=(fn,ms)=>ms===0?nativeTimeout(fn,ms):nativeTimeout(fn,ms).unref();
globalThis.Image=class { width=10;height=10;set src(value){queueMicrotask(()=>this.onload());} };
globalThis.document={documentElement:{clientWidth:1200},fonts:{ready:Promise.resolve()},createElement:tag=>tag==='canvas'?{getContext:()=>({drawImage:()=>{}}),toDataURL:()=> 'data:image/png;base64,AA'}:{style:{},innerHTML:'',get scrollHeight(){return contentBottom+20;},lastElementChild:{getBoundingClientRect:()=>({bottom:contentBottom})},getBoundingClientRect:()=>({width:800,top:0,left:0}),remove:()=>{}},body:{appendChild:element=>{html=element.innerHTML;}}};
globalThis.requestAnimationFrame=callback=>{callback();return 1;};
const cache=new Map();
function load(file){if(cache.has(file))return cache.get(file);const exports={};cache.set(file,exports);new Function('exports','require',ts.transpile(fs.readFileSync(file,'utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}))(exports,name=>name==='jspdf'?class{addImage(){}addPage(){}addFileToVFS(){}addFont(){}setFont(){}setFontSize(){}setTextColor(){}text(label){pageLabels.push(label);}save(){}}:name==='html2canvas'?async()=>({width:1000,height:1000,toDataURL:()=> 'data:image/png;base64,AA'}):name==='./budgetDisplayName'?load('src/lib/budgetDisplayName.ts'):name==='./budgetPricing'?load('src/lib/budgetPricing.ts'):name==='./specificationPdfFonts'?{regularFont:''}:name==='./pdfPagination'?{...load('src/lib/pdfPagination.ts'),measurePdfBlocks:()=>[]}:{});return exports;}
const {generateBudgetPDF}=load('src/lib/pdfGenerator.ts');const {ceilCurrencyUnit,calcCombinedTotal,roundBudgetTotalDown,getBudgetNonCashMultiplier}=load('src/lib/budgetPricing.ts');
assert.equal(ceilCurrencyUnit(3.0000000000000004),3);assert.equal(ceilCurrencyUnit(3.001),4);assert.equal(ceilCurrencyUnit(0),0);assert.equal(roundBudgetTotalDown(294),290);assert.equal(roundBudgetTotalDown(322),320);assert.equal(roundBudgetTotalDown(325),325);
const rows=(extra=false,coefficient=0)=>[{category_id:'c',equipment:{name:'Жидкость',category:'Расходные материалы'},quantity:7,price:10,total:70,multi_day_rate_override:coefficient,is_extra:extra},{category_id:'c',equipment:{name:'Батарейки',category:'Расходные материалы'},quantity:28,price:1.1,total:30.8,multi_day_rate_override:coefficient,is_extra:extra}];
const data={eventName:'Проверка',categories:[{id:'c',name:'Расходные материалы'}],exchangeRate:3,budgetDays:7,budgetTotalsMode:'day1_plus_combined'};
const values=row=>[...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(match=>match[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim());
const workRows = ['Доставка персонала', 'Доставка тех. персонала', 'Доставка оборудования', 'Монтаж'].map(name => ({
  category_id: 'c', item_type: 'work', work_item: { name }, quantity: 2, price: 100,
}));
assert.deepEqual(workRows.map(row => getBudgetNonCashMultiplier(row, true)), [1.2, 1.2, 1.25, 1.67]);
assert.deepEqual(workRows.map(row => getBudgetNonCashMultiplier(row, false)), [1.25, 1.67, 1.25, 1.67]);
assert.equal(getBudgetNonCashMultiplier({ item_type: 'work', name: 'Доставка технического персонала' }, true), 1.2);
assert.equal(getBudgetNonCashMultiplier({ item_type: 'equipment', name: 'Доставка персонала' }, true), 1.25);
for (const [paymentMode, usePersonnelDeliveryMarkup, prices] of [
  ['byn_noncash', true, [360, 360, 375, 501]],
  ['byn_noncash', false, [375, 501, 375, 501]],
  ['byn_cash', true, [300, 300, 300, 300]],
]) {
  await generateBudgetPDF({...data, budgetDays: 1, paymentMode, usePersonnelDeliveryMarkup, budgetItems: workRows});
  const table = html.match(/<table[^>]*>([\s\S]*?)<\/table>/)[1];
  const lines = [...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(match => values(match[1])).filter(row => row.length === 4);
  assert.deepEqual(lines.map(row => parseFloat(row[2])), prices);
  assert.deepEqual(lines.map(row => parseFloat(row[3].replace(/\s/g,''))), prices.map(price => price * 2));
}
for(const paymentMode of ['byn_cash','byn_noncash','usd'])for(const extra of [false,true]){
 await generateBudgetPDF({...data,paymentMode,budgetItems:rows(extra)});
 const table=html.match(/<table[^>]*>([\s\S]*?)<\/table>/)[1];
 const trs=[...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(match=>values(match[1])).filter(row=>row.length);
 const totals=trs.filter(row=>row[0].includes('ИТОГО ПО РАЗДЕЛУ'));
 assert.equal(totals[0].at(-1),totals[1].at(-1),`${paymentMode}, extra=${extra}: zero coefficient must keep 7-day total unchanged`);
 for(const row of trs.filter(row=>row.length===4)){
  const quantity=parseFloat(row[1]),price=parseFloat(row[2]),amount=parseFloat(row[3]);
  assert(Math.abs(amount-quantity*price)<0.011,`${row}: amount must equal displayed price times quantity`);
 }
}
const floatingRows=rows();floatingRows[1].price=1;
await generateBudgetPDF({...data,exchangeRate:3.0000000000000004,paymentMode:'byn_cash',budgetItems:floatingRows});
const floatingTotals=[...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(match=>values(match[1])).filter(row=>row[0]?.includes('ИТОГО ПО РАЗДЕЛУ'));
assert.equal(parseFloat(floatingTotals[0].at(-1)),294);assert.equal(parseFloat(floatingTotals[1].at(-1)),294,'Boundary rounding must not add 28 BYN at zero coefficient');
await generateBudgetPDF({...data,paymentMode:'byn_cash',budgetItems:rows(false,0.5)});let totals=[...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(match=>values(match[1])).filter(row=>row[0]?.includes('ИТОГО ПО РАЗДЕЛУ'));assert(parseFloat(totals[1].at(-1))>parseFloat(totals[0].at(-1)),'Nonzero coefficient still increases multi-day totals');
assert.equal(calcCombinedTotal({price:10,quantity:28,multi_day_rate_override:0},7),280);
// Hidden USD precision and fractional quantities must not leak into visible amounts.
for (const mode of ['usd','byn_cash','byn_noncash']) for (const extra of [false,true]) {
 const precise=[1.005,1.23456,0.2666663333333,2.675,3.335].map((price,index)=>({category_id:'c',equipment:{name:`Item ${index}`,category:'Расходные материалы'},quantity:[1,3,28,0.25,1.333][index],price,total:0,multi_day_rate_override:0.13,is_extra:extra}));
 await generateBudgetPDF({...data,paymentMode:mode,budgetItems:precise});
 const table=html.match(/<table[^>]*>([\s\S]*?)<\/table>/)[1];
 const entries=[...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(match=>values(match[1])).filter(row=>row.length);
 const lines=entries.filter(row=>row.length===4);
 for(const row of lines) assert(Math.abs(parseFloat(row[3])-parseFloat(row[2])*parseFloat(row[1]))<=0.00501,`Visible price × quantity mismatch: ${mode}: ${row}`);
 const sum=lines.reduce((sum,row)=>sum+Math.round(parseFloat(row[3])*100),0)/100;
 const total=parseFloat(entries.find(row=>row[0].includes('ИТОГО ПО РАЗДЕЛУ')).at(-1));assert.equal(total,sum,'Section total must add the rounded visible rows');
 if(!extra) {
  const footer=html.match(/<footer[^>]*>([\s\S]*?)<\/footer>/)[1];
  const amounts=[...footer.matchAll(/<span style="font-size: 30px[^>]*>([^<]*)<\/span>/g)].map(match=>parseFloat(match[1]));
  assert.equal(amounts[0],Math.floor(sum/5)*5,'Grand total is rounded down to a multiple of five, leaving line and section amounts exact');
 }
}
const locationItems=[
 {category_id:'c',location_id:'hall',equipment:{name:'A'},quantity:1,price:10},
 {category_id:'second',location_id:'hall',equipment:{name:'B'},quantity:1,price:10},
 {category_id:'c',location_id:'foyer',equipment:{name:'C'},quantity:1,price:10},
 {category_id:'c',location_id:'foyer',item_type:'work',work_item:{name:'Монтаж'},quantity:1,price:10},
 {category_id:'c',equipment:{name:'D'},quantity:1,price:10}
];
await generateBudgetPDF({...data,budgetItems:locationItems,categories:[{id:'c',name:'Категория A'},{id:'second',name:'Категория B'}],locations:[{id:'hall',name:'Зал'},{id:'foyer',name:'Фойе'}]});
for(const heading of ['1.1 Категория A','1.2 Категория B','2.1 Категория A','1. Категория A'])assert.ok(html.includes(heading),heading);
for (const period of ['за 1 день', 'за 7 дн.']) {
 assert.ok(html.includes(`Итого оборудование «Зал» ${period}:`));
 assert.ok(html.includes(`Итого «Фойе» ${period}:`));
}
assert.ok(!html.includes('Итого оборудование «Фойе»'));
assert.ok(pageLabels.length>0 && pageLabels.every(label=>label==='Страница 1'),'Each generated single-page estimate has its page number');
// Configured lifting construction names omit the duplicated catalog qualifier.
const liftingName = 'П-образная фермовая конструкция с системой подъема';
const liftingNotes = 'размером 5x5м, оснащенная системой подъёма на базе ручных талей и четырьмя упорами длиной 2.5м';
for (const extra of [false, true]) {
 await generateBudgetPDF({...data,budgetItems:[{category_id:'c',equipment:{name:liftingName},notes:liftingNotes + ', верхняя ферма K4-290',quantity:1,price:100,is_extra:extra}]});
 assert.ok(html.includes('П-образная фермовая конструкция ' + liftingNotes));
 assert.ok(!html.includes(liftingName));
 assert.ok(!html.includes('верхняя ферма'));
}
for (const budgetDays of [1, 3]) for (const extra of [false, true]) {
 await generateBudgetPDF({...data,budgetDays,budgetTotalsMode:'combined_only',paymentMode:'usd',budgetItems:[
  {category_id:'c',equipment:{name:'Dynamic'},quantity:2,price:100,multi_day_rate_override:0.8,dynamic_coefficient:1.25,is_extra:extra},
  {category_id:'c',equipment:{name:'Ungrouped'},quantity:2,price:100,multi_day_rate_override:0.8,dynamic_coefficient:1,is_extra:extra},
 ]});
 const table=html.match(/<table[^>]*>([\s\S]*?)<\/table>/)[1];
 const entries=[...table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map(match=>values(match[1]));
 const lineAmounts=entries.filter(row=>row.length===4 && /Dynamic|Ungrouped/.test(row[0])).map(row=>parseFloat(row[3].replace(/\s/g,'')));
 assert.deepEqual(lineAmounts,[250,200]);
}
// The final totals fit on A4, but the export container's padding does not.
contentBottom=1035;
pageLabels.length=0;
await generateBudgetPDF({...data,budgetItems:rows()});
assert.deepEqual(pageLabels,['Страница 1'],'Trailing padding must not emit a numbered blank page');
globalThis.setTimeout=nativeTimeout;
console.log('PASS: actual PDF HTML main/extra rows in USD/BYN cash/noncash; zero coefficient equals first day; displayed unit × quantity equals amount; floating point boundary and nonzero coefficient');
