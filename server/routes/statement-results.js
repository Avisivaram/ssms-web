import '../typedefs.js';
import papa from 'papaparse';
import xlsx from 'node-xlsx';
import mustBeAuthenticated from '../middleware/must-be-authenticated.js';
import wrap from '../lib/wrap.js';
import moment from 'moment';
import sanitize from 'sanitize-filename';
import express from 'express';
import packageJson from '../server-package-json.cjs';
import { open } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { capturedResultPath, MAX_EXCEL_ROWS } from '../lib/csv-capture.js';
const router = express.Router();

const FORMATS = ['csv', 'json', 'xlsx', 'ndjson'];
const DELIMITERS = [',', '\t', ';', '|'];
const QUALIFIERS = ['auto', '"', "'"];
const EXCEL_LIMIT_MESSAGE =
  'Excel downloads are limited to 500,000 rows per result set. Filter the query or download CSV.';
const MAX_EXCEL_CELL_LENGTH = 32_767;
const MAX_EXCEL_SHEET_ROWS = 1_048_576;

const renderValue = (input, column) => {
  if (input === null || input === undefined) {
    return null;
  } else if (input === true || input === false) {
    return input;
  } else if (column.datatype === 'datetime' && typeof input === 'string') {
    // Remove the letters from ISO string and present as is
    return input.replace('T', ' ').replace('Z', '');
  } else if (column.datatype === 'date' && typeof input === 'string') {
    // Formats ISO string to YYYY-MM-DD
    return input.substring(0, 10);
  } else if (typeof input === 'object') {
    return JSON.stringify(input, null, 2);
  } else {
    return input;
  }
};

async function* capturedCsv(file, columns, options) {
  const input = file.createReadStream();
  const records = createInterface({ input, crlfDelay: Infinity });
  try {
    let chunk = papa.unparse([columns.map(({ name }) => name)], options);
    for await (const line of records) {
      const row = JSON.parse(line);
      chunk +=
        '\r\n' +
        papa.unparse(
          [columns.map((column, index) => renderValue(row[index], column))],
          options
        );
      if (chunk.length >= 64 * 1024) {
        yield chunk;
        chunk = '';
      }
    }
    if (chunk) yield chunk;
  } finally {
    records.close();
    input.destroy();
  }
}

async function* exportRows(columns, file, rows) {
  yield JSON.stringify({ columns }) + '\n';
  if (file) {
    yield* file.createReadStream();
    return;
  }
  for (const row of rows) {
    yield JSON.stringify(row) + '\n';
  }
}

async function readExcelCapture(file) {
  const input = file.createReadStream();
  const records = createInterface({
    input,
    crlfDelay: Infinity,
  });
  const rows = [];
  try {
    for await (const line of records) {
      if (rows.length === MAX_EXCEL_ROWS) return null;
      rows.push(JSON.parse(line));
    }
    return rows;
  } finally {
    records.close();
    input.destroy();
  }
}

