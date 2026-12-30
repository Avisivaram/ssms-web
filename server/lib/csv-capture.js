import fs from 'node:fs';
import path from 'node:path';

export const MAX_EXCEL_ROWS = 500_000;

function captureDirectory(config, statementId) {
  if (!/^[0-9a-f-]{36}$/i.test(statementId)) {
    throw new Error('Invalid statement ID for CSV capture.');
  }
  return path.join(config.get('dbPath'), 'csv-exports', statementId);
}

export function capturedResultPath(config, statementId, index, excel = false) {
  const name = excel ? `excel-${index}.ndjson` : `${index}.ndjson`;
  return path.join(captureDirectory(config, statementId), name);
}

export async function removeCsvCapture(config, statementId) {
  await fs.promises.rm(captureDirectory(config, statementId), {
    recursive: true,
    force: true,
  });
}

// Driver row callbacks are synchronous. Flush bounded chunks to disk so a
// fast producer cannot queue the entire result in memory.
export function captureCsvRows(config, statementId, limit, excel = false) {
  let fd;
  let index = -1;
  let rows;
  let buffer = '';
  let failure;

  function flush() {
    if (!buffer) return;
    const bytes = Buffer.from(buffer, 'utf8');
    for (let written = 0; written < bytes.length; ) {
      const count = fs.writeSync(fd, bytes, written, bytes.length - written);
      if (!count) throw new Error('Could not write the CSV export.');
      written += count;
    }
    buffer = '';
  }

  function close() {
    if (fd === undefined) return;
    try {
      if (!failure) flush();
    } finally {
      fs.closeSync(fd);
      fd = undefined;
    }
  }

  return {
    startResult(hasColumns) {
      if (failure) return;
      try {
        close();
        index++;
        if (!hasColumns) return;
        fs.mkdirSync(captureDirectory(config, statementId), {
          recursive: true,
          mode: 0o700,
        });
        fd = fs.openSync(
          capturedResultPath(config, statementId, index, excel),
          'wx',
          0o600
        );
        rows = 0;
      } catch (error) {
        failure = error;
      }
    },
    addRow(row, convert) {
      if (failure || fd === undefined || rows >= limit) return;
      try {
        buffer += JSON.stringify(convert ? convert(row) : row) + '\n';
        rows++;
        if (buffer.length >= 64 * 1024) flush();
      } catch (error) {
        failure = error;
      }
    },
    finish() {
      close();
      if (failure) throw new Error('Could not store the query export.');
    },
    async discard() {
      failure = true;
      try {
        close();
      } finally {
        await removeCsvCapture(config, statementId);
      }
    },
  };
}
