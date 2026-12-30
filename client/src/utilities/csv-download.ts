import message from '../common/message';
import { StatementColumn, StatementResults } from '../types';
import baseUrl from './baseUrl';
import { browserTabId } from './browser-tab';
import { formatExportValue, readExportLines } from './export-rows';
import saveDownload from './save-download';

export interface CsvOptions {
  delimiter: string;
  qualifier: string;
}

function csvField(value: unknown, { delimiter, qualifier }: CsvOptions) {
  if (value == null) return '';
  const text =
    typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
  if (qualifier !== 'auto') {
    return (
      qualifier + text.split(qualifier).join(qualifier.repeat(2)) + qualifier
    );
  }
  return text.includes(delimiter) ||
    /["\r\n\uFEFF]/.test(text) ||
    text.startsWith(' ') ||
    text.endsWith(' ')
    ? '"' + text.replace(/"/g, '""') + '"'
    : text;
}

async function buildCsv(
  stream: ReadableStream<Uint8Array>,
  options: CsvOptions
) {
  const parts: Blob[] = [];
  let columns: StatementColumn[] | undefined;
  let csv = '';
  for await (const line of readExportLines(stream)) {
    if (!columns) {
      columns = (JSON.parse(line) as { columns: StatementColumn[] }).columns;
      csv = columns
        .map(({ name }) => csvField(name, options))
        .join(options.delimiter);
      continue;
    }
    const row: StatementResults[number] = JSON.parse(line);
    csv +=
      '\r\n' +
      columns
        .map((column, index) =>
          csvField(formatExportValue(row[index], column), options)
        )
        .join(options.delimiter);
    if (csv.length >= 64 * 1024) {
      parts.push(new Blob([csv]));
      csv = '';
    }
  }
  if (!columns) throw new Error('Incomplete CSV download.');
  return new Blob([...parts, csv], { type: 'text/csv;charset=utf-8' });
}

export async function downloadCsv(
  statementId: string,
  resultSet: number,
  options: CsvOptions,
  captured = false
) {
  try {
    const query = new URLSearchParams({ resultSet: String(resultSet) });
    if (captured) query.set('captured', '1');
    const response = await fetch(
      `${baseUrl()}/statement-results/${encodeURIComponent(
        statementId
      )}.ndjson?${query}`,
      { headers: { 'X-SSMS-Browser-Tab': browserTabId } }
    );
    if (!response.ok || response.redirected || !response.body) {
      throw new Error('Could not download these results.');
    }
    const blob = await buildCsv(response.body, options);
    saveDownload(
      blob,
      response.headers.get('Content-Disposition'),
      'query-results.csv'
    );
    return true;
  } catch {
    message.error('Could not download CSV. Try running the query again.');
    return false;
  }
}
