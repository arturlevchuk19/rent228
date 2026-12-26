import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const api = {};
new Function('exports', ts.transpile(readFileSync('src/lib/specificationDestinations.ts', 'utf8'),
  { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }))(api);
const options = api.specificationDestinations([
  { id: 'a', name: 'Звук' }, { id: 'b', name: 'Свет' },
  { id: 'c', name: 'Служебное', description: '__extra_service__' },
  { id: 'd', is_template: true },
], [{ id: '1', name: 'Зал' }, { id: '2', name: 'Сцена' }],
['1', '1', '2'].map(location_id => ({ location_id, category_id: 'a' })));
assert.deepEqual(options.filter(o => o.categoryId === 'a'), [
  { categoryId: 'a', locationId: '1', label: 'Зал · Звук' },
  { categoryId: 'a', locationId: '2', label: 'Сцена · Звук' },
]);
assert.deepEqual(options.filter(o => o.categoryId && o.categoryId !== 'a').map(o => o.label), ['Свет']);
assert.deepEqual(options[0], { categoryId: null, locationId: null, label: 'Без категории' });
