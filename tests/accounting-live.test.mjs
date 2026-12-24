import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const listeners = new Map();
const timers = new Set();
const page = {
  hidden: false,
  addEventListener(name, fn) { listeners.set(name, fn); },
  removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
};
let change, status, interval, removed;
const channel = {
  on(kind, filter, fn) {
    assert.equal(kind, 'broadcast');
    assert.equal(filter.event, 'changed');
    change = fn;
    return this;
  },
  subscribe(fn) { status = fn; },
};
const supabase = {
  channel(name, options) {
    assert.equal(name, 'accounting:report');
    assert.equal(options.config.private, true);
    return channel;
  },
  removeChannel(value) { removed = value; },
};
const api = {};
const compiled = ts.transpile(readFileSync('src/lib/accountingLive.ts', 'utf8'), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
new Function('exports','require','window','document','navigator','setInterval','clearInterval','setTimeout','clearTimeout',compiled)(
  api, () => ({ supabase }), page, page, { onLine: true },
  fn => interval = fn, () => interval = null, fn => { timers.add(fn); return fn; }, fn => timers.delete(fn)
);
const flush = () => {
  const jobs = [...timers];
  timers.clear();
  return Promise.all(jobs.map(fn => fn()));
};
let reads = 0, release;
const stop = api.watchAccountingChanges(async () => {
  reads++;
  if (reads === 2) await new Promise(resolve => { release = resolve; });
});
status('SUBSCRIBED');
await flush();
assert.equal(reads, 1);
change(); change(); change();
assert.equal(timers.size, 1);
const pending = flush();
change(); change();
await flush();
assert.equal(reads, 2);
release();
await pending;
await flush();
assert.equal(reads, 3);
page.hidden = true;
change(); await flush();
assert.equal(reads, 3);
page.hidden = false;
listeners.get('visibilitychange')(); await flush();
assert.equal(reads, 4);
status('CHANNEL_ERROR'); interval(); await flush();
assert.equal(reads, 5);
change(); stop(); change(); await flush();
assert.equal(reads, 5);
assert.equal(removed, channel);
assert.equal(listeners.size, 0);
assert.equal(interval, null);
console.log('PASS accounting notifications, coalescing, in-flight updates, visibility, disconnect and cleanup');
