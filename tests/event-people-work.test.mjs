import fs from 'node:fs';import ts from 'typescript';import assert from 'node:assert/strict';
const load=path=>{const exports={};new Function('exports','require',ts.transpile(fs.readFileSync(path,'utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}))(exports,name=>name==='./eventPeople'?peopleAPI:name==='./eventProject'?load('src/lib/eventProject.ts'):name==='./personnelPaymentsReport'?load('src/lib/personnelPaymentsReport.ts'):name==='./personnel'?{isAssignablePersonnel:person=>person.show_in_budgets!==false}:name==='./employeeClaimMath'?load('src/lib/employeeClaimMath.ts'):name==='./installationWork'?load('src/lib/installationWork.ts'):name==='./budgetPricing'?load('src/lib/budgetPricing.ts'):name==='./calendar'?load('src/lib/calendar.ts'):({}));return exports;};
const peopleAPI=load('src/lib/eventPeople.ts');
const summaryAPI = load('src/lib/accountingSummary.ts');
const {orderedPeopleWorks,peopleWorkRate,addWorkPeople}=peopleAPI;
let works=[{id:'warehouse',name:'Работа на складе'},{id:'other',name:'Звукорежиссёр'},{id:'dem',name:'Демонтаж'},{id:'inst',name:'Монтаж'}];
assert.deepEqual(orderedPeopleWorks(works).slice(0,2).map(x=>x.name),['Монтаж','Демонтаж']);assert.deepEqual(orderedPeopleWorks([]).map(x=>x.name),['Монтаж','Демонтаж']);
const staff={id:'one',full_name:'Иван',installation_rate:15,warehouse_rate:10};const freelance={id:'two',full_name:'Пётр',employment_type:'freelance',installation_rate:20,warehouse_rate:12};
let id=0;const next=()=>String(++id);const rows=addWorkPeople([], [staff,freelance],{id:'inst',name:'Монтаж'},next);
assert.deepEqual(rows.map(row=>[row.group,row.rate,row.hours]),[['team','15',''],['freelance','20','']]);assert.equal(peopleWorkRate(staff,'Работа на складе'),'10');assert.equal(peopleWorkRate({...staff,warehouse_work_rate:17},'Работа на складе'),'17');assert.equal(peopleWorkRate({...staff,warehouse_work_rate:17},'Загрузка'),'10');assert.equal(peopleWorkRate({...staff,warehouse_work_rate:17},'Разгрузка'),'10');assert.equal(peopleWorkRate(staff,'Демонтаж'),'15');
assert.equal(peopleWorkRate({...staff, warehouse_work_rate:17}, '  Склад '), '10');
assert.equal(peopleWorkRate({...staff, warehouse_work_rate:17}, '  СБОРЫ '), '10');
assert.deepEqual(peopleAPI.personWorkPeriod({ hours: '7' }, '2026-11-22'), {
  starts_at: '2026-11-22T00:00', ends_at: '2026-11-22T07:00',
});
assert.deepEqual(peopleAPI.personWorkPeriod({ hours: '25,5' }, '2026-12-31'), {
  starts_at: '2026-12-31T00:00', ends_at: '2027-01-01T01:30',
});
assert.deepEqual(peopleAPI.personWorkPeriod({ hours: '7', starts_at: '2026-11-22T10:00', ends_at: '2026-11-22T17:00' }, '2026-11-22'), {
  starts_at: '2026-11-22T10:00', ends_at: '2026-11-22T17:00',
});
const roadWork = { id: 'road', name: 'Дорога' };
assert.equal(addWorkPeople([], [staff], roadWork, next)[0].rate, '');
const roadEntry = addWorkPeople([], [staff], roadWork, next, { days: '1.5', rate: '80' })[0];
assert.equal(peopleAPI.personWorkAmount(roadEntry), 120);
assert.equal(addWorkPeople(rows,[staff],{id:'inst',name:'Монтаж'},next).length,2,'Never duplicate the same person in one job');assert.equal(addWorkPeople(rows,[staff],{id:'dem',name:'Демонтаж'},next).length,3,'Same person may do multiple jobs');
const {normalizeProjectDetails,validateProjectDetails}=load('src/lib/eventProject.ts');const project=normalizeProjectDetails({people:rows.map(row=>({...row,hours:'3.5'}))});assert.deepEqual(project.people,rows.map(row=>({...row,hours:'3.5'})));assert.equal(validateProjectDetails(project,'',''),null);assert(validateProjectDetails({...project,people:[{...project.people[0],hours:'-1'}]},'',''));assert(validateProjectDetails({...project,people:[{...project.people[0],hours:'NaN'}]},'',''));
assert.deepEqual(normalizeProjectDetails({ people: [roadEntry] }).people, [roadEntry]);
assert.match(validateProjectDetails({ ...project, people: [{ ...roadEntry, days: '-1' }] }, '', ''), /дней/);
// Exercise the actual two-stage picker with React state and JSX rendered as plain records.
let states=[],index=0,currentRows=[],customWorks=[],savedOrder;const exports={};const jsx=(type,props)=>({type,props});
new Function('exports','require',ts.transpile(fs.readFileSync('src/components/EventPeoplePanel.tsx','utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}))(exports,name=>{
 if(name.endsWith('/accountingSummary'))return summaryAPI;
 if(name==='react')return {useCallback:callback=>callback,useState:value=>{const i=index++;if(!(i in states))states[i]=value;return [states[i],value=>states[i]=typeof value==='function'?value(states[i]):value];},useEffect:()=>{},useRef:value=>({current:value})};
 if(name.endsWith('/personnel'))return {isAssignablePersonnel:person=>person.show_in_budgets!==false};
 if(name.endsWith('/calendar'))return {dayNumber:value=>value==='2026-11-22'?1:null};
 if(name.endsWith('/useBudgetTouchDrag'))return {useBudgetTouchDrag() {}};
 if(name==='react/jsx-runtime')return {jsx,jsxs:jsx};if(name==='react-dom')return {createPortal:x=>x};
 if(name.endsWith('installationWork'))return load('src/lib/installationWork.ts');if(name.endsWith('eventPeople'))return peopleAPI;if(name.endsWith('eventProject'))return {newProjectId:next};return {};
});
const render=(showPrices=true,editable=true,claims=[])=>{index=0;return exports.EventPeoplePanel({claims,people:currentRows,eventDate:'2026-11-22',personnel:[staff,freelance,{...staff,id:'office',full_name:'Бухгалтер',show_in_budgets:false}],assigned:[],works,catalogWorks:[{id:'catalog-new',name:'Новая работа'}],editable,showPrices,error:'',onChange:rows=>currentRows=rows,customWorks,onCustomWorksChange:rows=>customWorks=rows,workOrder:savedOrder,onWorkOrderChange:order=>savedOrder=order});};
const nodes=n=>Array.isArray(n)?n.flatMap(nodes):n&&typeof n==='object'?[n,...nodes(n.props?.children),...nodes(n.props?.titleActions)]:[];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):typeof n==='string'?n:'';
const commonStart = '2026-11-22T22:30';
const commonEnd = '2026-11-23T01:15';
const confirmPeriod = (showPrices = true) => {
 let stage = nodes(render(showPrices));
 stage.find(n=>n.type==='button'&&text(n).startsWith('Далее')).props.onClick();
 stage = nodes(render(showPrices));
 assert.equal(stage.find(n=>n.props?.type==='submit').props.disabled,true);
 stage.find(n=>n.props?.['aria-label']==='С — общее начало работы').props.onFocus();
 stage = nodes(render(showPrices));
 assert.equal(stage.find(n=>n.props?.['aria-label']==='С — общее начало работы').props.value,'2026-11-22T00:00');
 assert.equal(stage.find(n=>n.props?.type==='submit').props.disabled,true);
 stage.find(n=>n.props?.['aria-label']==='С — общее начало работы').props.onChange({target:{value:commonStart}});
 stage = nodes(render(showPrices));
 stage.find(n=>n.props?.['aria-label']==='По — общее окончание работы').props.onChange({target:{value:commonEnd}});
 stage = nodes(render(showPrices));
 assert.equal(stage.find(n=>n.props?.type==='submit').props.disabled,false);
 stage.find(n=>n.type==='form').props.onSubmit({preventDefault(){},stopPropagation(){}});
};
let tree=nodes(render());tree.find(n=>n.type==='button'&&text(n).includes('Добавить')).props.onClick();tree=nodes(render());tree.find(n=>n.type==='button'&&text(n).startsWith('Монтаж')&&n.props['aria-expanded']===undefined).props.onClick();tree=nodes(render());tree.find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});tree=nodes(render());tree.find(n=>n.props?.role==='tab'&&text(n)==='Фриланс').props.onClick();tree=nodes(render());tree.find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});tree=nodes(render());confirmPeriod();assert.equal(currentRows.length,2);assert(currentRows.every(row=>row.starts_at===commonStart&&row.ends_at===commonEnd));assert.deepEqual(currentRows.map(x=>x.work_name),['Монтаж','Монтаж']);assert(currentRows.some(x=>x.group==='freelance'));assert(!nodes(render()).some(node=>node.props?.title==='Время работы'));
console.log('PASS: job ordering, staff/freelance defaults, warehouse/install rates, deduplication, separate jobs, hours persistence/validation and two-step multi-tab checkbox picker');

