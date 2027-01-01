import * as fflate from 'fflate';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';

const modules = new Map();
function load(path) {
  if (modules.has(path)) return modules.get(path);
  const module = {};
  modules.set(path, module);
  const source = readFileSync(path, 'utf8');
  const compiled = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 });
  new Function('exports', 'require', compiled)(module, name => {
    if (name === 'fflate') return fflate;
    if (['./personnel', './supabase'].includes(name)) return {};
    return load(resolve(dirname(path), name + '.ts'));
  });
  return module;
}

const { eventWorkTotals, buildPersonnelReport, rateForReportAmount, reportWeeks } = load(resolve('src/lib/personnelPaymentsReport.ts'));
assert.equal(reportWeeks('2026-02').at(-1).end, 28);
assert.equal(reportWeeks('2028-02').at(-1).end, 29);
assert.deepEqual(reportWeeks('2026-11'), [
  { start: 1, end: 8 }, { start: 9, end: 15 }, { start: 16, end: 22 }, { start: 23, end: 29 }, { start: 30, end: 30 },
]);

const person = {
  id: 'assigned', name: 'Техник', personnel_id: 'tech', group: 'team', work_name: 'Монтаж',
  starts_at: '2026-11-29T10:00', ends_at: '2026-11-29T15:00', rate: '30',
};
const event = {
  id: 'event', name: 'Мероприятие', event_date: '2026-11-29', settings: {},
  budgets: [{ id: 'main', is_primary: true, settings: { budget_payment_mode: 'byn_noncash', budget_exchange_rate: 3 } }],
  items: [{ id: 'work', budget_id: 'main', item_type: 'work', work_item: { name: 'Монтаж' }, price: 100, quantity: 1 }],
  details: { people: [person, { ...person, id: 'second-assignment' }], transport: [] },
};
const claims = [
  { id: 'paid', personnel_id: 'tech', employee_name: 'Техник', event_id: 'event', state: 'paid', lines: [
    { kind: 'time', work_name: 'Монтаж', amount: 150, starts_at: '2026-11-29T07:00:00Z', ends_at: '2026-11-29T12:00:00Z' },
  ] },
  { id: 'expense', revision: 4, personnel_id: 'tech', employee_name: 'Техник', event_id: 'event', state: 'approved', lines: [
    { kind: 'allowance', amount: 25, description: 'Возмещение' }, { kind: 'expense', amount: 10, description: 'Крепёж' },
  ] },
];
const report = buildPersonnelReport({ events: [event], claims }, { start: 29, end: 30 });
assert.equal(report.rows.filter(row => row.assignment).length, 1, 'one paid claim offsets one assignment');
assert.equal(report.rows.filter(row => row.expense).length, 1);
assert.deepEqual(report.rows.find(row => row.expense).expenseClaim, { id: 'expense', index: 0, revision: 4, description: 'Возмещение' });
assert.equal(report.events[0].cost, 325);
assert.equal(report.events[0].revenue, 300);
assert.equal(report.events[0].balance, -25);
assert.equal(rateForReportAmount(person, 100), '20');
assert.equal(rateForReportAmount(person, 0), '0');
assert.equal(rateForReportAmount({ ...person, ends_at: person.starts_at }, 100), null);
assert.equal(buildPersonnelReport({ events: [event], claims }, { start: 1, end: 7 }).rows.length, 0);

const roadPay = { ...person, id: 'road-daily', work_name: 'Дорога', days: '1.5', rate: '80', starts_at: undefined, ends_at: undefined };
const roadHourly = { ...roadPay, id: 'road-hourly', days: undefined, hours: '2.5', rate: '12.5' };
const roadReport = buildPersonnelReport({ events: [{ ...event, details: { people: [roadPay, roadHourly] } }], claims: [] });
assert.deepEqual(roadReport.rows.map(row => [row.hours, row.days, row.amount]), [[undefined, 1.5, 120], [2.5, undefined, 31.25]]);
assert.equal(roadReport.events[0].cost, 151.25);
assert.equal(rateForReportAmount(roadPay, 90), '60');

const installationEvent = {
  ...event, budgets: [{ ...event.budgets[0], settings: { budget_payment_mode: 'usd', budget_exchange_rate: 3 } }],
  items: [{ ...event.items[0], work_item: { name: 'Монтаж и демонтаж' } }],
  details: { people: [
    { ...person, id: 'loading', work_name: 'Склад/Загрузка(монтаж)', hours: '1.5', starts_at: undefined, ends_at: undefined, rate: '10' },
    { ...person, id: 'unloading', work_name: 'Разгрузка / склад (демонтаж)', hours: '2', starts_at: undefined, ends_at: undefined, rate: '10' },
    { ...person, id: 'legacy', work_name: 'Загрузка', hours: '1', starts_at: undefined, ends_at: undefined, rate: '10' },
    person,
  ] },
};
const installationReport = buildPersonnelReport({ events: [installationEvent], claims: [claims[0]] });
assert.deepEqual(installationReport.events[0].metrics, [{ name: 'Монтаж/демонтаж', budget: 300, cost: 195 }]);
assert.equal(installationReport.rows.length, 4, 'Retain the detailed payout lines and count the paid installation just once');
const separateInstallation = { ...installationEvent, items: [
  { ...event.items[0], price: 60 },
  { ...event.items[0], id: 'dismantle', work_item: { name: 'Демонтаж' }, price: 40 },
] };
assert.deepEqual(buildPersonnelReport({ events: [separateInstallation], claims: [claims[0]] }).events[0].metrics,
  [{ name: 'Монтаж/демонтаж', budget: 300, cost: 195 }]);

