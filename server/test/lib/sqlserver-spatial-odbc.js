import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import createSpatialOdbcConnector from '../../drivers/sqlserver/spatial-odbc.js';
import windowsAuthDriver from '../../drivers/sqlserver/windows-auth.js';
import DatabaseSessionLostError from '../../lib/database-session-lost-error.js';

function spatialPoint(srid, first, second) {
  const buffer = Buffer.alloc(22);
  buffer.writeInt32LE(srid);
  buffer.writeUInt8(1, 4); // Serialization version.
  buffer.writeUInt8(0x0c, 5); // Valid single point.
  buffer.writeDoubleLE(first, 6);
  buffer.writeDoubleLE(second, 14);
  return buffer;
}

describe('SQL Server spatial ODBC results', function () {
  it('opens the Windows query connection in master and changes context on that session', async function () {
    const opened = [];
    const statements = [];
    const odbc = {
      Client: class {
        constructor(config, open) {
          this.config = config;
          this.open = open;
        }

        async connect() {
          this.client = await this.open(this.config.connection_string);
        }
      },
    };
    const driver = windowsAuthDriver(odbc, async (connectionString) => {
      opened.push(connectionString);
      return {
        async query(sql) {
          statements.push(sql);
        },
      };
    });
    const client = new driver.Client({ host: 'localhost', database: 'Sales' });
    await client.connect();
    await client.changeDatabase('Sales]Archive');
    assert.equal(opened.length, 1);
    assert.match(opened[0], /(?:^|;)Database=\{master\}(?:;|$)/);
    assert.deepEqual(statements, ['USE [Sales];', 'USE [Sales]]Archive];']);
  });

  it('runs without polling and pauses the native request before cancelling', async function () {
    const controller = new AbortController();
    const request = new EventEmitter();
    let cancels = 0;
    let paused = false;
    request.pauseQuery = () => {
      paused = true;
    };
    request.cancelQuery = (callback) => {
      assert.equal(paused, true);
      cancels += 1;
      callback();
    };
    const native = {
      promises: {
        async open() {
          return {
            setUseBigIntAsNative() {},
            queryRaw(options) {
              assert.equal(options, 'SQL batch');
              return request;
            },
          };
        },
      },
    };
    const client = await createSpatialOdbcConnector(native)(
      'trusted connection'
    );
    let settled = false;
    const result = client
      .queryResultSets('SQL batch', 1, () => {}, controller.signal)
      .finally(() => {
        settled = true;
      });
    controller.abort();
    request.emit('error', { sqlstate: 'HY008', message: 'Operation canceled' });
    await Promise.resolve();
    assert.equal(cancels, 1);
    assert.equal(settled, false);
    request.emit('free');
    await assert.rejects(result, (error) => error === controller.signal.reason);
  });

  for (const cancel of ['accepted', 'rejected', 'not requested']) {
    it(`flags a broken ODBC session when cancellation was ${cancel}`, async function () {
      const controller = new AbortController();
      const request = new EventEmitter();
      const diagnostic = Object.assign(new Error('Function sequence error'), {
        sqlstate: 'HY010',
      });
      request.pauseQuery = () => {};
      let resumed = false;
      request.resumeQuery = () => {
        resumed = true;
      };
      request.cancelQuery = (callback) =>
        callback(cancel === 'accepted' ? null : diagnostic);
      let queries = 0;
      const native = {
        promises: {
          async open() {
            return {
              setUseBigIntAsNative() {},
              queryRaw() {
                queries += 1;
                return request;
              },
            };
          },
        },
      };
      const client = await createSpatialOdbcConnector(native)(
        'trusted connection'
      );
      const result = client.queryResultSets(
        'SELECT value',
        1,
        () => {},
        controller.signal
      );
      if (cancel !== 'not requested') {
        controller.abort();
      }
      request.emit('error', diagnostic);
      request.emit('free');
      await assert.rejects(
        result,
        (error) =>
          error instanceof DatabaseSessionLostError &&
          error.cause ===
            (cancel === 'accepted' ? controller.signal.reason : diagnostic)
      );
      assert.equal(queries, 1);
      assert.equal(resumed, cancel === 'rejected');
    });
  }

  it('forwards diagnostics and captures each result set with its own row limit', async function () {
    const columns = [{ name: 'Location', udtType: 'geography' }];
    const diagnostics = [];
    const request = new EventEmitter();
    const native = {
      promises: {
        async open() {
          return {
            setUseBigIntAsNative() {},
            queryRaw(...args) {
              assert.deepEqual(args, ['SQL batch']);
              return request;
            },
          };
        },
      },
    };
    const client = await createSpatialOdbcConnector(native)(
      'trusted connection'
    );
    const result = client.queryResultSets('SQL batch', 1, (message) =>
      diagnostics.push(message)
    );
    request.emit('info', {
      message: '[Microsoft][ODBC Driver 17 for SQL Server][SQL Server]Started',
    });
    request.emit('rowcount', 0);
    request.emit('rowcount', 2);
    assert.deepEqual(diagnostics, ['Started', '2 rows affected']);
    request.emit('meta', columns);
    request.emit('row', 0);
    request.emit('column', 0, spatialPoint(4326, 45, 90));
    request.emit('row', 1);
    request.emit('column', 0, spatialPoint(4326, 46, 91));
    request.emit('meta', [{ name: 'Second' }]);
    request.emit('row', 0);
    request.emit('column', 0, 1);
    request.emit('meta', [{ name: 'Empty' }]);
    request.emit('free');
    const [first, second, empty] = await result;
    assert.deepEqual(first.columnNames, ['Location']);
    assert.equal(first.rows[0].Location.srid, 4326);
    assert.equal(first.rows.length, 1);
    assert.equal(first.incomplete, true);
    assert.deepEqual(second.rows, [{ Second: 1 }]);
    assert.equal(second.incomplete, false);
    assert.deepEqual(empty.columnNames, ['Empty']);
    assert.deepEqual(empty.rows, []);
  });

  it('decodes spatial values while preserving other columns and executing the SQL once', async function () {
    const statement = 'SELECT * FROM Application.Cities';
    const columns = [
      { name: 'Location', udtType: 'geography' },
      { name: 'Shape', udtType: 'geometry' },
      { name: 'MissingLocation', udtType: 'geography' },
      { name: 'BigNumber' },
    ];
    const large = 9223372036854775807n;
    let queries = 0;
    let closed = false;
    const native = {
      promises: {
        async open() {
          return {
            setUseBigIntAsNative: (enabled) => assert.equal(enabled, true),
            promises: {
              async query(sql, params, options) {
                queries += 1;
                assert.equal(sql, statement);
                assert.deepEqual(params, []);
                assert.equal(options.raw, true);
                return {
                  firstMeta: columns,
                  first: [
                    [
                      spatialPoint(4326, 45, 90),
                      spatialPoint(0, 1, 2),
                      null,
                      large,
                    ],
                  ],
                };
              },
              async close() {
                closed = true;
              },
            },
          };
        },
      },
    };
    const connect = createSpatialOdbcConnector(native);
    const client = await connect('trusted connection');
    try {
      const rows = await client.query(statement);
      assert.equal(queries, 1);
      assert.equal(rows.columns, columns);
      assert.equal(rows[0].Location.srid, 4326);
      assert.equal(rows[0].Location.points[0].lat, 45);
      assert.equal(rows[0].Location.points[0].lng, 90);
      assert.equal(rows[0].Shape.points[0].x, 1);
      assert.equal(rows[0].Shape.points[0].y, 2);
      assert.equal(rows[0].MissingLocation, null);
      assert.equal(rows[0].BigNumber, large);
    } finally {
      await client.close();
    }
    assert.equal(closed, true);
  });
});
