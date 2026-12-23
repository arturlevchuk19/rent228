import fs from 'node:fs';import ts from 'typescript';import assert from 'node:assert/strict';
const load = (name, dependencies = {}) => {
 const exports = {};
 const source = fs.readFileSync(`src/lib/${name}.ts`, 'utf8');
 new Function('exports', 'require', ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS}}).outputText)(exports, dependency => dependencies[dependency]);
 return exports;
};
const out = load('employeeClaimMath', {'./installationWork': load('installationWork')});
const {tripRate,lineEstimate,minskToday,minskInput,minskInstant,claimLineError}=out;
const rates={driver_rate:.25,car_rate:.25,fuel_rate:.30},person={installation_rate:15,warehouse_rate:10};
assert.equal(tripRate(rates),.25);assert.equal(tripRate(rates,true),.50);assert.equal(tripRate(rates,false,true),.55);assert.equal(tripRate(rates,true,true),.80);
assert.equal(lineEstimate({kind:'trip',kilometers:100,own_car:true,own_fuel:true},person,rates).amount,80);
const night={kind:'time',work_name:'Монтаж',starts_at:'2026-11-02T18:30',ends_at:'2026-11-03T01:00',break_minutes:0};
assert.deepEqual(lineEstimate(night,person,rates),{rate:15,minutes:390,amount:97.5});
assert.deepEqual(lineEstimate({...night,break_minutes:30},person,rates),{rate:15,minutes:390,amount:97.5});
for(const work_name of ['Сборы', 'Склад', 'Загрузка', 'Разгрузка', 'Склад/Загрузка(монтаж)', 'Разгрузка(монтаж)', 'Загрузка(демонтаж)', 'Разгрузка/склад(демонтаж)']){
 assert.deepEqual(lineEstimate({...night,work_name},{...person,warehouse_work_rate:17},rates,false,{[work_name]:100}),{amount:65,minutes:390,rate:10});
 assert.equal(lineEstimate({...night,work_name,ends_at:'2026-11-02T19:30'},person,rates).amount,10);
}
assert.deepEqual(lineEstimate({...night,work_name:'Светорежиссёр'},person,rates,false,{'Светорежиссёр':100}),{amount:100,minutes:390,rate:15.38});
assert.equal(lineEstimate({...night,work_name:'Работа на складе',ends_at:'2026-11-02T20:30'}, {...person,warehouse_work_rate:17},rates).amount,34);
assert.equal(lineEstimate({...night,work_name:'Работа на складе',ends_at:'2026-11-02T20:30'},person,rates).amount,20);
assert.equal(lineEstimate({...night,work_name:'Светорежиссёр',ends_at:'2026-11-02T19:30'},person,rates,false,{'Светорежиссёр':100}).amount,100);
assert.equal(lineEstimate({...night,calculation:'fixed',amount:200,rate:999},person,rates,true).amount,200);
assert.equal(lineEstimate({kind:'trip',kilometers:100,rate:.8,own_car:true,own_fuel:true},person,{...rates,driver_rate:.35},true).amount,80);
assert.equal(minskToday(new Date('2026-11-09T20:59:59Z')),'2026-11-09');
assert.equal(minskToday(new Date('2026-11-09T21:00:00Z')),'2026-11-10');
assert.equal(minskInstant('2026-11-09T23:59'),'2026-11-09T20:59:00.000Z');
assert.equal(minskInput('2026-11-09T21:00:00Z'),'2026-11-10T00:00');
assert.equal(claimLineError({...night,break_minutes:390}),null);assert(claimLineError({...night,ends_at:'2026-11-02T01:00'}));assert(claimLineError({...night,ends_at:'2028-01-01T00:00'},new Date('2026-11-09')));
assert(claimLineError({kind:'expense',description:'Инструмент',amount:20}));assert.equal(claimLineError({kind:'expense',description:'Инструмент',amount:20,receipt_path:'owner/check.jpg'}),null);
const warehouse={kind:'warehouse',description:'Проверка кабелей',starts_at:'2026-11-02T08:00',ends_at:'2026-11-02T10:30'};
assert.deepEqual(lineEstimate(warehouse,{...person,warehouse_work_rate:17},rates),{rate:17,minutes:150,amount:42.5});
assert.equal(claimLineError(warehouse),null);assert(claimLineError({...warehouse,description:' '}));assert(claimLineError({...warehouse,ends_at:'2026-11-02T07:30'}));
assert.equal(out.sumClaimAmounts([.1,.2]),.3);
console.log('PASS: all four mileage tariffs, overnight work, ignored legacy breaks, fixed work amounts, rate snapshots, Minsk midnight and receipt/time validation');