const deliveryEvent = {
  ...event, details: { people: [], transport: [] },
  items: [{ ...event.items[0], work_item: { name: 'Доставка тех. персонала' } }],
};
assert.equal(buildPersonnelReport({ events: [deliveryEvent], claims: [] }).events[0].revenue, 300);
for (const mode of ['byn_noncash', 'byn_cash', 'usd']) {
  const budget = {
    ...deliveryEvent.budgets[0], budget_personnel_delivery_markup: true,
    settings: { ...deliveryEvent.budgets[0].settings, budget_payment_mode: mode },
  };
  assert.equal(buildPersonnelReport({ events: [{ ...deliveryEvent, budgets: [budget] }], claims: [] }).events[0].revenue, 300);
}

const driving = { ...person, id: 'driver', work_name: 'Доставка тех. персонала', rate: '0.65',
  trip: { kilometers: '10', own_car: true, own_fuel: true } };
const transportEvent = { ...deliveryEvent, details: {
  people: [driving],
  transport: [{ id: 'van', vehicle: 'Микроавтобус', category: 'passenger', journey: {
    work_name: 'Доставка тех. персонала', kilometers: 20,
    owner: { id: 'owner', name: 'Владелец' },
    drivers: [{ id: 'tech', name: 'Техник', kilometers: 12 }],
  } }],
} };
const paidTrip = { ...claims[0], lines: [{ kind: 'trip', work_name: driving.work_name,
  kilometers: 10, own_car: true, own_fuel: true, amount: 7 }] };
const transportReport = buildPersonnelReport({ events: [transportEvent], claims: [paidTrip, claims[1]], driver_rate: 0.30 });
assert.deepEqual(transportReport.rows.filter(row => row.paid).map(row => [row.driver ?? false, row.expense, row.amount]), [
  [true, false, 3], [false, true, 4],
], 'Use the paid trip snapshot once and preserve its total');
assert.equal(transportReport.rows.find(row => row.id === 'transport:van:owner').expense, true);
assert.equal(transportReport.rows.find(row => row.id === 'transport:van:0').expense, false);
assert.deepEqual(transportReport.events[0].metrics.map(metric => metric.cost), [6], 'Work totals contain the wheel payments only');
assert.equal(transportReport.events[0].cost, 40, 'Report costs include reimbursements and exclude direct expenses');
const unpaidReport = buildPersonnelReport({ events: [transportEvent], claims: [], driver_rate: 0.30 });
assert.deepEqual(unpaidReport.rows.filter(row => row.id.startsWith('person:driver')).map(row => [row.expense, row.amount]), [
  [false, 3], [true, 3.5],
]);

const paymentModes = ['byn_cash', 'usd', 'byn_noncash'];
const payoutEvents = paymentModes.map((mode, index) => ({
  ...event, id: `payment-${index}`, budgets: [{ ...event.budgets[0], settings: { ...event.budgets[0].settings, budget_payment_mode: mode } }],
  details: { people: [person], transport: [] },
}));
const payoutReport = buildPersonnelReport({ events: payoutEvents, claims: [
  { ...claims[1], event_id: payoutEvents[2].id },
  { ...claims[1], id: 'standalone', event_id: null },
] });
assert.equal(payoutReport.rows.filter(row => !row.eventId && row.expense).length, 1);
assert.deepEqual(payoutReport.events.map(result => result.revenue), [300, 300, 300]);
const { reportPaymentTotals } = load(resolve('src/lib/personnelPaymentsReport.ts'));
assert.deepEqual(reportPaymentTotals(payoutReport.rows.filter(row => !row.paid)),
  { cash: 350, card: 150, total: 500 });

const nonCashTransport = buildPersonnelReport({
  events: [{ ...payoutEvents[2], details: transportEvent.details }], claims: [],
});
assert.ok(nonCashTransport.rows.some(row => row.expense && row.amount > 0));
assert.ok(nonCashTransport.rows.some(row => row.driver && row.amount > 0));
assert.ok(nonCashTransport.rows.every(row => row.payment === 'cash'));

const supportWorks = [
  { ...person, id: 'preparation', work_name: 'Сборы', hours: '2', starts_at: undefined, ends_at: undefined, rate: '15' },
  { ...roadPay, id: 'travel', days: '1', rate: '80' },
];
const supportEvent = { ...installationEvent, details: { people: supportWorks } };
const supportReport = buildPersonnelReport({ events: [supportEvent], claims: [] });
assert.deepEqual(supportReport.events[0].metrics, [{ name: 'Монтаж/демонтаж', budget: 300, cost: 30 }]);
assert.deepEqual(supportReport.rows.map(row => [row.work, row.amount]), [['Сборы', 30], ['Дорога', 80]]);

const recordedVehicleEvent = { ...transportEvent, details: {
  ...transportEvent.details, people: [],
  transport: transportEvent.details.transport.map(row => ({ ...row, vehicle_id: 'cargo-vehicle' })),
} };
const vehicleClaim = { ...paidTrip, lines: [{ kind: 'trip', work_name: driving.work_name,
  kilometers: 12, vehicle_id: 'cargo-vehicle', vehicle_name: 'Микроавтобус', amount: 4 }] };
const approvedVehicle = buildPersonnelReport({ events: [recordedVehicleEvent], claims: [{ ...vehicleClaim, state: 'approved' }] });
assert.deepEqual(approvedVehicle.rows.map(row => [row.work, row.amount]), [
  ['Машина', 5], ['Доставка тех. персонала', 3],
], 'An approved claim for an existing vehicle trip does not duplicate the driver payment');
const paidVehicle = buildPersonnelReport({ events: [recordedVehicleEvent], claims: [vehicleClaim] });
assert.deepEqual(paidVehicle.rows.map(row => [row.work, row.amount, row.paid, row.vehicle]), [
  ['Машина', 5, false, 'Микроавтобус'], ['Доставка тех. персонала', 4, true, 'Микроавтобус'],
], 'A paid claim replaces the driver assignment and keeps its saved amount and vehicle');

