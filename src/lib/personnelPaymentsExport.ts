import { strToU8, zipSync } from 'fflate';
import { sumClaimAmounts } from './employeeClaimMath';
import type { buildPersonnelReport, PayoutRow } from './personnelPaymentsReport';

interface Paragraph {
  text: string;
  style?: 'title' | 'heading' | 'subheading';
}

type Report = ReturnType<typeof buildPersonnelReport>;
export type PaymentsExportFormat = 'pdf' | 'docx';

const amounts = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const money = (amount: number) => `${amounts.format(amount)} BYN`;
const date = (value: string) => value.slice(0, 10).split('-').reverse().join('.');
const total = (rows: PayoutRow[]) => sumClaimAmounts(rows.map(row => row.amount));

function duration(row: PayoutRow): string {
  if (row.days !== undefined) return row.days > 0 ? `${amounts.format(row.days)} дн.` : '';
  const minutes = Math.round((row.hours ?? 0) * 60);
  if (minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours} ч` : '', minutes % 60 ? `${minutes % 60} мин` : ''].filter(Boolean).join(' ');
}

function workLabel(row: PayoutRow) {
  const details = [row.vehicle, row.ownCar ? 'своя машина' : '', row.kilometers ? `${amounts.format(row.kilometers)} км` : ''].filter(Boolean);
  return details.length ? `${row.work} (${details.join(', ')})` : row.work;
}

function appendPeople(paragraphs: Paragraph[], rows: PayoutRow[]) {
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
    const details = entries.map(row => `${workLabel(row)}${row.workDate ? ` ${date(row.workDate)}` : ''} — ${money(row.amount)}`);
    const sums = [work.length ? `работы ${money(total(work))}` : '', expenses.length ? `расходы ${money(total(expenses))}` : ''].filter(Boolean);
    paragraphs.push({ text: `${entries[0].name}: ${details.join(', ')}. ИТОГО ${sums.join(', ')}.` });
  }
}

export function buildPaymentReportParagraphs(report: Report, periodLabel: string, personKey: string, personName?: string): Paragraph[] {
  const paragraphs: Paragraph[] = [
    { style: 'title', text: 'Отчёт по выплатам' },
    { text: periodLabel },
  ];
  if (personName) paragraphs.push({ text: `Сотрудник: ${personName}` });
  const forEmployee = (row: PayoutRow) => !row.direct && (!personKey || row.personKey === personKey);
  for (const { event, rows, metrics, balance } of report.events) {
    const entries = rows.filter(forEmployee);
    if (personKey && !entries.length) continue;
    paragraphs.push({ style: 'heading', text: [date(event.event_date), event.venue].filter(Boolean).join(' ') });
    const works = new Map<string, string[]>();
    for (const row of entries.filter(row => !row.expense)) {
      const label = `${workLabel(row)}${row.workDate ? ` ${date(row.workDate)}` : ''}`;
      const names = works.get(label) ?? [];
      const time = duration(row);
      names.push(time ? `${row.name} (${time})` : row.name);
      works.set(label, names);
    }
    if (works.size) paragraphs.push({ style: 'subheading', text: 'Выполненные работы' });
    for (const [label, names] of works) paragraphs.push({ text: `${label}: ${names.join(', ')}.` });
    if (entries.length) paragraphs.push({ style: 'subheading', text: 'Начисления по сотрудникам' });
    appendPeople(paragraphs, entries);

    const budget = sumClaimAmounts(metrics.map(metric => metric.budget));
    const actual = sumClaimAmounts(metrics.map(metric => metric.cost));
    const remaining = sumClaimAmounts([budget, -actual]);
    paragraphs.push(
      { style: 'subheading', text: 'Итого по работам мероприятия' },
      { text: `По смете: ${money(budget)}. По факту: ${money(actual)}. ${remaining < 0 ? 'Перерасход' : 'Остаток'}: ${money(Math.abs(remaining))}.` },
      { text: `Прибыль мероприятия: ${balance === null ? '—' : money(balance)}.` },
    );
  }
  const standalone = report.rows.filter(row => !row.eventId && forEmployee(row));
  for (const group of [
    { title: 'Работа на складе', rows: standalone.filter(row => row.warehouse) },
    { title: 'Заявки без мероприятия', rows: standalone.filter(row => !row.warehouse) },
  ]) {
    if (!group.rows.length) continue;
    paragraphs.push({ style: 'heading', text: group.title });
    appendPeople(paragraphs, group.rows);
  }
  if (!paragraphs.some(paragraph => paragraph.style === 'heading')) paragraphs.push({ text: 'За выбранный период записей нет.' });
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

export async function buildPaymentReportPdf(paragraphs: Paragraph[]) {
  const [{ default: jsPDF }, { regularFont, boldFont }] = await Promise.all([import('jspdf'), import('./specificationPdfFonts')]);
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true, putOnlyUsedFonts: true });
  pdf.addFileToVFS('Report.ttf', regularFont);
  pdf.addFont('Report.ttf', 'Report', 'normal');
  pdf.addFileToVFS('Report-Bold.ttf', boldFont);
  pdf.addFont('Report-Bold.ttf', 'Report', 'bold');
  const top = 17;
  const bottom = 281;
  let y = top;
  for (const { text, style } of paragraphs) {
    const size = style === 'title' ? 18 : style === 'heading' ? 14 : 11;
    const lineHeight = size * 0.43;
    pdf.setFont('Report', style ? 'bold' : 'normal');
    pdf.setFontSize(size);
    const lines: string[] = pdf.splitTextToSize(text, 180);
    if (style && y > top && y + lines.length * lineHeight + 9 > bottom) {
      pdf.addPage();
      y = top;
    }
    for (const line of lines) {
      if (y > bottom) { pdf.addPage(); y = top; }
      pdf.text(line, 15, y);
      y += lineHeight;
    }
    y += style === 'heading' ? 3 : 2;
  }
  return pdf;
}

export async function downloadPersonnelPaymentsReport(format: PaymentsExportFormat, report: Report, periodLabel: string, personKey: string, personName?: string) {
  const paragraphs = buildPaymentReportParagraphs(report, periodLabel, personKey, personName);
  const filename = `Отчёт по выплатам — ${periodLabel}.${format}`;
  if (format === 'pdf') {
    (await buildPaymentReportPdf(paragraphs)).save(filename);
    return;
  }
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
