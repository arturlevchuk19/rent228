import jsPDF from 'jspdf';
import autoTable, { type CellDef } from 'jspdf-autotable';
import { boldFont, regularFont } from './specificationPdfFonts';

interface TableCell {
  column: number;
  content: string;
  colSpan: number;
  rowSpan: number;
  styles: NonNullable<CellDef['styles']>;
}

interface ReportTable {
  title: string;
  table: HTMLTableElement | null;
  empty: string;
  employeeSheet?: boolean;
}

function readRows(rows: HTMLCollectionOf<HTMLTableRowElement>, employeeSheet: boolean): TableCell[][] {
  const occupiedUntil: number[] = [];
  return Array.from(rows, (row, rowIndex) => {
    let column = 0;
    return Array.from(row.cells, cell => {
      while ((occupiedUntil[column] ?? 0) > rowIndex) column++;
      const { colSpan, rowSpan } = cell;
      const style = getComputedStyle(cell);
      const color = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(style.backgroundColor);
      const result: TableCell = {
        column,
        content: (cell.querySelector<HTMLElement>('[data-pdf-content]') ?? cell).innerText.trim(),
        colSpan,
        rowSpan,
        styles: {
          halign: style.textAlign === 'right' ? 'right' : style.textAlign === 'center' ? 'center' : 'left',
          fontStyle: Number(style.fontWeight) >= 600 ? 'bold' : 'normal',
          ...(employeeSheet && color ? { fillColor: [Number(color[1]), Number(color[2]), Number(color[3])] } : {}),
        },
      };
      for (let offset = 0; offset < colSpan; offset++) occupiedUntil[column + offset] = rowIndex + rowSpan;
      column += colSpan;
      return result;
    });
  });
}

function sliceColumns(rows: TableCell[][], columns: number[]): CellDef[][] {
  return rows.map(row => row.flatMap(cell => {
    const colSpan = columns.filter(column => column >= cell.column && column < cell.column + cell.colSpan).length;
    return colSpan ? [{ content: cell.content, colSpan, rowSpan: cell.rowSpan, styles: cell.styles }] : [];
  }));
}

export function downloadPersonnelPaymentsPdf(tables: ReportTable[], period: string, person?: string) {
  const pdf = new jsPDF({ format: 'a4', orientation: 'landscape', unit: 'mm', compress: true, putOnlyUsedFonts: true });
  pdf.addFileToVFS('Report.ttf', regularFont);
  pdf.addFont('Report.ttf', 'Report', 'normal');
  pdf.addFileToVFS('Report-Bold.ttf', boldFont);
  pdf.addFont('Report-Bold.ttf', 'Report', 'bold');

  const margin = 10;
  const maxSheetColumns = 11;
  const drawHeading = (title: string) => {
    pdf.setTextColor(32, 33, 36);
    pdf.setFont('Report', 'bold').setFontSize(15);
    pdf.text('Отчёт по выплатам', margin, 13);
    pdf.setFont('Report', 'normal').setFontSize(9);
    pdf.text([period, person].filter(Boolean).join(' · '), margin, 19, { maxWidth: 277 });
    pdf.setFont('Report', 'bold').setFontSize(11);
    pdf.text(title, margin, 27);
  };

  let first = true;
  for (const { title, table, empty, employeeSheet = false } of tables) {
    if (!table?.tHead) {
      if (!first) pdf.addPage();
      first = false;
      drawHeading(title);
      pdf.setFont('Report', 'normal').setFontSize(10);
      pdf.text(empty, margin, 35);
      continue;
    }
    const head = readRows(table.tHead.rows, employeeSheet);
    const body = Array.from(table.tBodies).flatMap(section => readRows(section.rows, employeeSheet));
    const foot = table.tFoot ? readRows(table.tFoot.rows, employeeSheet) : [];
    const count = head[0].reduce((width, cell) => Math.max(width, cell.column + cell.colSpan), 0);
    const allColumns = Array.from({ length: count }, (_, index) => index);
    const dataColumns = allColumns.slice(1);
    const parts = !employeeSheet || count <= maxSheetColumns
      ? [allColumns]
      : Array.from({ length: Math.ceil(dataColumns.length / (maxSheetColumns - 1)) }, (_, index) => {
        const start = index * (maxSheetColumns - 1);
        return [0, ...dataColumns.slice(start, start + maxSheetColumns - 1)];
      });

    for (const [index, columns] of parts.entries()) {
      if (!first) pdf.addPage();
      first = false;
      const heading = parts.length === 1 ? title : `${title} (${index + 1}/${parts.length})`;
      autoTable(pdf, {
        head: sliceColumns(head, columns),
        body: sliceColumns(body, columns),
        foot: sliceColumns(foot, columns),
        margin: { top: 31, bottom: 12, left: margin, right: margin },
        theme: 'grid',
        styles: {
          font: 'Report', fontSize: employeeSheet ? 8 : 9, overflow: 'linebreak',
          cellPadding: 1.5, lineWidth: 0.15, lineColor: [203, 205, 209], textColor: [32, 33, 36],
        },
        headStyles: { fillColor: [239, 239, 239] },
        footStyles: { fillColor: [239, 239, 239] },
        columnStyles: employeeSheet ? { 0: { cellWidth: 40 } } : undefined,
        showFoot: 'lastPage',
        rowPageBreak: 'avoid',
        willDrawPage: () => drawHeading(heading),
      });
    }
  }

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page).setFont('Report', 'normal').setFontSize(8).setTextColor(90);
    pdf.text(`${page} / ${pages}`, 287, 204, { align: 'right' });
  }
  pdf.save(`Отчёт по выплатам — ${period}.pdf`);
}