const { reportPaymentBalance } = load(resolve('src/lib/personnelPaymentsReport.ts'));
const balances = reportPaymentBalance([
  { payment: 'cash', amount: 150, paid: false },
  { payment: 'card', amount: 100, paid: false },
  { payment: 'card', amount: 20, paid: true },
], [
  { channel: 'cash', amount: 50, paid_at: '2026-12-14' },
  { channel: 'card', amount: 40, paid_at: null },
]);
assert.deepEqual(balances, {
  accrued: { cash: 150, card: 120, total: 270 },
  paid: { cash: 50, card: 20, total: 70 },
  due: { cash: 100, card: 100, total: 200 },
});

{
  const { buildPaymentReportParagraphs, buildPaymentReportDocx } = load(resolve('src/lib/personnelPaymentsExport.ts'));
  const entry = (work, hours, amount, extra = {}) => ({
    name: 'Левчук Артур', personKey: 'a', eventId: 'one', payment: 'cash', work, hours, amount, ...extra,
  });
  const first = [
    entry('Сборы', 1, 25), entry('Склад/Загрузка(монтаж)', 1, 25), entry('Монтаж', 2, 50),
    entry('Разгрузка(монтаж)', 0.5, 12.5), entry('Демонтаж', 1, 25),
    entry('Загрузка(демонтаж)', 1, 25), entry('Разгрузка/склад(демонтаж)', 0.5, 12.5),
    entry('Сопровождение', 4, 300),
    entry('Доставка', 0, 15, { id: 'claim:t:1', driver: true, kilometers: 50 }),
    entry('Машина', 0, 35, { id: 'claim:t:1:vehicle', expense: true, kilometers: 50 }),
    entry('Расходы', 0, 30, { expense: true, expenseClaim: { description: 'еда' } }),
  ];
  const second = [entry('Монтаж', 1, 25, { eventId: 'two' }),
    entry('Такси', 0, 10, { eventId: 'two', expense: true })];
  const events = [first, second].map((rows, i) => ({ rows, event: { event_date: '2026-03-01', venue: 'Зал ' + i } }));
  const separate = [
    entry('Склад', 4, 40, { eventId: null, warehouse: true, date: '2026-03-02' }),
    entry('Техник', 2, 60, { eventId: null }),
    entry('Еда', 0, 15, { eventId: null, expense: true }),
  ];
  const rows = [...first, ...second, ...separate];
  const noEvents = buildPaymentReportParagraphs({ rows: separate, events: [] }, 'Март', 'a');
  assert.equal(noEvents.at(-2).text, 'Итого за период');
  assert.equal(noEvents.at(-1).text, 'Левчук Артур: сопр (6ч) 100р, ИТОГО РАБОТЫ 100р, Расходы: 15р');
  const paragraphs = buildPaymentReportParagraphs({ rows, events }, 'Март', '');
  const lines = paragraphs.map(p => p.text);
  assert.equal(lines[3], 'Левчук Артур: м (2ч) 50р, д (1ч) 25р, Загр/Разгр (4ч) 100р, сопр (4ч) 300р, водитель (50км) 50р, Расходы: еда 30р');
  assert.equal(lines[lines.indexOf('02.03.2026 Склад') + 1], 'Левчук Артур (4ч) 40р');
  assert.equal(lines.at(-1), 'Левчук Артур: м (3ч) 75р, д (1ч) 25р, Загр/Разгр (4ч) 100р, сопр (10ч) 400р, водитель (50км) 50р, ИТОГО РАБОТЫ 600р, ИТОГО ДОСТАВКА 50р, Расходы: 55р');
  const summaryXml = fflate.strFromU8(fflate.unzipSync(buildPaymentReportDocx(paragraphs, [
    { id: 'a', name: 'А & Б', due: { cash: -10, card: 20.25, total: 10.25 } },
    { id: 'zero', name: 'Без остатка', due: { cash: 0, card: 0, total: 0 } },
    { id: 'b', name: 'В', due: { cash: 0, card: 5, total: 5 } },
  ]))['word/document.xml']);
  assert.ok(summaryXml.indexOf('Итоговая сводка') > summaryXml.indexOf('Итого за период'));
  assert.doesNotMatch(summaryXml, /<w:tbl>/);
  assert.match(summaryXml, /В — на карту 5,00, всего 5,00/);
  assert.doesNotMatch(summaryXml, /Без остатка|наличными 0,00/);
  assert.match(summaryXml, /А &amp; Б.*-10,00.*Итого.*-10,00.*25,25.*15,25/s);
  const xml = fflate.strFromU8(fflate.unzipSync(buildPaymentReportDocx(paragraphs))['word/document.xml']);
  assert.ok(xml.includes(lines.at(-1)));

  const tasks = [
    entry('Монтаж', 2, 50), entry('Загрузка', 1, 25), entry('Разбор на складе', 1, 20),
    entry('Разгрузка/склад(демонтаж)', 0.5, 10),
  ];
  const summary = buildPaymentReportParagraphs({
    events: [{ event: events[0].event, rows: tasks }], rows: tasks,
  }, 'Март', '');
  const expected = 'Левчук Артур: м (2ч) 50р, Загр/Разгр (2ч 30мин) 55р';
  assert.equal(summary[3].text, expected);
  assert.equal(summary.at(-1).text, expected + ', ИТОГО РАБОТЫ 105р');
}

