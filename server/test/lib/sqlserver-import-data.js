import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  createImportTableWriter,
  readDelimitedData,
} from '../../drivers/sqlserver/import-data.js';

function input(text) {
  return Readable.from([Buffer.from(text)]);
}

describe('SQL Server streaming imports', function () {
  it('preserves UTF-8, quotes, and CRLF across upload chunks', async function () {
    const bytes = Buffer.from(
      '\uFEFFId,Text,Other\r\n001,"first\r\nsecond, ""東京""",\r\n'
    );
    const chunks = Array.from(bytes, (byte) => Buffer.from([byte]));
    const result = await readDelimitedData(Readable.from(chunks), {
      header: true,
    });
    assert.deepEqual(result, {
      rowCount: 1,
      columnCount: 3,
      columns: ['Id', 'Text', 'Other'],
      rows: [['001', 'first\r\nsecond, "東京"', '']],
    });
  });

  it('accepts UTF-16 and treats plain text lines verbatim', async function () {
    const bytes = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('01\t東京\r\n02\tother\r\n', 'utf16le'),
    ]);
    const chunks = [
      bytes.subarray(0, 1),
      bytes.subarray(1, 7),
      bytes.subarray(7),
    ];
    const tsv = await readDelimitedData(Readable.from(chunks), {
      delimiter: '\t',
      header: false,
    });
    assert.deepEqual(tsv.rows, [
      ['01', '東京'],
      ['02', 'other'],
    ]);
    const lines = await readDelimitedData(
      input('notes, " as written\r\nnext\r\n'),
      {
        delimiter: 'line',
        header: false,
      }
    );
    assert.deepEqual(lines.rows, [['notes, " as written'], ['next']]);
  });

  it('detects delimiters using the selected qualifier and unescapes both previewed and imported rows', async function () {
    const text =
      "'Id';'Description'\r\n'001';'O''Brien; first\r\nsecond'\r\n'002';'several,commas,here'\r\n";
    const options = { qualifier: "'" };
    const preview = await readDelimitedData(input(text), options);
    assert.deepEqual(preview.columns, ['Id', 'Description']);
    assert.deepEqual(preview.rows, [
      ['001', "O'Brien; first\r\nsecond"],
      ['002', 'several,commas,here'],
    ]);
    const written = [];
    await readDelimitedData(input(text), options, async (columns, rows) => {
      assert.deepEqual(columns, preview.columns);
      written.push(...rows);
    });
    assert.deepEqual(written, preview.rows);
  });

  it('leaves quotes literal when the qualifier is None and rejects unsupported qualifiers', async function () {
    const text = 'Id;Description\n1;"literal\n2;O\'Brien\n';
    const result = await readDelimitedData(input(text), { qualifier: 'none' });
    assert.deepEqual(result.rows, [
      ['1', '"literal'],
      ['2', "O'Brien"],
    ]);
    await assert.rejects(
      () => readDelimitedData(input(text), { qualifier: 'invalid' }),
      /Choose a supported text qualifier/
    );
  });

  it('rejects malformed rows and disambiguates duplicate headers', async function () {
    await assert.rejects(
      () => readDelimitedData(input('a,b\n1\n'), { delimiter: ',' }),
      /Invalid delimited text/
    );
    await assert.rejects(
      () => readDelimitedData(input('a,b\n1,"incomplete'), { delimiter: ',' }),
      /Invalid delimited text/
    );
    const result = await readDelimitedData(input('Code,code,\n1,2,3'), {
      delimiter: ',',
    });
    assert.deepEqual(result.columns, ['Code', 'code_2', 'Column_3']);
  });

  it('preserves SQL Server errors with numeric codes from the table writer', async function () {
    const sqlError = Object.assign(new Error('Table already exists'), {
      code: 2714,
    });
    const write = createImportTableWriter(
      async () => {
        throw sqlError;
      },
      'dbo',
      'Imported'
    );
    await assert.rejects(
      () =>
        readDelimitedData(input('Id,Name\n1,Ada\n'), { delimiter: ',' }, write),
      (error) => error === sqlError
    );
  });

  it('handles more than 100,000 rows in a bounded number of rows per batch', async function () {
    const statements = [];
    const write = createImportTableWriter(
      async (sql) => statements.push(sql),
      'dbo',
      'notes]here'
    );
    const line = Buffer.from("O'Brien,0002\n".repeat(1000));
    async function* generated() {
      yield Buffer.from('name],value\n');
      for (let index = 0; index < 101; index++) yield line;
    }
    const result = await readDelimitedData(
      Readable.from(generated()),
      { delimiter: ',' },
      write
    );
    assert.deepEqual(result, { rowCount: 101000, columnCount: 2 });
    assert.equal(statements.length, 102);
    assert.match(statements[0], /CREATE TABLE \[dbo\]\.\[notes\]\]here\]/);
    assert.match(statements[0], /\[name\]\]\] nvarchar\(max\)/);
    assert.match(statements[1], /N'O''Brien', N'0002'/);
    assert.equal(statements[1].split('\n').length, 1001);
  });

  it('groups wide records without exceeding the bounded batch size', async function () {
    const row = 'x'.repeat(32766);
    const batchSizes = [];
    async function* generated() {
      for (let index = 0; index < 130; index++) yield Buffer.from(row + '\n');
    }
    const result = await readDelimitedData(
      Readable.from(generated()),
      { delimiter: 'line', header: false },
      async (_columns, rows) => batchSizes.push(rows.length)
    );
    assert.equal(result.rowCount, 130);
    assert.deepEqual(batchSizes, [63, 63, 4]);
  });
});