// New work creation is part of the event, not an unrelated catalogue entry.
tree=nodes(render());tree.find(n=>n.type==='button'&&text(n)==='Добавить').props.onClick();tree=nodes(render());tree.find(n=>n.props?.['aria-label']==='Работа из справочника').props.onChange({target:{value:'catalog-new'}});tree=nodes(render());tree.find(n=>n.type==='button'&&text(n)==='Добавить работу').props.onClick();assert.equal(customWorks[0].name,'Новая работа');nodes(render()).find(node=>node.props?.title==='Новая работа').props.onClose();
console.log('PASS: custom work is saved to event and opens employee selection');

assert.equal(customWorks[0].id,'catalog-new','Added work must keep the directory ID');
// Editing a total adjusts the hourly rate rather than changing the hours.

currentRows=currentRows.map((row,index)=>index===0?{...row,hours:'3',starts_at:undefined,ends_at:undefined,rate:'10'}:row);
tree=nodes(render());const amountInput=tree.find(n=>n.type==='input'&&n.props['aria-label']==='Сумма: Иван');assert(amountInput);assert.equal(amountInput.props.disabled,false);assert.equal(amountInput.props.step,'1');amountInput.props.onChange({target:{value:'99.6'}});assert.equal(currentRows[0].hours,'3');assert.equal(peopleAPI.personWorkAmount(currentRows[0]),100);assert(Math.abs(Number(currentRows[0].rate)-100/3)<1e-10);
currentRows=currentRows.map((row,index)=>index===0?{...row,hours:'0'}:row);tree=nodes(render());assert.equal(tree.find(n=>n.type==='input'&&n.props['aria-label']==='Сумма: Иван').props.disabled,true);
console.log('PASS: directory selection, manual total updates hourly rate with division precision and zero-hour protection');