{
  const { buildPaymentReportParagraphs } = load(resolve('src/lib/personnelPaymentsExport.ts'));
  const roles = ['Оператор экрана', 'Техник', 'Светорежиссёр'];
  const estimate = ['Монтаж', 'Демонтаж', ...roles, 'Доставка оборудования', 'Доставка тех. персонала'];
  const withEstimate = {
    ...deliveryEvent,
    items: estimate.map((name, i) => ({ ...event.items[0], id: String(i), work_item: { name } })),
  };
  const crew = { ...claims[0], lines: roles.map(work_name => ({ kind: 'time', work_name, amount: 40 })) };
  const trip = { ...paidTrip, personnel_id: 'driver', employee_name: 'Водитель' };
  const result = buildPersonnelReport({ events: [withEstimate], claims: [crew, trip, claims[1]] });
  const lines = buildPaymentReportParagraphs(result, 'Ноябрь', '').map(p => p.text);
  assert.deepEqual(eventWorkTotals(result.events[0]), { actual: 120, budget: 1500 });
  assert.deepEqual(eventWorkTotals({ ...result.events[0], revenue: null }), { actual: 120, budget: null });
  assert.ok(lines.includes('Итого работы: 120р   Итого расходы: 25р'));
  assert.ok(lines.includes('Итого доставка: 7р'));
  assert.ok(lines.includes('Итого работы: 120р / 1 500р   Итого доставка: 7р   Итого расходы: 25р'));
  assert.equal(lines.filter(line => line.startsWith('Итого работы')).length, 2);
}

{
  const { buildPaymentReportParagraphs } = load(resolve('src/lib/personnelPaymentsExport.ts'));
  const entry = (work, amount, hours, extra = {}) => ({
    id: work, eventId: 'site', personKey: 'a', name: 'Левчук Артур', payment: 'cash', work, amount, hours, ...extra,
  });
  const rows = [
    entry('Монтаж', 2068.33, 87), entry('Демонтаж', 757.5, 34.5),
    entry('Водитель', 275, 0, { driver: true, kilometers: 950 }),
    entry('Дорога', 59.5, 0.5, { days: 4 }), entry('Старший', 525, 30),
    entry('Светорежиссёр', 160, 1), entry('Техник', 210, 5.5),
    entry('Еда', 593.13, 0, { expense: true }), entry('Помощник', 0, 3),
    entry('Коррекция', 10, 0), entry('Коррекция', -10, 0),
  ];
  const events = [{ event: { event_date: '2026-12-01' }, rows, metrics: [], revenue: 0 }];
  const lines = buildPaymentReportParagraphs({ rows, events }, 'Декабрь', '');
  assert.equal(lines.at(-1).text.replaceAll('\u00a0', ' '),
    'Левчук Артур: м (87ч) 2 068,33р, д (34ч 30мин) 757,5р, сопр (36ч 30мин) 895р, водитель (950км) 275р, ИТОГО РАБОТЫ 3 720,83р, ИТОГО ДОСТАВКА 275р, Расходы: 652,63р');
  assert.ok(lines.every(line => !/Помощник|Коррекция|\/ 0р/.test(line.text)));
  const driving = rows.filter(row => row.driver);
  const driverOnly = buildPaymentReportParagraphs({
    rows: driving, events: [{ ...events[0], rows: driving }],
  }, 'Декабрь', '');
  assert.equal(driverOnly.at(-1).text, 'Левчук Артур: водитель (950км) 275р, ИТОГО ДОСТАВКА 275р');
}
const { balances: ledgerBalances, ledgerLines, suggestedShift, totalDue } = load(resolve('src/lib/personnelLedger.ts'));
const emptyReport = { events: [], claims: [] };
const ledger = {
  personnel: [{ id: 'a', name: 'Иван' }], reports: {},
  moves: [
    { kind: 'adjust', personnel_id: 'a', period_date: '2024-12-25', cash: 300, card: 10 },
    { kind: 'opening', personnel_id: 'a', period_date: '2025-01-01', cash: 500, card: 1000 },
    { kind: 'opening', personnel_id: 'b', period_date: '2025-01-01', cash: -200, card: 0 },
  ],
  payouts: [{ personnel_id: 'a', date: '2025-01-02', channel: 'card', amount: 1500, paid_at: null }],
};
const accountsFor = (start, end) => ledgerBalances(ledgerLines(ledger, emptyReport, '2026-02'),start,end,ledger.personnel);
const employee = (start, end) => accountsFor(start,end).find(b => b.id === 'a');
const jan = employee('2025-01-01','2025-01-31');
assert.deepEqual(jan.initial,{cash:500,card:1000,total:1500});
assert.equal(jan.due.total,1500);
assert.equal(jan.planned,1500);
assert.equal(suggestedShift(jan,'card',1500),500);
Object.assign(ledger.payouts[0], { paid_at:'2025-02-02', shifted:500 });
assert.deepEqual(employee('2025-01-01','2025-01-31').due,{cash:0,card:0,total:0});
assert.equal(totalDue(accountsFor('2025-01-01','2025-01-31')).total,-200);
ledger.payouts[0].void_at = '2025-02-03';
ledger.moves.push({ kind:'transfer',personnel_id:'a',period_date:'2025-12-31',cash:-500,card:500 });
ledger.payouts.push({ personnel_id:'a',date:'2025-12-31',channel:'card',paid_at:'2025-12-31',amount:1800.01 });
assert.deepEqual(employee('2026-01-01','2026-01-31').initial,{cash:0,card:-300.01,total:-300.01});
ledger.moves.push({ kind:'refund',personnel_id:'a',period_date:'2026-01-02',cash:0,card:300.01 });
assert.equal(employee('2026-01-09','2026-01-16').initial.total,0);
ledger.moves.at(-1).void_at = '2026-01-03';
assert.equal(employee('2026-02-01','2026-02-28').initial.total,-300.01);