// Avoid splitting a UTF-16 surrogate pair between worksheet cells.
function excelTextEnd(text, end) {
  const code = text.charCodeAt(end - 1);
  return end < text.length && code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

function buildExcel(columns, rows) {
  const data = [columns.map(({ name }) => name)];
  const sheets = [{ name: 'query-results', data }];
  let longValues = 0;
  let overflow;
  for (const row of rows) {
    const sheetRow = data.length + 1;
    data.push(
      columns.map((column, index) => {
        const value = renderValue(row[index], column);
        if (
          typeof value !== 'string' ||
          value.length <= MAX_EXCEL_CELL_LENGTH
        ) {
          return value;
        }
        longValues++;
        for (let start = 0, part = 1; start < value.length; part++) {
          if (!overflow || overflow.length === MAX_EXCEL_SHEET_ROWS) {
            overflow = [['Result sheet row', 'Column number', 'Part', 'Text']];
            sheets.push({
              name:
                sheets.length === 1
                  ? 'Long values'
                  : `Long values ${sheets.length}`,
              data: overflow,
            });
          }
          const end = excelTextEnd(
            value,
            Math.min(start + MAX_EXCEL_CELL_LENGTH, value.length)
          );
          overflow.push([sheetRow, index + 1, part, value.slice(start, end)]);
          start = end;
        }
        return (
          value.slice(0, excelTextEnd(value, MAX_EXCEL_CELL_LENGTH - 1)) + '…'
        );
      })
    );
  }
  return { workbook: xlsx.build(sheets), longValues };
}

/**
 * NOTE: This is not an `/api/` route, so the responses here are not JSON
 *
 * @param {Req} req
 * @param {Res} res
 */
async function handleDownload(req, res) {
  const { models, user, config, params } = req;
  const { statementId, format } = params;

  if (!FORMATS.includes(format)) {
    return res.status(400).send(`Format must be one of ${FORMATS.join(', ')}`);
  }

  // Despite config setting being for csv, it is used for all formats
  if (!config.get('allowCsvDownload')) {
    return res.sendStatus(403);
  }

  const statement = await models.statements.findOneById(statementId);
  if (!statement) {
    return res.sendStatus(404);
  }

  // Get batch to ensure user has access to this data
  const batch = await models.batches.findOneById(statement.batchId);

  if (!batch) {
    return res.sendStatus(404);
  }

  if (batch.userId !== user.id) {
    return res.sendStatus(403);
  }

  const index = Number(req.query.resultSet ?? 0);
  if (
    statement.status !== 'finished' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > (statement.additionalResults?.length ?? 0)
  ) {
    return res.sendStatus(404);
  }
  const result =
    index === 0 ? statement : statement.additionalResults[index - 1];
  const { columns, rowCount, incomplete } = result;
  const columnNames = columns.map((col) => col.name);
  const rawExcel = format === 'ndjson' && req.query.export === 'excel';
  const excel = format === 'xlsx' || rawExcel;

  const name =
    (batch.name || `${packageJson.name} Query Results`) +
    (index > 0 ? ` - Result ${index + 1}` : '');
  const simpleDate = moment().format('YYYY-MM-DD');
  const filename = encodeURIComponent(
    sanitize(
      `${name} ${simpleDate}.${
        excel ? 'xlsx' : format === 'ndjson' ? 'csv' : format
      }`
    )
  );
  let csvOptions;
  let file;
  if (format === 'csv') {
    const { delimiter = ',', qualifier = 'auto' } = req.query;
    if (!DELIMITERS.includes(delimiter) || !QUALIFIERS.includes(qualifier)) {
      return res.status(400).send('Invalid CSV delimiter or text qualifier.');
    }
    const quoteChar = qualifier === 'auto' ? '"' : qualifier;
    csvOptions = {
      delimiter,
      quoteChar,
      escapeChar: quoteChar,
      quotes: qualifier !== 'auto',
    };
  }
  if (format === 'csv' || format === 'ndjson' || format === 'xlsx') {
    const excelCapture = excel && req.query.captured === 'excel';
    try {
      file = await open(
        capturedResultPath(config, statement.id, index, excelCapture),
        'r'
      );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      if (req.query.captured === '1' || excelCapture)
        return res.sendStatus(404);
    }
  }
  if (excel) {
    if (!file && rowCount > MAX_EXCEL_ROWS) {
      return res.status(422).json({ title: EXCEL_LIMIT_MESSAGE });
    }
    if (!file && incomplete) {
      return res.status(422).json({
        title:
          'This result is a truncated preview. Use Run and download Excel to export the full result.',
      });
    }
  }
  if (format === 'xlsx') {
    let rows;
    try {
      rows = file
        ? await readExcelCapture(file)
        : await models.statements.getStatementResults(statementId, index);
    } finally {
      await file?.close();
    }
    if (!rows || rows.length > MAX_EXCEL_ROWS) {
      return res.status(422).json({ title: EXCEL_LIMIT_MESSAGE });
    }
    const { workbook, longValues } = buildExcel(columns, rows);
    if (longValues)
      res.setHeader('X-SSMS-Excel-Long-Values', String(longValues));
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="' + filename + '"'
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    return res.send(workbook);
  }
  res.setHeader(
    'Content-disposition',
    'attachment; filename="' + filename + '"'
  );
  res.setHeader('Cache-Control', 'no-store');
  if (format === 'ndjson') {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    try {
      const rows = file
        ? undefined
        : await models.statements.getStatementResults(statementId, index);
      await pipeline(exportRows(columns, file, rows), res);
    } catch (error) {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    } finally {
      await file?.close();
    }
    return;
  }
  if (file) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    try {
      await pipeline(capturedCsv(file, columns, csvOptions), res);
    } catch (error) {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    } finally {
      await file.close();
    }
    return;
  }
  const rows = await models.statements.getStatementResults(statementId, index);

  // Convert row data to formats for exports
  // Currently this JSON stringifies objects and arrays,
  // and strips the T and Z from JSON stringified date strings
  // TODO - for xlsx export, we should see if possible to get values formatted correctly in file
  // For example, sending a date object doesn't make it a date cell
  // Unsure if node-xlsx (https://www.npmjs.com/package/node-xlsx) supports this.
  // May need to use xlsx package directly (https://www.npmjs.com/package/xlsx)
  const rowsForExport = rows.map((row) => {
    const convertedRow = columns.map((col, index) =>
      renderValue(row[index], col)
    );
    return convertedRow;
  });

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv');
    const csvData = papa.unparse(
      [columnNames].concat(rowsForExport),
      csvOptions
    );
    return res.send(csvData);
  }

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json');
    const arrOfObj = rows.map((row) =>
      Object.fromEntries(columnNames.map((name, index) => [name, row[index]]))
    );
    return res.send(JSON.stringify(arrOfObj));
  }

  // Shouldn't happen
  return res.sendStatus(400);
}

router.get(
  '/statement-results/:statementId.:format',
  mustBeAuthenticated,
  wrap(handleDownload)
);

export default router;
