import { StatementColumn } from '../types';

export async function* readExportLines(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let done = false;
  try {
    while (!done) {
      const chunk = await reader.read();
      done = chunk.done;
      const lines = (
        pending + decoder.decode(chunk.value, { stream: !done })
      ).split('\n');
      pending = lines.pop() ?? '';
      yield* lines;
    }
    if (pending) throw new Error('Incomplete query export.');
  } finally {
    if (!done) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function formatExportValue(value: unknown, column: StatementColumn) {
  if (typeof value !== 'string') return value;
  if (column.datatype === 'datetime')
    return value.replace('T', ' ').replace('Z', '');
  if (column.datatype === 'date') return value.slice(0, 10);
  return value;
}