{
  const otherBudget = { ...event.budgets[0], id: 'other', is_primary: false };
  const mixed = {
    ...transportEvent, budgets: [...event.budgets, otherBudget],
    items: [...event.items, { ...deliveryEvent.items[0], id: 'passengers', budget_id: 'other' }],
  };
  for (const [budgetId, channel] of [['main', 'cash'], ['other', 'card']]) {
    const selected = { ...mixed, details: { ...mixed.details, people_budget_id: budgetId } };
    for (const claimList of [[], [paidTrip]]) {
      const { rows } = buildPersonnelReport({ events: [selected], claims: claimList });
      assert.ok(rows.some(row => row.driver));
      assert.ok(rows.some(row => row.work === 'Машина'));
      assert.ok(rows.every(row => row.payment === channel), budgetId);
    }
  }
  const cashEvent = { ...transportEvent, budgets: payoutEvents[0].budgets };
  assert.ok(buildPersonnelReport({ events: [cashEvent], claims: [] }).rows.every(row => row.payment === 'cash'));
  const cargo = { ...event, details: { people: [], transport: [{
    id: 'truck', vehicle: 'Грузовик', category: 'cargo',
    journey: { work_name: 'Доставка оборудования', drivers: [{ id: 'driver', name: 'Водитель', kilometers: 100 }] },
  }] } };
  const extra = { ...claims[1], lines: [
    { kind: 'warehouse', work_name: 'Склад', amount: 40 },
    { kind: 'time', work_name: 'Дорога', amount: 60 },
    { kind: 'allowance', work_name: 'Еда', amount: 25 },
  ] };
  const { rows } = buildPersonnelReport({ events: [cargo], claims: [extra] });
  assert.equal(rows.find(row => row.driver).payment, 'card');
  assert.deepEqual(reportPaymentTotals(rows), { card: 85, cash: 65, total: 150 });
  assert.ok(rows.find(row => row.work === 'Дорога').expense);
  assert.ok(roadReport.rows.every(row => row.expense && row.payment === 'card'));
}
const decemberData = {
  events: payoutEvents.map((entry, i) => ({ ...entry, event_date: ['2026-12-01', '2026-12-15', '2026-12-31'][i] })),
  claims: [{ ...claims[1], event_id: payoutEvents[2].id }],
};
const december = buildPersonnelReport(decemberData, undefined, '2026-12');
const weeklyRows = reportWeeks('2026-12').flatMap(range => buildPersonnelReport(decemberData, range, '2026-12').rows);
assert.deepEqual(weeklyRows, december.rows);
assert.deepEqual(december.events.map(entry => entry.cost), [150, 150, 175]);
assert.deepEqual(reportPaymentBalance(december.rows, [{ channel: 'card', amount: 75, paid_at: '2026-12-31' }]), {
  accrued: { cash: 325, card: 150, total: 475 },
  paid: { cash: 0, card: 75, total: 75 },
  due: { cash: 325, card: 75, total: 400 },
});

{
  const { personalVenueReport } = load(resolve('src/lib/personalAccruals.ts'));
  const { employeeSummaryParts } = load(resolve('src/lib/personnelPaymentsExport.ts'));
  const personal = personalVenueReport([
    { id: event.id, name: 'Зал', eventDate: event.event_date,
      works: [{ kind: 'person', item: person }], confirmed: claims },
    { id: 'stage', name: 'Сцена', eventDate: event.event_date, confirmed: [],
      works: [{ kind: 'person', item: { ...person, work_name: 'Демонтаж' } },
        { kind: 'driver', target_id: 'van', item: { vehicle: 'Микроавтобус' },
          part: { id: 'tech', name: 'Техник', kilometers: 12 } }] },
  ]);
  assert.deepEqual(personal.events.map(entry => entry.cost), [175, 153]);
  assert.deepEqual(employeeSummaryParts(personal.rows, 'period'), [
    'м 150р', 'д (5ч) 150р', 'водитель (12км) 3р',
    'ИТОГО РАБОТЫ 300р', 'ИТОГО ДОСТАВКА 3р', 'Расходы: 25р',
  ]);
}

{
  const { personalVenueReport } = load(resolve('src/lib/personalAccruals.ts'));
  const { employeeSummaryParts } = load(resolve('src/lib/personnelPaymentsExport.ts'));
  const outside = { ...claims[1], id: 'outside', event_id: null, approved_at: '2026-10-31T22:00:00Z' };
  const report = personalVenueReport([
    { id: 'event', name: 'Зал', eventDate: '2026-11-02', works: [], confirmed: [claims[1]] },
  ], undefined, [outside, { ...outside, state: 'submitted' }, { ...outside, approved_at: '2026-12-01T10:00:00Z' }], '2026-11');
  assert.equal(report.events[0].cost, 25);
  assert.deepEqual(employeeSummaryParts(report.rows, 'period'), ['Расходы: 50р']);
  assert.equal(personalVenueReport([], undefined, [outside], '2026-11').rows[0].amount, 25);
}

