import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const api = {};
new Function('exports', ts.transpile(readFileSync('src/lib/specificationTree.ts', 'utf8'),
  { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }))(api);
const row = (id, parent, picked = false, returned = false) => ({
  budgetItemId: id, name: id, parentBudgetItemId: parent, picked, return_picked: returned,
});
const parts = [
  row('snare', 'drums', true, true), row('case', 'drums', true),
  row('di1', 'case', true, true), row('di2', 'case', false, true), row('stand'),
];
const tree = () => api.specificationTree(parts, id => row(id));
const { ordered, leaves } = tree();
assert.equal(ordered[0].header, true);
assert.equal(ordered[0].total, 3);
assert.equal(ordered[0].picked, 2);
assert.equal(ordered[0].returned, 3);
assert.equal(ordered[2].picked, 1);
assert.deepEqual(leaves.map(item => item.name), ['snare', 'di1', 'di2', 'stand']);
const visible = id => ordered.filter(r => !r.ancestors.includes(id)).map(r => r.item.name);
assert.deepEqual(visible('drums'), ['drums', 'stand']);
assert.deepEqual(visible('case'), ['drums', 'snare', 'case', 'stand']);
parts[3].picked = true;
parts[1].picked = false;
assert.equal(tree().ordered[0].picked, 3);
parts[2].return_picked = false;
assert.equal(tree().ordered[0].returned, 2);
assert.equal(tree().ordered[2].returned, 1);

const server = { ...row('server'), physicalWithContents: true };
const monitor = row('monitor', 'server', true, true);
const kit = () => api.specificationTree([server, monitor], () => undefined);
assert.deepEqual(kit().leaves, [server, monitor]);
assert.equal(kit().ordered[0].total, 2);
assert.equal(kit().ordered[0].picked, 1);
server.picked = true;
assert.equal(kit().ordered[0].picked, 2);
assert.equal(kit().ordered[0].returned, 1);
server.return_picked = true;
assert.equal(kit().ordered[0].returned, 2);
assert.deepEqual(api.specificationTree([server], () => undefined).leaves, [server]);