// Copy employees through the actual per-work button and target dialog.
currentRows=currentRows.map((row,index)=>index===0?{...row,hours:'3',starts_at:undefined,ends_at:undefined,rate:'10'}:row);
tree=nodes(render());tree.find(n=>n.type==='button'&&n.props['aria-label']==='Скопировать людей из работы Монтаж').props.onClick();tree=nodes(render());tree.find(n=>n.type==='button'&&text(n)==='Демонтаж'&&n.props['aria-expanded']===undefined).props.onClick();assert.equal(currentRows.filter(row=>row.work_name==='Демонтаж').length,2);assert(currentRows.find(row=>row.work_name==='Демонтаж'&&row.name==='Иван').hours==='3');
console.log('PASS: per-work copy button opens target selection and copies employees');

// Hidden office personnel do not appear in new event assignments.
tree=nodes(render());tree.find(n=>n.type==='button'&&text(n)==='Добавить').props.onClick();tree=nodes(render());tree.find(n=>n.type==='button'&&text(n).startsWith('Монтаж')&&n.props['aria-expanded']===undefined).props.onClick();tree=nodes(render());assert(!tree.some(n=>n.type==='label'&&text(n).includes('Бухгалтер')));
assert.equal(addWorkPeople([], [{...staff,id:'office',show_in_budgets:false}], {id:'inst',name:'Монтаж'}, next).length,0,'Hidden employees cannot be added even from a stale selection');
console.log('PASS: hidden office personnel excluded from picker and new assignments');