{
  const { buildPaymentReportParagraphs } = load(resolve('src/lib/personnelPaymentsExport.ts'));
  const task = (work, day, hours) => ({
    eventId: 'site', personKey: 'a', name: 'Левчук Артур', payment: 'cash',
    date: '2026-07-20', workDate: `2026-07-${day}`, work, hours, amount: hours * 10,
  });
  const rows = [
    task('Монтаж', 20, 2), task('Монтаж', 19, 4), task('Монтаж', 19, 2),
    task('Демонтаж', 21, 1), task('Демонтаж', 22, 3),
    task('Загрузка(монтаж)', 19, 1), task('Сборы', 19, 1), task('Разгрузка(монтаж)', 20, 1),
    task('Техник', 19, 1), task('Техник', 20, 1),
  ];
  const render = items => buildPaymentReportParagraphs({
    rows: items, events: [{ rows: items, event: { event_date: '2026-07-20' } }],
  }, 'Июль', '').map(p => p.text);
  const lines = render(rows);
  assert.equal(lines[3], 'Левчук Артур: м 19.07 (6ч) 60р, м 20.07 (2ч) 20р, д 21.07 (1ч) 10р, д 22.07 (3ч) 30р, Загр/Разгр 19.07 (2ч) 20р, Загр/Разгр 20.07 (1ч) 10р, Техник (2ч) 20р');
  const singleDay = render(rows.map(row => ({ ...row, workDate: row.date })));
  assert.deepEqual(lines.slice(4), singleDay.slice(4));
  assert.equal(lines.at(-1), 'Левчук Артур: м (8ч) 80р, д (4ч) 40р, Загр/Разгр (3ч) 30р, сопр (2ч) 20р, ИТОГО РАБОТЫ 170р');
}

{
  const { changeEntry } = load(resolve('src/lib/reportEntries.ts'));
  const recalc = edit => buildPersonnelReport({ events: [{...transportEvent, details: edit.p_events[0].details}], claims: [] }).rows;
  const driver = unpaidReport.rows.find(r => r.id === 'transport:van:0');
  const owner = unpaidReport.rows.find(r => r.id === 'transport:van:owner');
  const price = changeEntry([transportEvent], driver, driver.eventId, 17.35, '', false);
  assert.equal(recalc(price).find(r => r.id === driver.id).amount, 17.35);
  assert.equal(recalc(price).find(r => r.id === owner.id).amount, owner.amount);
  assert.equal(transportEvent.details.transport[0].journey.drivers[0].payout, undefined);
  const vehicle = changeEntry([transportEvent], owner, owner.eventId, 45, '', false);
  assert.equal(recalc(vehicle).find(r => r.id === owner.id).amount, 45);
  for (const [remove, keep] of [[owner, driver], [driver, owner]]) {
    const next = recalc(changeEntry([transportEvent], remove, remove.eventId, 0, '', true));
    assert(!next.some(r => r.id === remove.id));
    assert.equal(next.find(r => r.id === keep.id).amount, keep.amount);
  }
  const trip = unpaidReport.rows.find(r => r.assignment?.trip);
  const split = recalc(changeEntry([transportEvent], trip, trip.eventId, 23.45, '', false));
  assert.equal(split.filter(r => r.assignment?.trip).reduce((sum,r) => sum+r.amount,0), 23.45);
  const related = {...claims[0], state:'approved', revision:3};
  const source = {...event, details:{people:[person]}};
  const target = {...event, id:'other', details:{}};
  const [linked] = buildPersonnelReport({events:[source], claims:[related]}).rows;
  const transfer = changeEntry([source,target], linked, target.id, 100, '', false);
  assert.equal(transfer.p_claim.id, related.id);
  assert.equal(transfer.p_claim.revision,3);
  assert.equal(transfer.p_events[0].details.people.length,0);
  assert.equal(transfer.p_events[1].details.people[0].rate,'20');
  assert.equal(source.details.people[0].rate,'30');
  assert.throws(() => changeEntry([source], {...linked,paid:true},source.id,0,'',true));
}

{
  const { changeEntry, checkClaimOverlap } = load(resolve('src/lib/reportEntries.ts'));
  const source = {...event, details:{people:[person]}};
  const [work] = buildPersonnelReport({events:[source], claims:[]}).rows;
  const employee = { id:'new', full_name:'Другой сотрудник', employment_type:'freelance' };
  const moved = changeEntry([source],work,event.id,120,'',false,{employee, work:{id:'prep',name:'Сборы'}});
  const result = moved.p_events[0].details.people[0];
  assert.equal(result.personnel_id,employee.id);
  assert.equal(result.work_name,'Сборы');
  assert.equal(result.rate,'24');
  assert.throws(() => checkClaimOverlap(claims, event.id, person), /уже есть/);
  assert.doesNotThrow(() => checkClaimOverlap(claims, 'other', person));
  assert.throws(() => changeEntry([source],{...work,claimSource:{id:'linked'}},event.id,120,'',false,{employee}));
}

const referenceRows = buildPersonnelReport({ events: [], claims: [{
  id: 'ref', personnel_id: 'p', employee_name: 'Тест', event_id: null, state: 'approved', date: '2026-11-05',
  lines: [{ kind: 'warehouse', minutes: 510, amount: 0, warehouse_reference_amount: 85 }],
}] }).rows;
assert.equal(referenceRows[0].warehouseReference, 85);
assert.equal(referenceRows[0].amount, 0);
assert.equal(referenceRows[0].hours, 8.5);

const { paymentName, eventColumns } = load(resolve('src/lib/paymentGrid.ts'));
assert.equal(paymentName('Иванов Иван Иванович'), 'Иван Иванов');
assert.equal(paymentName('Техник'), 'Техник');
assert.deepEqual(eventColumns([]), []);
assert.deepEqual(eventColumns([{ expense: true, work: 'Такси', amount: 10 }]).map(c => c.kind), ['expenses']);
const gridRows = ['Монтаж', 'Монтаж', 'Демонтаж', 'Сборы', 'Загрузка', 'Разгрузка', 'Свет', 'Звук'].map((work, i) =>
  ({ work, amount: i + 1, workDate: '2026-12-0' + (i + 1) }));
