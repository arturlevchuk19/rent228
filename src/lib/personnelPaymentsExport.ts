import { strToU8, zipSync } from 'fflate';
import { accountingWorkLabel, workNameKey } from './installationWork';
import { sumClaimAmounts } from './employeeClaimMath';
import { eventWorkTotals, paymentCategory, reportPaymentBalance, type buildPersonnelReport, type PayoutRow, type PersonnelReportPayout } from './personnelPaymentsReport';

interface Paragraph {
  text: string;
  keepNext?: boolean;
  style?: 'title' | 'heading' | 'subheading' | 'total';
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

function groupRows(rows: PayoutRow[], keyFor: (row: PayoutRow) => string) {
  const groups = new Map<string, PayoutRow[]>();
  for (const row of rows) {
    const key = keyFor(row);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return groups;
}

function paymentTotals(rows: PayoutRow[], budget?: number | null) {
  const groups = groupRows(rows, row => {
    const label = category(row);
    return label === 'водитель' || label === 'Расходы' ? label : 'работы';
  });
  const parts: string[] = [];
  for (const [key, label] of [['работы', 'работы'], ['водитель', 'доставка'], ['Расходы', 'расходы']]) {
    const amount = total(groups.get(key) ?? []);
    if (!hasAmount(amount)) continue;
    const comparison = key === 'работы' && budget !== undefined && (budget === null || hasAmount(budget))
      ? ` / ${budget === null ? 'нет сметы' : money(budget) + 'р'}` : '';
    parts.push(`Итого ${label}: ${money(amount)}р${comparison}`);
  }
  return parts.join('   ');
}

function category(row: PayoutRow, period = false) {
  const kind = paymentCategory(row);
  if (kind === 'Склад') return period ? 'сопр' : 'Склад';
  if (kind !== 'работы') return kind;
  const work = accountingWorkLabel(row.work);
  const key = workNameKey(work);
  if (key === 'монтаж') return 'м';
  if (key === 'демонтаж') return 'д';
  if (/^(сборы|загрузка|разгрузка)(\((де)?монтаж\))?$/.test(key) || key === 'разбор на складе') return 'Загр/Разгр';
  if (period) return 'сопр';
  if (/^сопр(овождение)?\.?($|\s)/.test(key)) return 'сопр';
  return work;
}

function quantity(label: string, rows: PayoutRow[]) {
  if (label === 'водитель') {
    // The vehicle payment can repeat the driver's distance for the same trip.
    const trips = groupRows(rows, row => row.id.startsWith('transport:')
      ? row.id.replace(/:[^:]+$/, '') : row.id.replace(/:vehicle$/, ''));
    let km = 0;
    for (const trip of trips.values()) {
      const drivers = trip.filter(row => !row.expense);
      km += (drivers.length ? drivers : trip).reduce((sum, row) => sum + (row.kilometers ?? 0), 0);
    }
    return km ? `${money(km)}км` : '';
  }
  const minutes = Math.round(rows.reduce((sum, row) => sum + (row.hours ?? 0), 0) * 60);
  const days = rows.reduce((sum, row) => sum + (row.days ?? 0), 0);
  return [days && `${money(days)} дн.`, minutes >= 60 && `${Math.floor(minutes / 60)}ч`,
    minutes % 60 && `${minutes % 60}мин`].filter(Boolean).join(' ');
}

const dayOf = (row: PayoutRow) => row.workDate || row.date || '';

export function employeeSummaryParts(entries: PayoutRow[], section: 'event' | 'warehouse' | 'other' | 'period', datedLabels = new Set<string>()) {
  const warehouse = section === 'warehouse';
  const groups = groupRows(entries, row => category(row, section === 'period'));
  const expenses = groups.get('Расходы') ?? [];
  groups.delete('Расходы');
  const order = ['м', 'д', 'Загр/Разгр', 'сопр', 'водитель'];
  const labels = [...new Set([...order, ...groups.keys()])];
  const parts: string[] = [];
  for (const label of labels) {
    const group = groups.get(label);
    if (!group) continue;
    const byDay = datedLabels.has(label) ? groupRows(group, dayOf) : new Map([['', group]]);
    for (const day of [...byDay.keys()].sort()) {
      const entriesForDay = byDay.get(day)!;
      const amount = total(entriesForDay);
      if (!hasAmount(amount)) continue;
      const units = quantity(label, entriesForDay);
      parts.push([warehouse ? '' : label, day && date(day).slice(0, 5),
        units && `(${units})`, `${money(amount)}р`].filter(Boolean).join(' '));
    }
  }
  if (section === 'period') {
    const deliveryTotal = total(groups.get('водитель') ?? []);
    groups.delete('водитель');
    const workTotal = total([...groups.values()].flat());
    if (hasAmount(workTotal)) parts.push(`ИТОГО РАБОТЫ ${money(workTotal)}р`);
    if (hasAmount(deliveryTotal)) parts.push(`ИТОГО ДОСТАВКА ${money(deliveryTotal)}р`);
  }
  if (hasAmount(total(expenses))) {
    const kinds = new Set(expenses.map(row => row.expenseClaim?.description?.trim() || row.work));
    const kind = section !== 'period' && kinds.size === 1 && !kinds.has('Расходы') ? [...kinds][0] : '';
    parts.push(`Расходы: ${kind ? kind + ' ' : ''}${money(total(expenses))}р`);
  }
  return parts;
}

function appendPeople(paragraphs: Paragraph[], rows: PayoutRow[], section: 'event' | 'warehouse' | 'other' | 'period') {
  const warehouse = section === 'warehouse';
  const datedLabels = new Set<string>();
  if (section === 'event') {
    const byCategory = groupRows(rows, row => category(row));
    for (const label of ['м', 'д', 'Загр/Разгр']) {
      const days = new Set((byCategory.get(label) ?? []).map(dayOf));
      if (days.size > 1) datedLabels.add(label);
    }
  }
  const people = groupRows(rows, row => row.personKey || row.name);
  for (const entries of [...people.values()].sort((a, b) => a[0].name.localeCompare(b[0].name, 'ru'))) {
    const parts = employeeSummaryParts(entries, section, datedLabels);
    if (!parts.length) continue;
    const totals = section === 'period' ? '' : paymentTotals(entries);
    const name = entries[0].name.trim().split(/\s+/).slice(0, 2).join(' ');
    paragraphs.push({ keepNext: !!totals, text: `${name}${warehouse ? '' : ':'} ${parts.join(', ')}` });
    if (totals) paragraphs.push({ text: totals });
  }
}

export function buildPaymentReportParagraphs(report: Report, periodLabel: string, personKey: string, personName?: string, payouts: PersonnelReportPayout[] = [], balance?: { cash: number; card: number; total: number }): Paragraph[] {
  const paragraphs: Paragraph[] = [
    { style: 'title', text: 'Отчёт по выплатам' },
    { text: periodLabel },
  ];
  if (personName) paragraphs.push({ text: `Сотрудник: ${personName}` });
  const forEmployee = (row: PayoutRow) => !personKey || row.personKey === personKey;
  const visible = report.rows.filter(row => forEmployee(row) && hasAmount(row.amount));
  for (const { event, rows, metrics, revenue } of report.events) {
    const entries = rows.filter(row => !row.warehouse && forEmployee(row) && hasAmount(row.amount));
    if (!entries.length) continue;
    paragraphs.push({ style: 'heading', text: [date(event.event_date), event.venue].filter(Boolean).join(' ') });
    appendPeople(paragraphs, entries, 'event');
    const { budget } = eventWorkTotals({ rows, metrics, revenue });
    const totals = paymentTotals(rows.filter(row => !row.warehouse), budget);
    if (totals) paragraphs.push(
      { style: 'subheading', text: 'Итого по мероприятию · работы по факту / по смете (нал.)' },
      { style: 'total', text: totals },
    );
  }
  const warehouse = groupRows(visible.filter(row => row.warehouse), row => row.workDate || row.date);
  for (const day of [...warehouse.keys()].sort()) {
    paragraphs.push({ style: 'heading', text: `${date(day)} Склад` });
    appendPeople(paragraphs, warehouse.get(day)!, 'warehouse');
  }
  const standalone = visible.filter(row => !row.eventId && !row.warehouse);
  if (standalone.length) {
    paragraphs.push({ style: 'heading', text: 'Заявки без мероприятия' });
    appendPeople(paragraphs, standalone, 'other');
  }
  if (!paragraphs.some(paragraph => paragraph.style === 'heading')) paragraphs.push({ text: 'За выбранный период записей нет.' });
  const due = balance ?? reportPaymentBalance(report.rows.filter(forEmployee), payouts).due;
  const dueSummary = amountLine([['Наличными', due.cash], ['На карту', due.card], ['Всего', due.total]]);
  if (dueSummary) paragraphs.push({ style: 'subheading', text: 'К выплате' }, { text: dueSummary });
  if (visible.length) {
    paragraphs.push({ style: 'heading', text: 'Итого за период' });
    appendPeople(paragraphs, visible, 'period');
  }
  return paragraphs;
}

const xmlEscape = (text: string) => text.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type SummaryAccount = Pick<import('./personnelLedger').Balance, 'id' | 'name' | 'due'>;

function balanceTable(accounts: SummaryAccount[]) {
  if (!accounts.length) return '';
  const currency = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const widths = [3750, 2350, 2200, 1900];
  const row = (cells: string[], kind: 'header' | 'total' | 'employee') => {
    const header = kind === 'header';
    const fill = header ? '193A54' : kind === 'total' ? 'CEEAE4' : 'F1F5F9';
    return `<w:tr><w:trPr><w:cantSplit/>${header ? '<w:tblHeader/>' : ''}</w:trPr>` +
      cells.map((value, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/><w:shd w:fill="${fill}"/></w:tcPr>
        <w:p><w:pPr><w:spacing w:before="66" w:after="66"/><w:jc w:val="${i ? 'right' : 'left'}"/></w:pPr>
        <w:r><w:rPr>${kind !== 'employee' || i === 3 ? '<w:b/>' : ''}<w:color w:val="${header ? 'FFFFFF' : '193A54'}"/><w:sz w:val="20"/></w:rPr>
        <w:t>${xmlEscape(value)}</w:t></w:r></w:p></w:tc>`).join('') + '</w:tr>';
  };
  const keys = ['cash', 'card', 'total'] as const;
  return '<w:p><w:pPr><w:keepNext/><w:pageBreakBefore/><w:spacing w:after="180"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>Итоговая сводка по сотрудникам, BYN</w:t></w:r></w:p>' +
    '<w:tbl><w:tblPr><w:tblW w:w="10200" w:type="dxa"/></w:tblPr><w:tblGrid>' +
    widths.map(w => `<w:gridCol w:w="${w}"/>`).join('') + '</w:tblGrid>' +
    row(['Сотрудник', 'Остаток наличными', 'Остаток на карту', 'Всего'], 'header') +
    accounts.map(a => row([a.name, ...keys.map(k => currency.format(a.due[k]))], 'employee')).join('') +
    row(['Итого', ...keys.map(k => currency.format(sumClaimAmounts(accounts.map(a => a.due[k]))))], 'total') +
    '</w:tbl>';
}

export function buildPaymentReportDocx(paragraphs: Paragraph[], accounts: SummaryAccount[] = []): Uint8Array {
  const sizes = { title: 36, heading: 28, subheading: 23, total: 22 };
  const body = paragraphs.map(({ style, text, keepNext }) =>
    `<w:p><w:pPr>${keepNext || (style && style !== 'total') ? '<w:keepNext/>' : ''}<w:spacing w:before="${style ? 160 : 0}" w:after="100"/></w:pPr><w:r><w:rPr>${style ? '<w:b/>' : ''}<w:sz w:val="${style ? sizes[style] : 22}"/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}${balanceTable(accounts)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="850" w:bottom="850" w:left="850" w:header="420" w:footer="420" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  });
}

export function downloadPersonnelPaymentsWord(report: Report, periodLabel: string, personKey: string, personName?: string, payouts: PersonnelReportPayout[] = [], balance?: { cash: number; card: number; total: number }, accounts: SummaryAccount[] = []) {
  const paragraphs = buildPaymentReportParagraphs(report, periodLabel, personKey, personName, payouts, balance);
  const filename = `Отчёт по выплатам — ${periodLabel}.docx`;
  const bytes = buildPaymentReportDocx(paragraphs, accounts.filter(a => !personKey || a.id === personKey));
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
