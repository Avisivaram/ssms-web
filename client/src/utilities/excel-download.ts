import message from '../common/message';
import baseUrl from './baseUrl';
import { browserTabId } from './browser-tab';
import saveDownload from './save-download';
import ExcelWorker from './excel-export.worker?worker';
import type { ExcelExportResult } from './excel-export.worker';

export default async function downloadExcel(
  statementId: string,
  resultSet: number,
  captured = false
) {
  let worker: Worker | undefined;
  try {
    const query = new URLSearchParams({
      resultSet: String(resultSet),
      export: 'excel',
    });
    if (captured) query.set('captured', 'excel');
    const url = `${baseUrl()}/statement-results/${encodeURIComponent(
      statementId
    )}.ndjson?${query}`;
    const exporter = new ExcelWorker();
    worker = exporter;
    const result = await new Promise<ExcelExportResult>((resolve, reject) => {
      exporter.onmessage = (event) => resolve(event.data);
      exporter.onerror = reject;
      exporter.onmessageerror = reject;
      exporter.postMessage({ url, tabId: browserTabId });
    });
    if ('error' in result) {
      message.error(result.error);
      return false;
    }
    const blob = new Blob([result.buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    saveDownload(blob, result.filenameHeader, 'query-results.xlsx');
    if (result.longValues) {
      message.success(
        'Full text for shortened Excel cells is in the Long values sheet.'
      );
    }
    return true;
  } catch {
    message.error('Could not download Excel. Try running the query again.');
    return false;
  } finally {
    worker?.terminate();
  }
}