const gridColumns = eventColumns(gridRows);
assert.deepEqual(gridColumns.filter(c => c.name === 'Монтаж').map(c => c.rows), [gridRows.slice(0, 2)]);
for (const work of ['Загрузка (монтаж)', 'Разгрузка (монтаж)']) {
  const rows = [{ work, amount: 15 }, { work, amount: 30, workDate: '2026-12-06' }];
  assert.deepEqual(eventColumns(rows).filter(c => c.kind === 'work').map(c => c.rows), [rows]);
}
assert.deepEqual(gridColumns.find(c => c.name === 'Сопровождение').rows.map(r => r.work), ['Свет', 'Звук']);
assert.equal(gridColumns.filter(c => c.kind === 'work').length, 6);
assert.equal(gridColumns.filter(c => c.kind === 'work').flatMap(c => c.rows).reduce((sum,r) => sum + r.amount, 0), 36);
assert.deepEqual(gridColumns.find(c => c.kind === 'works').rows, gridRows);

{
  const { gridDescription } = load(resolve('src/lib/paymentGrid.ts'));
  const trips = [
    { work: 'Доставка персонала', amount: 10, vehicle: 'Ford Transit', workDate: '2026-12-01' },
    { work: 'Доставка тех. персонала', amount: 20, workDate: '2026-12-02' },
    { work: 'Доставка', amount: 5, vehicle: 'Бус' },
    { work: 'Доставка оборудования', amount: 30, vehicle: 'MAN' },
    { work: 'Доставка тех персонала', amount: 15 },
    { work: 'Рейс', driver: true, amount: 25, vehicle: 'VW' },
  ];
  const cols = eventColumns([...trips, { work: 'Свет', amount: 40 }]);
  const delivery = cols.filter(c => c.name === 'Доставка');
  assert.equal(delivery.length, 1);
  assert.deepEqual(delivery[0].rows, trips);
  assert.deepEqual(trips.map(row => gridDescription(delivery[0], row)), ['Водитель · Ford Transit', 'Водитель', 'Водитель · Бус', 'Водитель · MAN', 'Водитель', 'Водитель · VW']);
  assert.equal(cols.find(c => c.name === 'Сопровождение').rows.length, 1);
}

{
  const { personalAccrualTotals } = load(resolve('src/lib/personalAccruals.ts'));
  const rows = [
    ['Сборы+загрузка', 9], ['Разгрузка+дорога', 5], ['Сборы+загрузка+ дорога+ разгрузка 18.11', 60],
    ['Монтаж 18.11', 93.75], ['Монтаж 19.11', 137.5], ['Сборы+загрузка', 22.5],
    ['Сопровождение', 150], ['Старший', 500], ['Загрузка+разгрузка', 22.5],
    ['Загрузка+разгрузка', 24.9], ['Сопровождение', 155],
  ].map(([work, amount]) => ({ work, amount }));
  assert.deepEqual(personalAccrualTotals(rows).map(g => g.amount), [375.15, 805, 0, 0]);
  const extra = ['Демонтаж 21.11', 'Погрузка', 'Техник', 'Оператор', 'Светорежиссёр', 'Доставка персонала']
    .map(work => ({ work, amount: 10 }));
  assert.deepEqual(personalAccrualTotals([...extra, { work: 'Такси', expense: true, amount: 15 }])
    .map(g => g.amount), [20, 30, 10, 15]);
}

{
  const { gridDescription, deliveryPayment, otherExpense, workPayment } = load(resolve('src/lib/paymentGrid.ts'));
  const driver = { work: 'Доставка', driver: true, vehicle: 'Passat B6', amount: 25, payment: 'card' };
  const car = { work: 'Машина', vehicle: 'Passat B6', expense: true, amount: 45, payment: 'cash' };
  const rows = [driver, car, { work: 'Монтаж', amount: 100, payment: 'card' },
    { work: 'Такси', expense: true, amount: 12, payment: 'cash' }];
  const columns = eventColumns(rows);
  const trips = columns.find(c => c.name === 'Доставка');
  assert.deepEqual(trips.rows.map(row => gridDescription(trips, row)), ['Водитель · Passat B6', 'Машина · Passat B6']);
  const totals = columns.filter(c => c.name.startsWith('Итого'));
  assert.deepEqual(totals.map(c => c.rows), [rows.filter(otherExpense), rows.filter(deliveryPayment), rows.filter(workPayment)]);
  assert.deepEqual(totals.map(c => c.rows.reduce((sum, r) => sum + r.amount, 0)), [12, 70, 100]);
  assert.deepEqual(reportPaymentBalance(totals.flatMap(c => c.rows), []).accrued, { cash: 57, card: 125, total: 182 });
}