// The assigned lead uses the same picker and can edit work periods without seeing prices.
states=[];currentRows=[];
tree=nodes(render(false));
assert(!tree.some(node=>text(node).includes('BYN')));
tree.find(node=>node.type==='button'&&text(node)==='Добавить').props.onClick();
tree=nodes(render(false));
assert(!tree.some(node=>text(node).includes('BYN')));
tree.find(node=>node.type==='button'&&text(node)==='Монтаж'&&node.props['aria-expanded']===undefined).props.onClick();
tree=nodes(render(false));
assert(!tree.some(node=>text(node).includes('BYN')));
tree.find(node=>node.type==='input'&&node.props.type==='checkbox').props.onChange({target:{checked:true}});
tree=nodes(render(false));
confirmPeriod(false);
tree=nodes(render(false));
assert.equal(currentRows[0].name,'Иван');
assert(!tree.some(node=>text(node).includes('BYN')));
const startInput=tree.find(node=>node.props?.['aria-label']==='С — начало работы');
assert.equal(startInput.props.disabled,false);
startInput.props.onChange({target:{value:'2026-11-22T22:30'}});
tree=nodes(render(false));
tree.find(node=>node.props?.['aria-label']==='По — окончание работы').props.onChange({target:{value:'2026-11-23T01:15'}});
assert.equal(peopleAPI.personWorkHours(currentRows[0]),2.75);
assert.equal(peopleAPI.personWorkAmount(currentRows[0]),41.25);
console.log('PASS: assigned lead can add personnel and edit hours without visible rates or totals');

// A lead with read-only event access can still see work groups before anyone is assigned.
states=[];currentRows=[];
tree=nodes(render(false,false));
assert(tree.some(node=>node.type==='button'&&node.props['aria-expanded']===false&&text(node).startsWith('Монтаж')));
assert(tree.some(node=>node.type==='button'&&node.props['aria-expanded']===false&&text(node).startsWith('Звукорежиссёр')));
assert(!tree.some(node=>text(node).includes('BYN')));
console.log('PASS: unassigned estimate jobs stay visible for a read-only lead without prices');

states = [];
currentRows = [];
works = [{ id: 'combined', name: 'Монтаж/демонтаж', budgetAmount: 300 }];
const loading = 'Склад/Загрузка(монтаж)';
for (const [name, end] of [['Загрузка (монтаж)', '2026-11-22T02:30'], ['Монтаж', '2026-11-22T03:00']]) {
  nodes(render()).find(node => node.type === 'button' && text(node) === 'Добавить').props.onClick();
  nodes(render()).find(node => node.type === 'button' && text(node) === name).props.onClick();
  nodes(render()).find(node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } });
  nodes(render()).find(node => node.type === 'button' && text(node).startsWith('Далее')).props.onClick();
  tree = nodes(render());
  assert.equal(tree.find(node => node.props?.type === 'submit').props.disabled, true);
  tree.find(node => node.props?.['aria-label'] === 'С — общее начало работы').props.onChange({ target: { value: '2026-11-22T00:00' } });
  nodes(render()).find(node => node.props?.['aria-label'] === 'По — общее окончание работы').props.onChange({ target: { value: end } });
  nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {}, stopPropagation() {} });
}
assert.deepEqual(currentRows.map(row => [row.work_name, peopleAPI.personWorkHours(row), row.rate]), [[loading, 2.5, '10'], ['Монтаж', 3, '15']]);
assert.deepEqual(nodes(render()).filter(node => node.type === 'dd').map(node => text(node).replace(/\s/g, '')),
  ['300,00BYN', '70,00BYN', '230,00BYN']);

