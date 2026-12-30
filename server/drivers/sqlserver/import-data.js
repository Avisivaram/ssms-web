import { pipeline } from 'node:stream/promises';
import { parse } from 'csv-parse';
import papa from 'papaparse';
import { quoteIdentifier, unicodeLiteral } from './sql-text.js';

export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
const MAX_RECORD_BYTES = 8 * 1024 * 1024;
// Give wide rows room in each request to reduce round trips to SQL Server.
// The independent row and field counts still bound narrow batches.
const MAX_BATCH_CHARS = 4 * 1024 * 1024;
const MAX_COLUMNS = 1024;
const MAX_IDENTIFIER_LENGTH = 128;
const DELIMITERS = [',', '\t', ';', '|'];
const QUALIFIERS = ['"', "'", 'none'];

export class ImportTooLargeError extends Error {
  constructor() {
    super('The file exceeds the 200 MiB import limit.');
  }
}

function columnNames(header, width) {
  const used = new Set();
  return Array.from({ length: width }, (_, index) => {
    const base = (header?.[index].trim() || `Column_${index + 1}`).slice(
      0,
      MAX_IDENTIFIER_LENGTH
    );
    let name = base;
    for (let duplicate = 2; used.has(name.toLowerCase()); duplicate++) {
      const suffix = `_${duplicate}`;
      name = base.slice(0, MAX_IDENTIFIER_LENGTH - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

function decode(decoder, bytes) {
  let text;
  try {
    text = decoder.decode(bytes, { stream: bytes !== undefined });
  } catch {
    throw new Error('Save the file as UTF-8 or UTF-16 with a byte-order mark.');
  }
  if (text.includes('\0')) {
    throw new Error('The file contains a NUL character. Choose a text file.');
  }
  return text;
}

async function* decodeUpload(input) {
  let decoder;
  let prefix = Buffer.alloc(0);
  let received = 0;
  // Retain ownership of the HTTP socket so parsing failures can return a
  // normal JSON response instead of resetting the upload connection.
  for await (let chunk of input.iterator({ destroyOnReturn: false })) {
    received += chunk.length;
    if (received > MAX_UPLOAD_BYTES) throw new ImportTooLargeError();
    if (!decoder) {
      if (prefix.length) chunk = Buffer.concat([prefix, chunk]);
      if (chunk.length < 2) {
        prefix = chunk;
        // eslint-disable-next-line no-continue
        continue;
      }
      const encoding =
        { 0xfffe: 'utf-16le', 0xfeff: 'utf-16be' }[chunk.readUInt16BE(0)] ||
        'utf-8';
      decoder = new TextDecoder(encoding, { fatal: true });
    }
    yield decode(decoder, chunk);
  }
  if (!decoder) decoder = new TextDecoder('utf-8', { fatal: true });
  if (received === 1) yield decode(decoder, prefix);
  yield decode(decoder);
}

function detectDelimiter(sample, quote, completeSample) {
  let bestDelimiter = ',';
  let bestScore = Infinity;
  let bestWidth = 1;
  for (const delimiter of DELIMITERS) {
    // Papa's built-in delimiter guessing does not pass the configured
    // qualifier to its candidate parsers. Apply it to each candidate here.
    const { data, errors } = papa.parse(sample, {
      delimiter,
      preview: 10,
      skipEmptyLines: true,
      // The decoder rejects NUL, so it cannot be mistaken for a qualifier.
      quoteChar: quote || '\0',
      escapeChar: quote || '\0',
    });
    // A bounded sample can end mid-record; only rank complete records.
    if (!completeSample && data.length < 10) data.pop();
    const width = data[0]?.length ?? 1;
    const score =
      data.filter((row) => row.length !== width).length +
      errors.filter(({ row }) => row < data.length).length;
    if (
      width > 1 &&
      (score < bestScore || (score === bestScore && width > bestWidth))
    ) {
      bestDelimiter = delimiter;
      bestScore = score;
      bestWidth = width;
    }
  }
  return bestDelimiter;
}

export async function readDelimitedData(
  input,
  { delimiter = '', qualifier = '"', header = true, signal },
  writeBatch
) {
  if (delimiter && delimiter !== 'line' && !DELIMITERS.includes(delimiter)) {
    throw new Error('Choose a supported delimiter.');
  }
  if (!QUALIFIERS.includes(qualifier)) {
    throw new Error('Choose a supported text qualifier.');
  }
  const quote =
    delimiter === 'line' || qualifier === 'none' ? false : qualifier;

  const chunks = decodeUpload(input);
  let sample = '';
  let completeSample = false;
  if (!delimiter) {
    // Only the beginning is sampled for delimiter detection; replay it to the
    // actual parser without buffering the rest of the upload.
    while (sample.length < 64 * 1024) {
      // eslint-disable-next-line no-await-in-loop
      const next = await chunks.next();
      if (next.done) {
        completeSample = true;
        break;
      }
      sample += next.value;
    }
  }
  const parser = parse({
    delimiter:
      delimiter === 'line'
        ? '\0'
        : delimiter || detectDelimiter(sample, quote, completeSample),
    quote,
    escape: quote,
    record_delimiter: ['\r\n', '\n', '\r'],
    max_record_size: MAX_RECORD_BYTES,
    cast(value, context) {
      // Stop even a record made only of delimiters from growing unbounded.
      if (context.index >= MAX_COLUMNS) {
        throw new Error('A table can contain at most 1,024 columns.');
      }
      return value;
    },
  });

  let columns;
  let rowCount = 0;
  const previewRows = [];
  let batch = [];
  let batchChars = 0;
  let batchRowLimit = 1000;
  try {
    await pipeline(
      async function* () {
        if (sample) yield sample;
        yield* chunks;
      },
      parser,
      async (records) => {
        for await (const row of records) {
          signal?.throwIfAborted();
          if (!columns) {
            columns = columnNames(header ? row : undefined, row.length);
            batchRowLimit = Math.min(1000, Math.floor(10000 / row.length));
            // eslint-disable-next-line no-continue
            if (header) continue;
          }
          rowCount++;
          if (!writeBatch) {
            if (previewRows.length < 5) {
              previewRows.push(
                row
                  .slice(0, 12)
                  .map((value) =>
                    value.length > 160 ? `${value.slice(0, 159)}…` : value
                  )
              );
            }
            // eslint-disable-next-line no-continue
            continue;
          }
          const rowChars = row.reduce(
            (size, value) => size + 2 * value.length + 5,
            2
          );
          if (
            batch.length &&
            (batch.length >= batchRowLimit ||
              batchChars + rowChars > MAX_BATCH_CHARS)
          ) {
            await writeBatch(columns, batch);
            batch = [];
            batchChars = 0;
          }
          batch.push(row);
          batchChars += rowChars;
        }
        if (batch.length) await writeBatch(columns, batch);
      },
      { signal }
    );
  } catch (error) {
    if (error.code === 'CSV_MAX_RECORD_SIZE') {
      throw new Error('One record exceeds the 8 MiB record limit.');
    }
    if (typeof error.code === 'string' && error.code.startsWith('CSV_')) {
      // Parser diagnostics can include source data. Return only the location.
      throw new Error(
        `Invalid delimited text near line ${
          error.lines ?? 1
        }. Check the delimiter, quotes, and field count.`
      );
    }
    throw error;
  }

  if (!rowCount) throw new Error('The file has no data rows.');
  const summary = { rowCount, columnCount: columns.length };
  return writeBatch
    ? summary
    : { ...summary, columns: columns.slice(0, 12), rows: previewRows };
}

export class ImportTablePermissionError extends Error {
  constructor(cause) {
    super(
      'DDL Admin access is required to import data into a new table. Contact your administrator for access.',
      { cause }
    );
  }
}

export function createImportTableWriter(execute, schema, table) {
  const target = `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
  let insert;
  return async (columns, rows) => {
    if (!insert) {
      const names = columns.map(quoteIdentifier);
      const definitions = names.map((name) => `${name} nvarchar(max) NOT NULL`);
      try {
        await execute(`CREATE TABLE ${target} (${definitions.join(', ')});`);
      } catch (error) {
        // Windows ODBC uses code; the SQL Server TCP driver uses number.
        const number = error.number ?? error.code;
        // 262: CREATE TABLE denied. 2760: target schema missing or inaccessible.
        if (number === 262 || (number === 2760 && schema === 'dbo')) {
          throw new ImportTablePermissionError(error);
        }
        throw error;
      }
      insert = `INSERT INTO ${target} (${names.join(', ')}) VALUES\n`;
    }
    const values = rows.map((row) => `(${row.map(unicodeLiteral).join(', ')})`);
    await execute(`${insert}${values.join(',\n')};`);
  };
}
