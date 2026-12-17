import ExcelJS from 'exceljs';

export async function generateReportExcelBuffer(params: {
  sheetName: string;
  title: string;
  subtitle: string;
  columns: Array<{ header: string; key: string; width: number }>;
  rows: Array<Record<string, string | number>>;
  summaryLines?: Array<{ label: string; value: string }>;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Homestay Management System';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(params.sheetName.slice(0, 31));

  sheet.addRow([params.title]).font = { bold: true, size: 14 };
  sheet.addRow([params.subtitle]).font = { italic: true, size: 10 };
  sheet.addRow([]);

  if (params.summaryLines && params.summaryLines.length > 0) {
    for (const s of params.summaryLines) {
      const r = sheet.addRow([s.label, s.value]);
      r.getCell(1).font = { bold: true };
    }
    sheet.addRow([]);
  }

  const headerRow = sheet.addRow(params.columns.map((c) => c.header));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E3A5F' },
  };

  params.columns.forEach((col, index) => {
    sheet.getColumn(index + 1).width = Math.max(12, Math.round(col.width / 6));
  });

  for (const rowData of params.rows) {
    sheet.addRow(params.columns.map((c) => rowData[c.key] ?? ''));
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

