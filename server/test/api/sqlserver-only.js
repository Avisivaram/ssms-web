import assert from 'assert';
import { setTimeout } from 'node:timers/promises';
import xlsx from 'node-xlsx';
import request from 'supertest';
import drivers from '../../drivers/index.js';
import ConnectionClient from '../../lib/connection-client.js';
import DatabaseSessionLostError from '../../lib/database-session-lost-error.js';
import TestUtils from '../utils.js';

describe('SQL Server-only mode', function () {
  const utils = new TestUtils({ sqlServerOnly: true });

  before(function () {
    return utils.init(true);
  });

  it('offers catalog databases as editor targets without exposing them to editors without access', async function () {
    const base = await utils.post('admin', '/api/connections', {
      name: 'Catalog target test',
      driver: 'sqlserver',
      data: { host: 'localhost', database: 'master' },
    });
    const getDatabaseCatalog = ConnectionClient.prototype.getDatabaseCatalog;
    ConnectionClient.prototype.getDatabaseCatalog = async function () {
      return {
        databases: this.connection.id === base.id ? ['master', 'Sales'] : [],
      };
    };
    const client = new ConnectionClient(
      await utils.models.connections.findOneById(base.id),
      utils.users.admin
    );
    let currentDatabase = 'master';
    client.client = {
      async runQuery(sql) {
        if (sql === 'USE [Sales]') currentDatabase = 'Sales';
        if (sql === 'USE [Missing]') throw new Error('Database does not exist');
        return { rows: [{ current_database: currentDatabase }] };
      },
      async disconnect() {},
    };
    const clients = utils.models.connectionClients;
    clients.connectionClients.push(client);
    const run = async (connectionId, batchText) => {
      let batch = await utils.post('admin', '/api/batches', {
        connectionId,
        connectionClientId: client.id,
        batchText,
      });
      for (let i = 0; i < 20 && batch.status === 'started'; i++) {
        // eslint-disable-next-line no-await-in-loop
        batch = await utils.get('admin', `/api/batches/${batch.id}`);
      }
      return batch;
    };
    try {
      const targets = await utils.get('admin', '/api/connections?editor=1');
      assert.strictEqual(targets.find(({ id }) => id === base.id).name, 'master');
      const sales = targets.find(({ name }) => name === 'Sales');
      assert.ok(sales);
      const resolved = await utils.models.getQueryConnection(
        sales.id,
        utils.users.admin
      );
      assert.strictEqual(resolved.database, 'Sales');
      assert.strictEqual(resolved.host, 'localhost');
      assert.strictEqual(
        await utils.models.getQueryConnection(sales.id, utils.users.editor),
        undefined
      );
      const saved = await utils.get('admin', '/api/connections');
      assert.ok(!saved.some(({ id }) => id === sales.id));
      const changed = await run(base.id, 'USE [Sales];');
      assert.strictEqual(changed.status, 'finished');
      assert.strictEqual(changed.selectedConnectionId, sales.id);
      assert.strictEqual(clients.getOneById(client.id), client);
      const unchanged = await run(sales.id, 'USE [Missing];');
      assert.strictEqual(unchanged.status, 'error');
      assert.strictEqual(unchanged.selectedConnectionId, null);
      assert.strictEqual(client.connection.id, sales.id);
    } finally {
      ConnectionClient.prototype.getDatabaseCatalog = getDatabaseCatalog;
      await clients.disconnectForId(client.id);
      await utils.models.connections.removeOneById(base.id);
    }
  });

  it('keeps SQL Server declarations and their references in a single request', async function () {
    const connection = await utils.post('admin', '/api/connections', {
      name: 'Batch splitting test',
      driver: 'sqlserver',
      data: { host: 'localhost' },
    });
    const selectedText =
      'DECLARE @total int = 40; SET @total += 2; SELECT @total AS Total;';
    const batch = {
      userId: utils.users.admin.id,
      connectionId: connection.id,
      batchText: `SELECT 0;\n${selectedText}`,
      selectedText,
    };
    const selected = await utils.models.batches.create(
      batch,
      'sqlserver-windows'
    );
    assert.deepStrictEqual(
      selected.statements.map(({ statementText }) => statementText),
      [selectedText]
    );

    const tableVariable =
      'DECLARE @items TABLE (id int); INSERT INTO @items VALUES (1); SELECT id FROM @items;';
    const full = await utils.models.batches.create(
      { ...batch, selectedText: '', batchText: tableVariable },
      'sqlserver'
    );
    assert.deepStrictEqual(
      full.statements.map(({ statementText }) => statementText),
      [tableVariable]
    );

    const independent = await utils.models.batches.create(
      {
        ...batch,
        selectedText: '',
        batchText: "SELECT 'DECLARE @text'; SELECT @@SPID;",
      },
      'sqlserver-windows'
    );
    assert.strictEqual(independent.statements.length, 2);
  });

  it('reports a failed SQL request and retires only its broken session', async function () {
    const { id: connectionId } = await utils.post('admin', '/api/connections', {
      name: 'Broken session test',
      driver: 'sqlserver',
      data: { host: 'localhost' },
    });
    const clients = utils.models.connectionClients;
    const user = utils.users.admin;
    const diagnostic = 'Function sequence error';
    let executions = 0;
    let disconnected = false;
    const client = {
      id: 'broken-odbc-session',
      user,
      connection: { id: connectionId },
      driver: {},
      isConnected: () => true,
      async runQuery() {
        executions += 1;
        throw new DatabaseSessionLostError(new Error(diagnostic));
      },
      async disconnect() {
        disconnected = true;
      },
    };
    const other = { ...client, id: 'other-odbc-session' };
    clients.connectionClients.push(client, other);
    try {
      let batch = await utils.post('admin', '/api/batches', {
        connectionId,
        connectionClientId: client.id,
        batchText: 'SELECT 1; SELECT 2;',
      });
      for (
        let attempt = 0;
        attempt < 20 && batch.status === 'started';
        attempt++
      ) {
        // eslint-disable-next-line no-await-in-loop
        batch = await utils.get('admin', `/api/batches/${batch.id}`);
      }
      assert.strictEqual(batch.status, 'error');
      assert.strictEqual(batch.databaseSessionEnded, true);
      assert.strictEqual(batch.statements[0].error.title, diagnostic);
      assert(
        batch.statements[0].messages.some((message) =>
          /next run/i.test(message)
        )
      );
      assert.strictEqual(executions, 1);
      assert.strictEqual(disconnected, true);
      assert.strictEqual(clients.getOneById(client.id), undefined);
      assert.strictEqual(clients.getOneById(other.id), other);
    } finally {
      await clients.disconnectForId(client.id);
      await clients.disconnectForId(other.id);
    }
  });

  it('lists only SQL Server drivers and hides existing connections to other databases', async function () {
    const app = await utils.get('admin', '/api/app');
    assert.strictEqual(app.config.sqlServerOnly, true);

    const drivers = await utils.get('admin', '/api/drivers');
    assert(drivers.some(({ id }) => id === 'sqlserver'));
    assert(
      drivers.every(({ id }) => ['sqlserver', 'sqlserver-windows'].includes(id))
    );

    const legacy = await utils.sequelizeDb.Connections.create({
      name: 'Legacy SQLite',
      driver: 'sqlite',
      data: utils.models.connections.cryptr.encrypt(
        JSON.stringify({ filename: 'legacy.sqlite' })
      ),
    });
    const connections = await utils.get('admin', '/api/connections');
    assert(!connections.some(({ id }) => id === legacy.id));
    await utils.get('admin', `/api/connections/${legacy.id}/schema`, 404);
  });

  it('runs once and exports the dedicated Excel capture, not the grid preview', async function () {
    const connection = await utils.post('admin', '/api/connections', {
      name: 'Excel export test',
      driver: 'sqlserver',
      data: { host: 'localhost' },
    });
    const driver = drivers.sqlserver;
    const originalRunQuery = driver.runQuery;
    let executions = 0;
    const longValue = 'a'.repeat(32_766) + '🌍' + 'remaining text';
    driver.runQuery = async (
      query,
      _connection,
      _onMessage,
      _signal,
      capture
    ) => {
      executions++;
      assert.strictEqual(query.trim(), 'SELECT 1 AS Value');
      capture.startResult(true);
      capture.addRow([1]);
      capture.addRow([longValue]);
      return { rows: [{ Value: 1 }], incomplete: true };
    };
    try {
      let batch = await utils.post('admin', '/api/batches', {
        connectionId: connection.id,
        batchText: 'SELECT 1 AS Value',
        downloadRows: 'excel',
      });
      for (
        let attempt = 0;
        attempt < 20 && batch.status === 'started';
        attempt++
      ) {
        // eslint-disable-next-line no-await-in-loop
        batch = await utils.get('admin', `/api/batches/${batch.id}`);
      }
      assert.strictEqual(batch.status, 'finished');
      const prefix = `/statement-results/${batch.statements[0].id}`;
      const raw = await utils.getResponse(
        'admin',
        prefix + '.ndjson?export=excel&captured=excel'
      );
      assert.match(raw.headers['content-type'], /application\/x-ndjson/);
      assert.match(raw.headers['content-disposition'], /\.xlsx"/);
      const [metadata, ...rows] = raw.text
        .trimEnd()
        .split('\n')
        .map(JSON.parse);
      assert.strictEqual(metadata.columns[0].name, 'Value');
      assert.deepStrictEqual(rows, [[1], [longValue]]);
      await utils.getResponse(
        'editor',
        prefix + '.ndjson?export=excel&captured=excel',
        403
      );
      const excel = await request(utils.app)
        .get(prefix + '.xlsx?captured=excel')
        .set('X-WEBAUTH-EMAIL', utils.users.admin.email)
        .responseType('blob')
        .expect(200);
      assert.match(excel.headers['content-disposition'], /\.xlsx"/);
      assert.strictEqual(excel.headers['x-ssms-excel-long-values'], '1');
      const [results, overflow] = xlsx.parse(excel.body);
      assert.strictEqual(results.data[2][0], 'a'.repeat(32_766) + '…');
      assert.strictEqual(overflow.name, 'Long values');
      assert.deepStrictEqual(
        overflow.data.slice(1).map((row) => row.slice(0, 3)),
        [
          [3, 1, 1],
          [3, 1, 2],
        ]
      );
      assert.strictEqual(
        overflow.data
          .slice(1)
          .map((row) => row[3])
          .join(''),
        longValue
      );
      const csv = await utils.getResponse('admin', prefix + '.csv');
      assert.strictEqual(csv.text, 'Value\r\n1');
      assert.strictEqual(executions, 1);
    } finally {
      driver.runQuery = originalRunQuery;
    }
  });

  it('cancels the owner’s active batch without altering completed statements or running queued SQL', async function () {
    const connection = await utils.post('admin', '/api/connections', {
      name: 'Cancellation test',
      driver: 'sqlserver',
      data: { host: 'localhost' },
    });
    const driver = drivers.sqlserver;
    const originalRunQuery = driver.runQuery;
    const executed = [];
    let markStarted;
    const started = new Promise((resolve) => {
      markStarted = resolve;
    });
    driver.runQuery = async (query, _connection, _onMessage, signal) => {
      executed.push(query.trim());
      if (executed.length === 1) {
        return { rows: [{ first: 1 }] };
      }
      markStarted();
      await setTimeout(10000, undefined, { signal }).catch(() => {
        signal.throwIfAborted();
      });
      return { rows: [] };
    };
    let batch;
    try {
      batch = await utils.post('admin', '/api/batches', {
        connectionId: connection.id,
        batchText: 'SELECT 1; SELECT 2; SELECT 3;',
      });
      const url = `/api/batches/${batch.id}`;
      await started;
      assert.strictEqual(batch.supportsCancellation, true);
      await utils.put('editor', `${url}/cancel`, {}, 403);
      await utils.put('admin', `${url}/cancel`, {});
      await utils.put('admin', `${url}/cancel`, {});
      for (
        let attempt = 0;
        attempt < 20 && batch.status === 'started';
        attempt++
      ) {
        // eslint-disable-next-line no-await-in-loop
        batch = await utils.get('admin', url);
      }
      assert.strictEqual(batch.status, 'cancelled');
      assert.deepStrictEqual(
        batch.statements.map(({ status }) => status),
        ['finished', 'cancelled', 'cancelled']
      );
      assert.deepStrictEqual(executed, ['SELECT 1', 'SELECT 2']);
    } finally {
      if (batch) {
        utils.models.batches.activeExecutions.get(batch.id)?.abort();
      }
      driver.runQuery = originalRunQuery;
    }
  });

  it('rejects creating, testing, and switching a connection to another driver', async function () {
    const connection = { name: 'Non SQL Server', driver: 'sqlite' };
    await utils.post('admin', '/api/connections', connection, 400);
    await utils.post('admin', '/api/test-connection', connection, 400);

    const sqlServer = await utils.post('admin', '/api/connections', {
      name: 'SQL Server',
      driver: 'sqlserver',
      data: { host: 'localhost' },
    });
    await utils.put(
      'admin',
      `/api/connections/${sqlServer.id}`,
      connection,
      400
    );
    const saved = await utils.get('admin', `/api/connections/${sqlServer.id}`);
    assert.equal(saved.driver, 'sqlserver');
  });

  it('enforces group grants for connection visibility, queries, and browsing', async function () {
    const accessUrl = '/api/connection-accesses';
    const connection = await utils.post('admin', '/api/connections', {
      name: 'Group-controlled SQL Server',
      driver: 'sqlserver',
      data: { host: 'localhost' },
    });
    const editorId = utils.users.editor.id;
    const groupName = 'Analysts';
    const grant = { connectionId: connection.id, groupName };
    const schemaUrl = `/api/connections/${connection.id}/schema`;
    const moveEditor = (name) =>
      utils.put('admin', `/api/users/${editorId}`, { groupName: name });
    const editorConnections = () => utils.get('editor', '/api/connections');
    const denyUse = async () => {
      await utils.get('editor', schemaUrl, 403);
      await utils.post(
        'editor',
        '/api/batches',
        {
          connectionId: connection.id,
          batchText: 'SELECT 1',
        },
        403
      );
      await utils.post(
        'editor',
        '/api/connection-clients',
        {
          connectionId: connection.id,
        },
        403
      );
    };

    await utils.models.connectionAccesses.create({
      connectionId: connection.id,
      connectionName: connection.name,
      userId: editorId,
      userEmail: utils.users.editor.email,
    });
    assert.deepStrictEqual(await editorConnections(), []);
    await denyUse();
    await utils.post(
      'admin',
      accessUrl,
      { connectionId: connection.id, userId: editorId },
      400
    );
    await utils.post('admin', accessUrl, grant, 400);
    await moveEditor(groupName);
    await utils.post('editor', accessUrl, grant, 403);
    const access = await utils.post('admin', accessUrl, grant);
    assert.strictEqual(access.groupName, groupName);
    assert.deepStrictEqual(
      (await editorConnections()).map(({ id }) => id),
      [connection.id]
    );
    assert.deepStrictEqual(await utils.get('editor2', '/api/connections'), []);
    await moveEditor('analysts');
    assert.deepStrictEqual(await editorConnections(), []);
    await denyUse();
    await moveEditor(groupName);
    await utils.put('admin', `${accessUrl}/${access.id}/expire`, {});
    assert.deepStrictEqual(await editorConnections(), []);
    await denyUse();
  });
});
