import { utils, write } from 'xlsx';
import { StatementColumn, StatementResults } from '../types';
import { formatExportValue, readExportLines } from './export-rows';

const MAX_ROWS = 500_000;
const MAX_CELL_LENGTH = 32_767;
const MAX_SHEET_ROWS = 1_048_576;
type Cell = string | number | boolean | null | undefined;

export type ExcelExportResult =
  | { buffer: ArrayBuffer; filenameHeader: string | null; longValues: number }
  | { error: string };

function boundedEnd(text: string, end: number) {
  const code = text.charCodeAt(end - 1);
  return end < text.length && code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

async function buildExcel(stream: ReadableStream<Uint8Array>) {
  let columns: StatementColumn[] | undefined;
  const rows: Cell[][] = [];
  const overflowSheets: Cell[][][] = [];
  let longValues = 0;

  for await (const line of readExportLines(stream)) {
    if (!columns) {
      columns = (JSON.parse(line) as { columns: StatementColumn[] }).columns;
      rows.push(columns.map(({ name }) => name));
      continue;
    }
    if (rows.length > MAX_ROWS) {
      return {
        error:
          'Excel downloads are limited to 500,000 rows per result set. Filter the query or download CSV.',
      };
    }
    const row: StatementResults[number] = JSON.parse(line);
    const sheetRow = rows.length + 1;
    rows.push(
      columns.map((column, index) => {
        const formatted = formatExportValue(row[index], column);
        const value =
          formatted != null && typeof formatted === 'object'
            ? JSON.stringify(formatted, null, 2)
            : (formatted as Cell);
        if (typeof value !== 'string' || value.length <= MAX_CELL_LENGTH)
          return value;

        longValues++;
        for (let start = 0, part = 1; start < value.length; part++) {
          let sheet = overflowSheets[overflowSheets.length - 1];
          if (!sheet || sheet.length === MAX_SHEET_ROWS) {
            sheet = [['Result sheet row', 'Column number', 'Part', 'Text']];
            overflowSheets.push(sheet);
          }
          const end = boundedEnd(
            value,
            Math.min(start + MAX_CELL_LENGTH, value.length)
          );
          sheet.push([sheetRow, index + 1, part, value.slice(start, end)]);
          start = end;
        }
        return value.slice(0, boundedEnd(value, MAX_CELL_LENGTH - 1)) + '…';
      })
    );
  }
  if (!columns) throw new Error('Incomplete Excel download.');

  const workbook = utils.book_new();
  utils.book_append_sheet(
    workbook,
    utils.aoa_to_sheet(rows, { dense: true }),
    'query-results'
  );
  for (const [index, data] of overflowSheets.entries()) {
    utils.book_append_sheet(
      workbook,
      utils.aoa_to_sheet(data, { dense: true }),
      index === 0 ? 'Long values' : `Long values ${index + 1}`
    );
  }
  const buffer: ArrayBuffer = write(workbook, {
    bookType: 'xlsx',
    type: 'array',
  });
  return { buffer, longValues };
}

self.onmessage = async ({
  data,
}: MessageEvent<{ url: string; tabId: string }>) => {
  try {
    const response = await fetch(data.url, {
      headers: { 'X-SSMS-Browser-Tab': data.tabId },
    });
    if (response.status === 422) {
      const { title } = await response.json();
      self.postMessage({ error: title });
      return;
    }
    if (!response.ok || response.redirected || !response.body)
      throw new Error('Download unavailable.');
    const result = await buildExcel(response.body);
    if ('error' in result) {
      self.postMessage(result);
      return;
    }
    const message: ExcelExportResult = {
      ...result,
      filenameHeader: response.headers.get('Content-Disposition'),
    };
    self.postMessage(message, { transfer: [result.buffer] });
  } catch {
    self.postMessage({
      error: 'Could not download Excel. Try running the query again.',
    });
  }
};
