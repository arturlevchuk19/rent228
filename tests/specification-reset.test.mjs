import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const api = {};
new Function('exports', ts.transpile(readFileSync('src/lib/specificationReset.ts', 'utf8'),
  { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }))(api);
const warn = api.specificationResetWarning;
const source = { item_type: 'equipment', source_budget_item_id: 'original', is_extra: true };
const extra = { item_type: 'equipment', is_extra: true };
assert.deepEqual(warn([source], [{ picked: false }]), []);
assert.equal(warn([{ ...source, picked: true }]).length, 1);
assert.equal(warn([], [], [], [], [{ return_picked: true }]).length, 1);
assert.equal(warn([extra]).length, 1);
const both = warn([source, extra, { item_type: 'equipment' }], [{ picked: true }]);
assert.equal(both.length, 2);
assert.match(both[0], /2/);
assert.match(both[1], /отметки/);