works = [...works, { id: 'sound', name: 'Звукорежиссёр', budgetAmount: 50 }];
const handle = name => nodes(render()).find(node => node.props?.['aria-label'] === `Переместить ${name}`);
const orderOf = (type, editable = true) => nodes(render(true, editable))
  .filter(node => node.props?.['data-accounting-order-type'] === type)
  .map(node => node.props['data-accounting-order-id']);
const before = orderOf('item');
assert(before.includes(handle('Сборы').props['data-budget-drag-id']));
assert(before.includes(handle('Дорога').props['data-budget-drag-id']));
const montage = before.indexOf(handle('Монтаж').props['data-budget-drag-id']);
const reordered = [...before];
[reordered[montage - 1], reordered[montage]] = [reordered[montage], reordered[montage - 1]];
handle('Монтаж/демонтаж').props.onKeyDown({ key: 'ArrowDown', preventDefault() {} });
assert.deepEqual(savedOrder.categories, ['sound', 'installation-work-category', 'catalog-new']);
handle('Монтаж').props.onKeyDown({ key: 'ArrowUp', preventDefault() {} });
assert.deepEqual(savedOrder.installation, reordered);
assert.deepEqual(orderOf('item', false), savedOrder.installation);
assert.deepEqual(orderOf('category', false), savedOrder.categories);
assert(!nodes(render(true, false)).some(node => node.props?.draggable));
assert.deepEqual(currentRows.map(row => [row.work_name, peopleAPI.personWorkHours(row), row.rate]), [[loading, 2.5, '10'], ['Монтаж', 3, '15']]);

// Editing either date of a legacy duration keeps the displayed other endpoint.
currentRows = currentRows.map(row => row.work_name === 'Монтаж'
  ? { ...row, starts_at: undefined, ends_at: undefined, hours: '7' } : row);
const rowsBefore = currentRows;
const legacyFields = nodes(render()).filter(node => node.props?.['aria-label'] === 'По — окончание работы');
const legacyEnd = legacyFields.find(node => node.props.value === '2026-11-22T07:00');
assert(legacyEnd);
assert.equal(currentRows, rowsBefore, 'Rendering does not backfill saved hours');
legacyEnd.props.onChange({ target: { value: '2026-11-22T08:30' } });
const updated = currentRows.find(row => row.work_name === 'Монтаж');
assert.equal(updated.starts_at, '2026-11-22T00:00');
assert.equal(updated.ends_at, '2026-11-22T08:30');
assert.equal(updated.hours, undefined);
assert.equal(peopleAPI.personWorkHours(updated), 8.5);

const compareAccruals = peopleAPI.accrualWorkComparator({
  budgetWorks: [{ id: 'group', name: 'Монтаж/демонтаж' }, { id: 'sound', name: 'Звук' }],
  customWorks: [{ id: 'support', name: 'Сопровождение' }],
  references: [{ work_id: 'uncatalogued', work_name: 'Подготовка' }],
  order: {
    categories: ['support', 'installation-work-category', 'uncatalogued', 'sound'],
    installation: ['default-work-1', 'installation-road', 'default-work-0'],
  },
});
const accrued = [
  { work_name: 'Звук' },
  { work_name: 'Дорога' },
  { work_id: 'uncatalogued', work_name: 'Подготовка' },
  { work_name: 'Монтаж' },
  { work_name: 'Сопровождение' },
  { work_name: 'Демонтаж' },
];
assert.deepEqual(accrued.sort(compareAccruals).map(row => row.work_name),
  ['Сопровождение', 'Демонтаж', 'Дорога', 'Монтаж', 'Подготовка', 'Звук']);