{
  const dj = { ...event.items[0], id: 'line', work_item_id: 'dj', work_item: { name: 'Диджей', is_subcontract: true } };
  const djPerson = { ...person, id: 'dj-person', work_id: 'dj', work_name: 'Диджей' };
  const run = (people, extraClaims = []) => buildPersonnelReport({
    events: [{ ...event, items: [event.items[0], dj], details: { people } }], claims: extraClaims,
  }).events[0];
  const contractor = { ...djPerson, contract_amount: '125,50' };
  const excluded = run([person, contractor]);
  const included = run([person, djPerson]);
  assert.equal(excluded.revenue, included.revenue);
  assert.deepEqual(eventWorkTotals(excluded), { actual: 150, budget: 300 });
  assert.deepEqual(eventWorkTotals(included), { actual: 300, budget: 600 });
  // Even a cached legacy catalog flag must not hide unassigned work or a regular claim.
  assert.deepEqual(eventWorkTotals(run([person])), { actual: 150, budget: 600 });
  const regular = run([], [{ ...claims[0], state: 'approved', lines: [{ kind: 'time', work_name: 'Диджей', amount: 80 }] }]);
  assert.deepEqual(eventWorkTotals(regular), { actual: 80, budget: 600 });
  assert.deepEqual(excluded.rows.map(row => row.work), ['Монтаж']);
  const mixed = run([contractor, { ...djPerson, id: 'staff', personnel_id: 'other' }], [
    { ...claims[0], id: 'dj-claim', state: 'approved', lines: [{ kind: 'time', work_name: ' диджей ', amount: 40 }] },
  ]);
  assert.deepEqual(mixed.rows.map(row => row.personKey), ['other']);
  assert.deepEqual(run([{ ...person, contract_amount: '45' }], claims).rows.map(row => row.amount), [25]);
  const { normalizeProjectDetails, validContractAmount, validateProjectDetails } = load(resolve('src/lib/eventProject.ts'));
  const { personWorkAmount, peopleWorkBalance } = load(resolve('src/lib/eventPeople.ts'));
  const [saved] = normalizeProjectDetails({ people: [contractor] }).people;
  assert.equal(personWorkAmount(saved), 125.5);
  assert.equal(peopleWorkBalance([saved], 300).amount, 125.5);
  const noTime = normalizeProjectDetails({ people: [{ ...contractor, starts_at: undefined, ends_at: undefined, rate: '' }] });
  assert.equal(validateProjectDetails(noTime, event.event_date, ''), null);
  assert.equal(personWorkAmount(noTime.people[0]), 125.5);
  assert.equal(validContractAmount('125,50'), true);
  assert.equal(validContractAmount('-2'), false);
  assert.equal(validContractAmount(''), false);
}

{
  const { gridColumnTitle } = load(resolve('src/lib/paymentGrid.ts'));
  const crew = ['a', 'b', 'c', 'a'].map(personKey => ({ personKey, work: 'Монтаж', amount: 10 }));
  const drivers = ['a', 'b'].map(personKey => ({ personKey, work: 'Доставка', driver: true, amount: 10 }));
  const car = { work: 'Машина', vehicle: 'Passat B6', expense: true, amount: 20 };
  const titles = eventColumns([...crew, ...drivers, { ...car, personKey: 'a' }, { ...car, name: car.vehicle }]).map(gridColumnTitle);
  assert.ok(titles.includes('Монтаж (3)'));
  assert.ok(titles.includes('Доставка (2)'));
  assert.ok(titles.includes('Итого работы'));
  assert.equal(gridColumnTitle(eventColumns(crew.slice(0, 1))[0]), 'Монтаж (1)');
}

{
  const { reportColumns } = load(resolve('src/lib/paymentGrid.ts'));
  const source = [{ work: 'Монтаж', amount: 125 }, { work: 'Такси', expense: true, amount: 15 }];
  assert.deepEqual(reportColumns(source, false), eventColumns(source));
  const compact = reportColumns(source, true);
  assert.equal(compact.length, 1);
  assert.equal(compact[0].rows.reduce((n, r) => n + r.amount, 0), 140);
  assert.deepEqual(reportColumns([], true), []);
}

{
  const { deliveryDescription, reportVehicleName } = load(resolve('src/lib/paymentGrid.ts'));
  const vehicle = 'Volkswagen Passat B6 · 1234 AB-7';
  assert.equal(deliveryDescription({ vehicle, driver: true }), 'Водитель · Volkswagen Passat B6');
  assert.equal(deliveryDescription({ vehicle, expense: true }), 'Машина · Volkswagen Passat B6');
  assert.equal(reportVehicleName('Ford Transit 350'), 'Ford Transit 350');
  assert.equal(reportVehicleName('MAN · TGL · 4321 AC-5'), 'MAN · TGL');
}

{
  const { balanceBreakdown } = load(resolve('src/lib/personnelLedger.ts'));
  const data = { ...ledger, moves: [{kind:'opening',personnel_id:'a',period_date:'2026-11-30',cash:-385,card:0}],
    payouts:[{personnel_id:'a',date:'2026-12-24',amount:1000,channel:'cash',shifted:504,paid_at:'2026-12-24'}] };
  const lines = ledgerLines(data, emptyReport,'2026-12');
  lines.push({person:'a',date:'2026-12-02',accrued:4806.2,cash:4806.2,card:0,title:'Работы'});
  const accounts = ledgerBalances(lines,'2026-12-01','2026-12-31',ledger.personnel);
  assert.deepEqual(balanceBreakdown(accounts,'2026-12-01','cash').map(g=>g.amount),[-385,4806.2,504,-1000]);
  assert.equal(totalDue(accounts).cash,3925.2);
  assert.equal(balanceBreakdown(accounts,'2026-12-01','card')[0].amount,-504);
  assert.deepEqual(balanceBreakdown(accounts,'2026-12-01','cash','b'),[]);
}

{
  const { personalStatement } = load(resolve('src/lib/personnelLedger.ts'));
  const base = { personnel_id: 'a', channel: 'cash', paid_at: '2025-02-05', date: '2025-02-01' };
  const data = { ...ledger, personnel_id: 'a', payouts: [
    { ...base, amount: 100, date: '2025-01-31' },
    { ...base, amount: 200, advance: true, shifted: 20 },
    { ...base, amount: 50, paid_at: null },
    { ...base, amount: 90, void_at: '2025-02-06' },
    { ...base, amount: 80, date: '2025-03-01' },
    { ...base, amount: 40, personnel_id: 'b' },
  ] };
  const statement = personalStatement(data, '2025-02');
  assert.equal(statement.initial, 1400);
  assert.equal(statement.paid, 200);
  assert.equal(statement.planned, 50);
  assert.equal(statement.history.length, 3);
  assert.equal(statement.due, 1200);
}
