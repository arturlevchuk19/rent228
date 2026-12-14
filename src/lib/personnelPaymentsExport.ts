import { strToU8, zipSync } from 'fflate';
import { accountingWorkLabel, workNameKey } from './installationWork';
import { deliveryCategory } from './eventPeople';
import { sumClaimAmounts } from './employeeClaimMath';
import { reportPaymentBalance, type buildPersonnelReport, type PayoutRow, type PersonnelReportPayout } from './personnelPaymentsReport';

interface Paragraph {
  text: string;
  style?: 'title' | 'heading' | 'subheading';
}

type Report = ReturnType<typeof buildPersonnelReport>;
export type PaymentsExportFormat = 'pdf' | 'docx';

const amounts = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const money = (amount: number) => amounts.format(amount);
const hasAmount = (amount: number) => Math.round(Math.abs(amount) * 100) !== 0;

function amountLine(values: [string, number][]) {
  return values.filter(([, amount]) => hasAmount(amount))
    .map(([label, amount]) => `${label}: ${money(amount)}.`).join(' ');
}

const date = (value: string) => value.slice(0, 10).split('-').reverse().join('.');
const total = (rows: PayoutRow[]) => sumClaimAmounts(rows.map(row => row.amount));

function duration(row: PayoutRow): string {
  if (row.days !== undefined) return row.days > 0 ? `${amounts.format(row.days)} дн.` : '';
  const minutes = Math.round((row.hours ?? 0) * 60);
  if (minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours} ч` : '', minutes % 60 ? `${minutes % 60} мин` : ''].filter(Boolean).join(' ');
}

const shortWorkLabels: Record<string, string> = {
  'монтаж': 'М',
  'демонтаж': 'Д',
  'загрузка(монтаж)': 'Загр(М)',
  'разгрузка(монтаж)': 'Разгр(М)',
  'загрузка(демонтаж)': 'Загр(Д)',
  'разгрузка(демонтаж)': 'Разгр(Д)',
};

function workLabel(row: PayoutRow) {
  const details = [row.expenseClaim?.description, row.vehicle, row.ownCar ? 'своя машина' : '', row.kilometers ? `${amounts.format(row.kilometers)} км` : ''].filter(Boolean);
  const work = accountingWorkLabel(row.work);
  const label = deliveryCategory(work) ? (row.expense ? 'Машина' : 'Руль')
    : row.driver ? `${work} — руль` : shortWorkLabels[workNameKey(work)] ?? work;
  return details.length ? `${label} (${details.join(', ')})` : label;
}

function reportNames(rows: PayoutRow[]) {
  const people = new Map(rows.filter(row => row.personKey).map(row => [row.personKey, row.name]));
  const nameParts = [...people].map(([key, fullName]) => {
    const [surname, firstName] = fullName.trim().split(/\s+/);
    return { key, surname, firstName, surnameKey: surname.toLocaleLowerCase('ru') };
  });
  const surnames = new Map<string, number>();
  for (const { surnameKey } of nameParts) {
    surnames.set(surnameKey, (surnames.get(surnameKey) ?? 0) + 1);
  }
  return new Map(nameParts.map(({ key, surname, firstName, surnameKey }) => [
    key, firstName && (surnames.get(surnameKey) ?? 0) > 1 ? `${surname} ${firstName}` : surname,
  ]));
}

function appendPeople(paragraphs: Paragraph[], rows: PayoutRow[], nameFor: (row: PayoutRow) => string) {
  const people = new Map<string, PayoutRow[]>();
  for (const row of rows) {
    const key = row.personKey || row.name;
    const entries = people.get(key) ?? [];
    entries.push(row);
    people.set(key, entries);
  }
  for (const entries of [...people.values()].sort((a, b) => a[0].name.localeCompare(b[0].name, 'ru'))) {
    const work = entries.filter(row => !row.expense);
    const expenses = entries.filter(row => row.expense);
    const details = (group: PayoutRow[]) => group.map(row => `${workLabel(row)} — ${money(row.amount)}`).join(', ');
    const workText = work.length ? `Работы: ${details(work)}. ` : '';
    const expenseText = expenses.length ? `Расходы: ${details(expenses)}. ` : '';
    const workTotal = total(work);
    const expenseTotal = total(expenses);
    const totals = amountLine([['Итого работы', workTotal], ['Итого расходы', expenseTotal]]);
    paragraphs.push({ text: `${nameFor(entries[0])}: ${workText}${expenseText}${totals}`.trimEnd() });
  }
}

export function buildPaymentReportParagraphs(report: Report, periodLabel: string, personKey: string, personName?: string, payouts: PersonnelReportPayout[] = []): Paragraph[] {
  const paragraphs: Paragraph[] = [
    { style: 'title', text: 'Отчёт по выплатам' },
    { text: periodLabel },
  ];
  const names = reportNames(report.rows);
  const nameFor = (row: PayoutRow) => names.get(row.personKey) || row.name;
  if (personName) paragraphs.push({ text: `Сотрудник: ${names.get(personKey) || personName}` });
  const forEmployee = (row: PayoutRow) => !personKey || row.personKey === personKey;
  const visibleEntry = (row: PayoutRow) => forEmployee(row) && hasAmount(row.amount);
  for (const { event, rows, metrics, balance } of report.events) {
    const entries = rows.filter(visibleEntry);
    if (personKey && !entries.length) continue;
    paragraphs.push({ style: 'heading', text: [date(event.event_date), event.venue].filter(Boolean).join(' ') });
    const works = new Map<string, Map<string, { time: string; amount: number; names: string[] }>>();
    for (const row of entries.filter(row => !row.expense)) {
      const label = workLabel(row);
      const groups = works.get(label) ?? new Map();
      const time = duration(row);
      const key = JSON.stringify([row.days ?? null, Math.round((row.hours ?? 0) * 60), row.amount]);
      const group = groups.get(key) ?? { time, amount: row.amount, names: [] };
      group.names.push(nameFor(row));
      groups.set(key, group);
      works.set(label, groups);
    }
    if (works.size) paragraphs.push({ style: 'subheading', text: 'Выполненные работы' });
    for (const [label, groups] of works) {
      const details = [...groups.values()].map(({ names, time, amount }) =>
        `${names.join(', ')} — ${[time, `по ${money(amount)}`].filter(Boolean).join(', ')}`);
      paragraphs.push({ text: `${label}: ${details.join(' / ')}.` });
    }
    if (entries.length) paragraphs.push({ style: 'subheading', text: 'Начисления по сотрудникам' });
    appendPeople(paragraphs, entries, nameFor);

    const budget = sumClaimAmounts(metrics.map(metric => metric.budget));
    const actual = sumClaimAmounts(metrics.map(metric => metric.cost));
    const remaining = sumClaimAmounts([budget, -actual]);
    const workSummary = amountLine([
      ['По смете', budget], ['По факту', actual],
      [remaining < 0 ? 'Перерасход' : 'Остаток', Math.abs(remaining)],
    ]);
    if (workSummary) paragraphs.push({ style: 'subheading', text: 'Итого по работам мероприятия' }, { text: workSummary });
    if (balance === null) paragraphs.push({ text: 'Прибыль мероприятия: —.' });
    else if (hasAmount(balance)) paragraphs.push({ text: amountLine([['Прибыль мероприятия', balance]]) });
  }
  const standalone = report.rows.filter(row => !row.eventId && visibleEntry(row));
  for (const group of [
    { title: 'Работа на складе', rows: standalone.filter(row => row.warehouse) },
    { title: 'Заявки без мероприятия', rows: standalone.filter(row => !row.warehouse) },
  ]) {
    if (!group.rows.length) continue;
    paragraphs.push({ style: 'heading', text: group.title });
    appendPeople(paragraphs, group.rows, nameFor);
  }
  if (!paragraphs.some(paragraph => paragraph.style === 'heading')) paragraphs.push({ text: 'За выбранный период записей нет.' });
  const due = reportPaymentBalance(report.rows.filter(forEmployee), payouts).due;
  const dueSummary = amountLine([['Наличными', due.cash], ['На карту', due.card], ['Всего', due.total]]);
  if (dueSummary) paragraphs.push({ style: 'subheading', text: 'К выплате' }, { text: dueSummary });
  return paragraphs;
}

const xmlEscape = (text: string) => text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function buildPaymentReportDocx(paragraphs: Paragraph[]): Uint8Array {
  const sizes = { title: 36, heading: 28, subheading: 23 };
  const body = paragraphs.map(({ style, text }) =>
    `<w:p><w:pPr>${style ? '<w:keepNext/>' : ''}<w:spacing w:before="${style ? 160 : 0}" w:after="100"/></w:pPr><w:r><w:rPr>${style ? '<w:b/>' : ''}<w:sz w:val="${style ? sizes[style] : 22}"/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="850" w:bottom="850" w:left="850" w:header="420" w:footer="420" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  });
}

export function downloadPersonnelPaymentsWord(report: Report, periodLabel: string, personKey: string, personName?: string, payouts: PersonnelReportPayout[] = []) {
  const paragraphs = buildPaymentReportParagraphs(report, periodLabel, personKey, personName, payouts);
  const filename = `Отчёт по выплатам — ${periodLabel}.docx`;
  const bytes = buildPaymentReportDocx(paragraphs);
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
