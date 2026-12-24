import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Run the editor against deferred RPC responses without a browser or a live account.
const slots = [], pending = [], effects = [];
let cursor;
const hooks = {
  useRef(value) { return slots[cursor++] ??= { current: value }; },
  useState(initial) {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
  },
  useEffect(effect, deps) {
    const index = cursor++;
    if (slots[index] && deps.every((dep, i) => Object.is(dep, slots[index].deps[i]))) return;
    effects.push(() => {
      slots[index]?.cleanup?.();
      slots[index] = { deps, cleanup: effect() };
    });
  },
};
const supabase = {
  rpc(name) { return new Promise(resolve => pending.push({ name, resolve })); },
  from() { return { select() { return { order: async () => ({ data: [] }) }; } }; },
};
const compiled = ts.transpile(readFileSync('src/components/AccountingEventEditor.tsx', 'utf8'), {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
});
const api = {};
const element = (type, props) => ({ type, props });
const mocks = {
  accountingSummary: () => ({ staff: 0, transport: 0, expenses: 0 }),
  ...hooks, supabase, jsx: element, jsxs: element, normalizeProjectDetails: value => value,
  documentPeopleWorks: items => items, validateProjectDetails: () => null,
  buildPersonnelReport: () => ({ events: [{}] }), eventWorkTotals: () => ({}),
};
new Function('exports', 'require', 'window', compiled)(api, () => mocks, new EventTarget());
const editorUpdates = new EventTarget();
function render() {
  cursor = 0;
  const tree = api.AccountingEventEditor({ event: { id: 'a' }, editorUpdates, onProject() {}, claims: [], editable: false });
  effects.splice(0).forEach(effect => effect());
  const panel = tree.props.children?.find(child => child?.props?.children?.props?.works);
  return panel?.props.children.props;
}
async function respond(price, people) {
  assert.ok(pending.some(job => job.name === 'accounting_event_budget'));
  for (const { name, resolve } of pending.splice(0)) {
    resolve({ data: name === 'accounting_event_budget'
      ? { budgets: [{ id: 'b' }], items: [{ price }], assigned: [] }
      : { details: { people }, personnel: [], catalog: [] } });
  }
  await Promise.resolve();
}
render();
await respond(10, ['initial']);
const initial = render();
assert.equal(initial.loadingWorks, false);
for (const price of [10, 15]) {
  editorUpdates.dispatchEvent(new Event('refresh'));
  render();
  const waiting = render();
  assert.equal(waiting.loadingWorks, false);
  assert.equal(waiting.works[0].price, 10);
  await respond(price, ['initial']);
  const updated = render();
  assert.equal(updated.works[0].price, price);
  assert.equal(updated.people, initial.people);
}
editorUpdates.dispatchEvent(new Event('refresh'));
render().onChange(['local']);
await respond(20, ['remote']);
assert.deepEqual(render().people, ['local']);
console.log('PASS accounting background refresh preserves displayed totals and drafts');
