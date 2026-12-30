import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import tedious from 'tedious';
import { asOdbcConnection } from '../drivers/sqlserver/windows-auth.js';
import {
  quoteIdentifier,
  unicodeLiteral,
} from '../drivers/sqlserver/sql-text.js';

const require = createRequire(import.meta.url);
const isolation = {
  [tedious.ISOLATION_LEVEL.READ_UNCOMMITTED]: 'READ UNCOMMITTED',
  [tedious.ISOLATION_LEVEL.READ_COMMITTED]: 'READ COMMITTED',
  [tedious.ISOLATION_LEVEL.REPEATABLE_READ]: 'REPEATABLE READ',
  [tedious.ISOLATION_LEVEL.SERIALIZABLE]: 'SERIALIZABLE',
  [tedious.ISOLATION_LEVEL.SNAPSHOT]: 'SNAPSHOT',
};

// Sequelize's MSSQL dialect uses Tedious' request interface. Keep its SQL
// generation, binds and pooling, and use native ODBC for Windows transport.
export default function makeWindowsMssqlDialect(host) {
  const native = require('msnodesqlv8');

  class Connection extends EventEmitter {
    constructor(config) {
      super();
      this.STATE = { INITIALIZED: {} };
      this.state = this.STATE.INITIALIZED;
      this.closed = false;
      this.loggedIn = false;
      this.connectionString = asOdbcConnection({
        host,
        database: config.options.database,
      }).connection_string;
    }

    connect() {
      native.promises.open(this.connectionString).then(
        (client) => {
          this.client = client;
          this.loggedIn = true;
          this.emit('connect');
        },
        (error) => this.emit('connect', error)
      );
    }

    close() {
      this.loggedIn = false;
      this.closed = true;
      this.client.promises
        .close()
        .catch(() => {})
        .finally(() => this.emit('end'));
    }

    async execSql(request) {
      try {
        let sql = request.sqlTextOrProcedure;
        const parameters = request.parameters;
        if (parameters.length) {
          const declarations = request.makeParamsParameter(parameters);
          const bindings = parameters.map(({ name }) => {
            if (!/^\w+$/.test(name)) throw new Error('Invalid SQL bind name.');
            return `@${name}=?`;
          });
          sql = `EXEC sys.sp_executesql ${unicodeLiteral(
            sql
          )}, ${unicodeLiteral(declarations)}, ${bindings.join(',')};`;
        }
        const result = await this.client.promises.query(
          sql,
          parameters.map(({ value }) => value),
          { raw: true }
        );
        result.results.forEach((rows, index) => {
          const columns = result.meta[index];
          for (const row of rows) {
            request.emit(
              'row',
              columns.map(({ name }, column) => ({
                value: row[column],
                // ODBC has already converted the SQL value to its JS type.
                metadata: { colName: name, type: { id: 0 } },
              }))
            );
          }
        });
        request.callback(
          null,
          result.counts.reduce((total, count) => total + Math.max(0, count), 0)
        );
      } catch (error) {
        request.callback(error);
      }
    }

    control(sql, callback) {
      this.client.promises.query(sql).then(() => callback(), callback);
    }

    beginTransaction(callback, name, level) {
      this.rootTransaction = name;
      const setting = isolation[level];
      this.control(
        `${
          setting ? `SET TRANSACTION ISOLATION LEVEL ${setting}; ` : ''
        }BEGIN TRANSACTION;`,
        callback
      );
    }

    commitTransaction(callback) {
      this.control('COMMIT TRANSACTION;', callback);
    }

    rollbackTransaction(callback, name) {
      const savepoint = name && name !== this.rootTransaction;
      this.control(
        savepoint
          ? `ROLLBACK TRANSACTION ${quoteIdentifier(name.slice(0, 32))};`
          : 'IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;',
        callback
      );
    }

    saveTransaction(callback, name) {
      this.control(
        `SAVE TRANSACTION ${quoteIdentifier(name.slice(0, 32))};`,
        callback
      );
    }
  }

  return {
    Connection,
    Request: tedious.Request,
    TYPES: tedious.TYPES,
    ISOLATION_LEVEL: tedious.ISOLATION_LEVEL,
  };
}