states = [];
currentRows = [];
const claims = [
  { id: 'approved', state: 'approved', employee_name: 'Исполнитель', lines: [{ kind: 'time', work_name: 'Звукорежиссёр', amount: 75, minutes: 180 }] },
  { id: 'submitted', state: 'submitted', employee_name: 'Ожидает проверки', lines: [{ kind: 'time', work_name: 'Звукорежиссёр', amount: 100 }] },
];
let claimTree = nodes(render(true, true, claims));
const soundGroup = claimTree.find(node => node.type === 'button' && node.props['aria-expanded'] === false && text(node).includes('Звукорежиссёр'));
assert.ok(soundGroup);
assert.match(text(soundGroup), /75,00/);
soundGroup.props.onClick();
claimTree = nodes(render(true, true, claims));
assert.ok(claimTree.some(node => node.type === 'button' && text(node).includes('Исполнитель')));
assert.ok(!claimTree.some(node => text(node).includes('Ожидает проверки')));
console.log('PASS: approved claim work is included in its event group and pending work is excluded');

const worker = { ...rows[0], hours: '3', starts_at: '', ends_at: '', rate: '25', work_name: 'Монтаж', personnel_id: 'p' };
const approved = { state: 'approved', personnel_id: 'p', lines: [
  { kind: 'time', work_name: 'Монтаж', minutes: 180, amount: 75 },
  { kind: 'expense', amount: '10.45' }, { kind: 'allowance', amount: '2.10' },
] };
const summary = summaryAPI.accountingSummary([worker], [{ id: 'car', trip_price: 50 }], [approved, claims[1]]);
assert.deepEqual(summary, { staff: 75, transport: 30, expenses: 12.55, total: 117.55, peopleCount: 1, vehicleCount: 1 });
assert.equal(summaryAPI.accountingSummary([worker], [], [approved, approved]).staff, 150);
assert.equal(normalizeProjectDetails({people:[{...worker, comment:'Монтаж сцены'}]}).people[0].comment, 'Монтаж сцены');
states = [];
const installation = { id: 'inst', name: 'Монтаж' };
currentRows = addWorkPeople([], [staff], installation, next, { starts_at: commonStart, ends_at: commonEnd });
const findNode = predicate => nodes(render()).find(predicate);
findNode(n => n.type === 'button' && text(n) === 'Добавить').props.onClick();
findNode(n => n.type === 'button' && text(n).startsWith('Монтаж') && n.props['aria-expanded'] === undefined).props.onClick();
const repeatChoice = findNode(n => n.props?.type === 'checkbox');
assert.equal(repeatChoice.props.disabled, false);
repeatChoice.props.onChange({ target: { checked: true } });
findNode(n => n.type === 'button' && text(n).startsWith('Далее')).props.onClick();
const changeTime = (label, value) => findNode(n => n.props?.['aria-label'] === label).props.onChange({ target: { value } });
changeTime('С — общее начало работы', '2026-11-22T09:00');
changeTime('По — общее окончание работы', '2026-11-23T17:00');
assert.equal(findNode(n => n.props?.type === 'submit').props.disabled, true);
assert.match(text(findNode(n => n.props?.role === 'alert')), /Иван/);
changeTime('С — общее начало работы', '2026-11-23T09:00');
assert.equal(findNode(n => n.props?.type === 'submit').props.disabled, false);
findNode(n => n.type === 'form').props.onSubmit({ preventDefault() {}, stopPropagation() {} });
assert.deepEqual(currentRows.map(row => row.starts_at), [commonStart, '2026-11-23T09:00']);
assert.notEqual(currentRows[0].id, currentRows[1].id);
assert.equal(addWorkPeople(currentRows, [staff], installation, next, currentRows[1]).length, 2);
assert.equal(peopleAPI.copyPeopleToWork([], currentRows, { id: 'dem', name: 'Демонтаж' }, next).length, 2);
console.log('PASS: separate installation dates, same-day conflict and multi-day copy');
