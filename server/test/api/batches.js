/* eslint-disable no-await-in-loop */
import assert from 'assert';

import bytes from 'bytes';
import fs from 'fs';
import util from 'util';
import path from 'path';
import TestUtils from '../utils.js';
import { captureCsvRows, capturedResultPath } from '../../lib/csv-capture.js';
const access = util.promisify(fs.access);

const query1 = `SELECT 1 AS id, 'blue' AS color`;
const query2 = `SELECT 1 AS id, 'blue' AS color UNION ALL SELECT 2 AS id, 'red' AS color ORDER BY id`;

const queryText = `${query1};${query2}`;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('api/batches', function () {
  /**
   * @type {TestUtils}
   */
  let utils;
  let query;
  let connection;
  let batch;
  let batchWithoutQueryId;
  let statement1;
  let statement2;

  async function createBatchToCompletion(data) {
    let batch = await utils.post('admin', `/api/batches`, data);
    while (batch.status !== 'finished' && batch.status !== 'error') {
      await wait(25);
      batch = await utils.get('admin', `/api/batches/${batch.id}`);
    }
    return batch;
  }

  before(async function () {
    utils = new TestUtils({
      queryResultMaxRows: 3,
      queryHistoryRetentionTimeInDays: 0,
      queryResultStore: 'file',
    });
    await utils.init(true);

    connection = await utils.post('admin', '/api/connections', {
      name: 'test connection',
      driver: 'sqlite',
      data: {
        filename: './test/fixtures/sales.sqlite',
      },
    });

    query = await utils.post('admin', '/api/queries', {
      name: 'test query',
      tags: ['test'],
      connectionId: connection.id,
      queryText,
    });
  });

  it('Creates batch', async function () {
    batch = await utils.post('admin', `/api/batches`, {
      connectionId: connection.id,
      queryId: query.id,
      batchText: queryText,
      selectedText: queryText,
    });
    assert(batch.id);
    assert.equal(batch.statements.length, 2);
    assert.equal(batch.status, 'started');
  });

  it('reads, exports and removes additional result grids without changing the first result API', async function () {
    const multi = await utils.models.batches.create({
      userId: utils.users.admin.id,
      connectionId: connection.id,
      batchText: 'SELECT 1',
    });
    const { id } = multi.statements[0];
    await utils.models.statements.updateFinished(
      id,
      {
        rows: [{ First: 1 }],
        columns: [{ name: 'First' }],
        additionalResults: [
          { rows: [{ Second: 'two' }], columns: [{ name: 'Second' }] },
          { rows: [], columns: [{ name: 'Empty' }] },
        ],
      },
      new Date(),
      1
    );
    const statement = await utils.get('admin', `/api/statements/${id}`);
    assert.deepStrictEqual(
      statement.additionalResults.map((result) => result.rowCount),
      [1, 0]
    );
    assert.deepStrictEqual(
      await utils.get('admin', `/api/statements/${id}/results`),
      [[1]]
    );
    assert.deepStrictEqual(
      await utils.get('admin', `/api/statements/${id}/results?resultSet=1`),
      [['two']]
    );
    assert.deepStrictEqual(
      await utils.get('admin', `/api/statements/${id}/results?resultSet=2`),
      []
    );
    await utils.get('admin', `/api/statements/${id}/results?resultSet=3`, 404);
    await utils.get('editor', `/api/statements/${id}/results?resultSet=1`, 403);
    assert.deepStrictEqual(
      await utils.get('admin', `/statement-results/${id}.json?resultSet=1`),
      [{ Second: 'two' }]
    );
    const rawUrl = `/statement-results/${id}.ndjson?resultSet=1`;
    const preview = await utils.getResponse('admin', rawUrl);
    assert.deepStrictEqual(
      preview.text.trimEnd().split('\n').map(JSON.parse).slice(1),
      [['two']]
    );
    await utils.getResponse('admin', rawUrl + '&captured=1', 404);
    const capture = captureCsvRows(utils.config, id, 1000);
    capture.startResult(true);
    capture.addRow([1]);
    capture.startResult(true);
    for (let index = 0; index < 1002; index++) {
      capture.addRow([index === 0 ? "O'Brien" : index]);
    }
    capture.finish();
    const raw = await utils.getResponse('admin', rawUrl + '&captured=1');
    const [header, ...rawRows] = raw.text.trimEnd().split('\n').map(JSON.parse);
    assert.equal(header.columns[0].name, 'Second');
    assert.equal(rawRows.length, 1000);
    assert.deepStrictEqual(rawRows[0], ["O'Brien"]);
    assert.deepStrictEqual(rawRows[999], [999]);
    await utils.getResponse('editor', rawUrl, 403);
    const excelUrl = `/statement-results/${id}.xlsx?resultSet=1`;
    const excel = await utils.getResponse('admin', excelUrl);
    assert.match(excel.headers['content-disposition'], /\.xlsx"/);
    await utils.getResponse('editor', excelUrl, 403);
    const csvUrl = `/statement-results/${id}.csv?resultSet=1&captured=1&qualifier=%27`;
    const csv = await utils.getResponse('admin', csvUrl);
    const lines = csv.text.split('\r\n');
    assert.equal(lines.length, 1001);
    assert.equal(lines[0], "'Second'");
    assert.equal(lines[1], "'O''Brien'");
    assert.equal(lines[1000], "'999'");
    await utils.getResponse('editor', csvUrl, 403);
    await utils.getResponse(
      'admin',
      `/statement-results/${id}.csv?delimiter=%0A`,
      400
    );
    await fs.promises.appendFile(
      capturedResultPath(utils.config, id, 1),
      '[1]\n'.repeat(499_001)
    );
    const overLimit = await utils.getResponse('admin', excelUrl, 422);
    assert.match(overLimit.body.title, /500,000 rows/);
    assert.equal(overLimit.headers['content-disposition'], undefined);
    const resultPath = path.join(
      utils.config.get('dbPath'),
      statement.additionalResults[0].resultsPath
    );
    await access(resultPath);
    await utils.models.statements.removeById(id);
    await assert.rejects(access(resultPath), { code: 'ENOENT' });
    await assert.rejects(access(capturedResultPath(utils.config, id, 1)), {
      code: 'ENOENT',
    });
    await utils.sequelizeDb.Batches.destroy({ where: { id: multi.id } });
  });

  it('creates batch without query id', async function () {
    batchWithoutQueryId = await utils.post('admin', `/api/batches`, {
      connectionId: connection.id,
      batchText: queryText,
      selectedText: queryText,
    });
    assert(batchWithoutQueryId.id);
  });

  it('gets list for query id including statements', async function () {
    const batches = await utils.get(
      'admin',
      `/api/batches?queryId=${query.id}&includeStatements=true`
    );
    const foundBatch = batches.find((b) => b.id === batch.id);
    assert.strictEqual(foundBatch.statements.length, 2);
  });

  it('gets list for query id without statements', async function () {
    const batches = await utils.get(
      'admin',
      `/api/batches?queryId=${query.id}&includeStatements=false`
    );
    const foundBatch = batches.find((b) => b.id === batch.id);
    assert(!foundBatch.statements);
  });

  it('gets list for no queryId including statements', async function () {
    const batches = await utils.get(
      'admin',
      `/api/batches?queryId=null&includeStatements=true`
    );
    const foundBatch = batches.find((b) => b.id === batchWithoutQueryId.id);
    assert.strictEqual(foundBatch.statements.length, 2);
  });

  it('gets list for no query id without statements', async function () {
    const batches = await utils.get(
      'admin',
      `/api/batches?queryId=null&includeStatements=false`
    );
    const foundBatch = batches.find((b) => b.id === batchWithoutQueryId.id);
    assert(!foundBatch.statements);
  });

  it('GETs finished result', async function () {
    batch = await utils.get('admin', `/api/batches/${batch.id}`);
    while (batch.status !== 'finished' && batch.status !== 'errored') {
      await wait(50);
      batch = await utils.get('admin', `/api/batches/${batch.id}`);
    }
    assert.equal(batch.status, 'finished');
    assert(batch.startTime);
    assert(batch.stopTime);
    assert(batch.durationMs > 0);

    const statements = await utils.get(
      'admin',
      `/api/batches/${batch.id}/statements`
    );
    assert.equal(statements.length, 2);

    statement1 = statements[0];
    assert.equal(statement1.sequence, 1);
    assert.equal(statement1.statementText, query1);
    assert.equal(statement1.batchId, batch.id);
    assert.equal(statement1.status, 'finished');
    assert.equal(statement1.rowCount, 1);
    assert(statement1.startTime);
    assert(statement1.stopTime);
    assert(statement1.durationMs > 0);
    assert(statement1.resultsPath.indexOf(statement1.id));
    assert(statement1.resultsPath.includes('results'));

    statement2 = statements[1];
    assert.equal(statement2.sequence, 2);
    assert.equal(statement2.statementText, query2);
    assert.equal(statement2.batchId, batch.id);
    assert.equal(statement2.status, 'finished');
    assert.equal(statement2.rowCount, 2);

    assert(Array.isArray(statement2.columns), 'statement.columns is an array');

    let column = statement2.columns[0];
    assert.equal(column.name, 'id');
    assert.equal(column.datatype, 'number');

    column = statement2.columns[1];
    assert.equal(column.name, 'color');
    assert.equal(column.datatype, 'string');
  });

  it('Gets statement from api', async function () {
    statement1 = await utils.get('admin', `/api/statements/${statement1.id}`);
    assert.equal(statement1.sequence, 1);
    assert.equal(statement1.statementText, query1);
    assert.equal(statement1.batchId, batch.id);
    assert.equal(statement1.status, 'finished');
    assert.equal(statement1.rowCount, 1);
    assert(statement1.resultsPath.indexOf(statement1.id));
    assert(statement1.resultsPath.includes('results'));
  });

  it('Gets statement result', async function () {
    const result1 = await utils.get(
      'admin',
      `/api/statements/${statement1.id}/results`
    );
    assert.deepEqual(result1, [[1, 'blue']]);

    const result2 = await utils.get(
      'admin',
      `/api/statements/${statement2.id}/results`
    );
    assert.deepEqual(result2, [
      [1, 'blue'],
      [2, 'red'],
    ]);

    // Test downloads
    let res = await utils.getResponse(
      'admin',
      `/statement-results/${statement1.id}.csv`,
      200
    );
    assert.equal(res.type, 'text/csv');
    assert.equal(res.text, 'id,color\r\n1,blue');

    res = await utils.getResponse(
      'admin',
      `/statement-results/${statement1.id}.json`,
      200
    );
    assert.equal(res.type, 'application/json');
    assert.equal(res.text, '[{"id":1,"color":"blue"}]');

    res = await utils.getResponse(
      'admin',
      `/statement-results/${statement1.id}.xlsx`,
      200
    );
    assert.equal(
      res.type,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    // For xlsx, we'll assume generated file is as expected
  });

  it('Only batch creator can view batch', async function () {
    const adminBatches = await utils.get('admin', `/api/batches`);
    assert.equal(adminBatches.length, 2);
    const editorBatches = await utils.get('editor', `/api/batches`);
    assert.equal(editorBatches.length, 0);
    await utils.get('editor', `/api/batches/${batch.id}`, 403);
    await utils.get('editor', `/api/batches/${batch.id}/statements`, 403);
    await utils.get('editor', `/api/statements/${statement1.id}`, 403);
    await utils.get('editor', `/api/statements/${statement1.id}/results`, 403);
  });

  it('Handles query error', async function () {
    let b = await createBatchToCompletion({
      connectionId: connection.id,
      batchText: `SELECT * FROM; SELECT 1 AS id`,
    });
    assert.equal(b.status, 'error');
    assert.equal(b.statements[0].status, 'error');
    assert.equal(b.statements[0].rowCount, null, 'no rowCount');
    assert.equal(b.statements[0].resultsPath, null, 'no resultpath');
    assert(b.statements[0].startTime, 'has startTime');
    assert(b.statements[0].stopTime, 'has stopTime');
    assert.deepEqual(b.statements[0].error, {
      title: 'SQLITE_ERROR: incomplete input',
    });

    await utils.get(
      'admin',
      `/api/statements/${b.statements[0].id}/results`,
      404
    );

    assert.equal(b.statements[1].status, 'cancelled');
    assert.equal(b.statements[1].rowCount, null, 'no rowCount');
    assert.equal(b.statements[1].resultsPath, null, 'no resultpath');
    assert.equal(b.statements[1].startTime, null, 'no startTime');
    assert.equal(b.statements[1].stopTime, null, 'no stopTime');

    await utils.get(
      'admin',
      `/api/statements/${b.statements[1].id}/results`,
      404
    );
  });

  it('statement without rows does not create file', async function () {
    const b = await createBatchToCompletion({
      connectionId: connection.id,
      batchText: `SELECT 1 AS id WHERE 1 = 0`,
    });
    assert.equal(b.statements[0].resultsPath, null);
  });

  it('executes and audits selected SQL with statement timing, only visible to admins', async function () {
    const b = await createBatchToCompletion({
      connectionId: connection.id,
      batchText: `SELECT 1 AS id; SELECT 2 AS id;`,
      selectedText: `SELECT 2 AS id;`,
    });
    assert(b.id);
    assert.equal(b.statements.length, 1);
    assert.equal(b.statements[0].statementText, 'SELECT 2 AS id');
    await utils.get('editor', '/api/audit-events', 403);
    const { entries } = await utils.get('admin', '/api/audit-events');
    const entry = entries.find((item) => item.batchId === b.id);
    assert.equal(entry.action, 'run_selection');
    assert.equal(entry.status, 'finished');
    assert(entry.startedAt);
    assert(entry.durationMs >= 0);
    assert.equal(entry.sqlText, undefined);
    const details = await utils.get('admin', `/api/audit-events/${entry.id}`);
    assert.equal(details.sqlText, 'SELECT 2 AS id;');
    assert.equal(details.statements.length, 1);
    assert(details.statements[0].startTime);
    assert(details.statements[0].durationMs >= 0);
  });

  it('incomplete is captured', async function () {
    const b1 = await createBatchToCompletion({
      connectionId: connection.id,
      batchText: `SELECT 1 AS id UNION SELECT 2 AS id UNION SELECT 3 AS id UNION SELECT 4 AS id;`,
    });
    assert.equal(b1.statements[0].incomplete, true);
    assert.equal(b1.statements[0].rowCount, 3);
  });

  it('removing batch statement removes file', async function () {
    const b1 = await createBatchToCompletion({
      connectionId: connection.id,
      batchText: `SELECT 1 AS id UNION SELECT 2 AS id UNION SELECT 3 AS id UNION SELECT 4 AS id;`,
    });

    const statement = b1.statements[0];
    const dbPath = utils.config.get('dbPath');

    let exists = true;
    const fullPath = path.join(dbPath, statement.resultsPath);
    try {
      await access(fullPath);
    } catch (error) {
      exists = false;
    }
    assert(exists);

    await utils.models.statements.removeById(statement.id);

    try {
      await access(fullPath);
    } catch (error) {
      exists = false;
    }

    assert(!exists);
  });

  it('is removed on history cleanup', async function () {
    const b1 = await createBatchToCompletion({
      connectionId: connection.id,
      batchText: `SELECT 1 AS id UNION SELECT 2 AS id UNION SELECT 3 AS id UNION SELECT 4 AS id;`,
    });

    const statement = b1.statements[0];
    const dbPath = utils.config.get('dbPath');

    let exists = true;
    const fullPath = path.join(dbPath, statement.resultsPath);
    try {
      await access(fullPath);
    } catch (error) {
      exists = false;
    }
    assert(exists);

    // Ensure at least full second has passed for MySQL test (lacks subsecond data)
    await wait(1100);

    await utils.models.statements.removeOldEntries();

    try {
      await access(fullPath);
    } catch (error) {
      exists = false;
    }

    assert(!exists);
  });

  it('returns 413 on large payload', async function () {
    const singleQuery = `SELECT 1 AS id UNION SELECT 2 AS id UNION SELECT 3 AS id UNION SELECT 4 AS id;`;
    const bodyLimit = utils.config.get('bodyLimit');
    const maxPayload = bytes.parse(bodyLimit);
    // assuming UTF-8: one byte per ASCII char
    const numberOfQueries = maxPayload / singleQuery.length;
    let massiveQuery = ``;
    for (let i = 0; i < numberOfQueries; ++i) {
      massiveQuery = massiveQuery.concat(singleQuery);
    }
    await utils.post(
      'admin',
      `/api/batches`,
      {
        connectionId: connection.id,
        batchText: massiveQuery,
      },
      413
    );
  });

  it('creates batch, tries to cancel it, and receives 400 when unsupported', async function () {
    batch = await utils.post('admin', `/api/batches`, {
      connectionId: connection.id,
      batchText: queryText,
      selectedText: queryText,
    });
    assert(batch.id);
    const response = await utils.put(
      'admin',
      `/api/batches/${batch.id}/cancel`,
      {
        connectionId: connection.id,
      },
      400
    );
    assert(response);
  });
});
