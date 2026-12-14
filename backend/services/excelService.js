const XLSX = require('xlsx');
const { MAX_REPORT_ROWS } = require('./pdfService');

// Phase 7: Excel export for the reporting module, deliberately built to
// the EXACT same input shape as pdfService.generateTablePdf
// ({title, filenameBase, filters, columns, rows, totalsRow, summary}) -
// every report builds this one object ONCE and feeds it to whichever
// export format was requested, so the PDF, the Excel file and the
// on-screen JSON can never show different figures for the same request.
// `rows`/`totalsRow` are expected to already hold the SAME display-ready
// strings (formatINR/formatDateIST) the PDF renders - this file performs
// no independent recalculation of any figure.
function toReportText(value) {
  if (value === null || value === undefined) return '';
  return String(value);
}

async function renderTableExcel(options) {
  const { title, filenameBase, filters = [], columns, rows = [], totalsRow = null, summary = [], generatedAt = new Date() } = options;
  if (rows.length > MAX_REPORT_ROWS) {
    const n = (v) => v.toLocaleString('en-IN');
    const err = new Error(`This report has ${n(rows.length)} matching records, more than the ${n(MAX_REPORT_ROWS)} that can be exported. Narrow the filters and try again.`);
    err.statusCode = 413;
    throw err;
  }

  const aoa = [];
  aoa.push([title]);
  aoa.push([`Generated: ${generatedAt.toLocaleString('en-IN')}`]);
  if (filters.length > 0) {
    aoa.push([]);
    for (const f of filters) aoa.push([`${f.label}:`, toReportText(f.value)]);
  }
  aoa.push([]);

  aoa.push(columns.map((c) => c.label));
  for (const row of rows) {
    aoa.push(columns.map((c) => toReportText(row[c.key])));
  }
  if (totalsRow) {
    aoa.push(columns.map((c) => toReportText(totalsRow[c.key])));
  }
  if (summary.length > 0) {
    aoa.push([]);
    for (const s of summary) aoa.push([`${s.label}:`, toReportText(s.value)]);
  }

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  // Column widths sized from the header label - a simple, readable
  // default, not a precision layout engine (that is the PDF's job).
  worksheet['!cols'] = columns.map((c) => ({ wch: Math.max(12, (c.label || '').length + 4) }));
  worksheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: Math.max(columns.length - 1, 1) } });
  // Note: the free "xlsx" (SheetJS Community Edition) package does not
  // persist cell styling (bold/colors) on write - header emphasis is left
  // to the header row's own position/content, not a formatting feature
  // this library can actually provide.

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  return { buffer, filename: `${filenameBase}.xlsx` };
}

async function generateTableExcel(res, options) {
  const { buffer, filename } = await renderTableExcel(options);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
}

module.exports = { generateTableExcel, renderTableExcel };
