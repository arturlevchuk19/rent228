import assert from 'node:assert/strict';
import { compatibleModules, recommend, screenSize } from '../src/lib/ledPlan.ts';
import { allocateScans, inventoryProgress } from '../src/lib/inventoryMath.ts';

const models = ['Модуль P3,91 0,5х0,5м','Модуль P3.91 0.5x1м','Модуль P2,6 0,5×0,5м','CASE Модуль P3,91 0,5x1м']
  .map((name,i)=>({id:String(i), name, sku:'',note:'',object_type:'physical'}));
const options = compatibleModules('Экран P3,91',models);
assert.deepEqual(options.map(row=>row.id),['1','0']);
const quantities = (text,n=1)=>recommend(options,screenSize(text),n).map(row=>row.quantity);
assert.deepEqual(quantities('12 м²'),[24,0]);
assert.deepEqual(quantities('11,25 м²'),[22,1]);
assert.deepEqual(quantities('(4x2,5м)',2),[32,16]);
assert.deepEqual(quantities('4 × 3 м'),[24,0]);
assert.deepEqual(quantities(''),[0,0]);
assert.equal(recommend(compatibleModules('P2.6',models),screenSize('11 м²'),1)[0].quantity,44);
const plan = [{equipmentId:'2',budgetItemId:'screen',name:'P2.6',quantity:44}];
const packed = Array.from({length:44},(_,i)=>({id:String(i),equipment_id:'2',source_case_id:'A',disposition:null}));
const first = packed.slice(0,8);
assert.equal(inventoryProgress(plan,first)[0].remaining,36);
assert.equal(allocateScans(plan,first).get('screen').packed,8);
assert.equal(allocateScans(plan,packed).get('screen').packed,44);
assert.equal(allocateScans(plan,first.map(r=>({...r,disposition:'cancelled'}))).size,0);
const split = allocateScans([{...plan[0],quantity:5},{...plan[0],budgetItemId:'second'}],first.map(r=>({...r,disposition:'returned'})));
assert.deepEqual(split.get('second'),{packed:3,returned:3});
console.log('PASS LED module selection, dimensions, quantities, partial packing, undo and shared models');
