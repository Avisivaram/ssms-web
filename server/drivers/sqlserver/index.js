import mssql from 'mssql';
import { formatSchemaQueryResults } from '../utils.js';
import { resolvePositiveNumber } from '../../lib/resolve-number.js';
import { formatResultSet } from './result-set.js';

const id = 'sqlserver';
const name = 'SQL Server';

const SCHEMA_SQL = `
  SELECT 
    t.table_schema, 
    t.table_name, 
    c.column_name, 
    c.data_type
  FROM 
    INFORMATION_SCHEMA.TABLES t 
    JOIN INFORMATION_SCHEMA.COLUMNS c ON t.table_schema = c.table_schema AND t.table_name = c.table_name 
  WHERE 
    t.table_schema NOT IN ('information_schema') 
  ORDER BY 
    t.table_schema, 
    t.table_name, 
    c.ordinal_position
`;

function poolConfig(connection) {
  return {
    user: connection.username,
    password: connection.password,
    server: connection.host,
    port: connection.port ? parseInt(connection.port, 10) : 1433,
    database: connection.database,
    domain: connection.domain,
    // Set timeout to 1 hour for long running query support
    requestTimeout: 1000 * 60 * 60,
    options: {
      appName: 'SQLPad',
      encrypt: Boolean(connection.sqlserverEncrypt),
      multiSubnetFailover: connection.sqlserverMultiSubnetFailover,
      readOnlyIntent: connection.readOnlyIntent,
      trustServerCertificate: Boolean(connection.trustServerCertificate),
      // Set enableArithAbort to avoid following log message:
      // tedious deprecated The default value for `config.options.enableArithAbort`
      // will change from `false` to `true` in the next major version of `tedious`.
      // Set the value to `true` or `false` explicitly to silence this message. ../../node_modules/mssql/lib/tedious/connection-pool.js:61:23
      enableArithAbort: true,
    },
    pool: {
      max: 1,
      min: 0,
      idleTimeoutMillis: 1000,
    },
  };
}

async function withImportTransaction(connection, work) {
  const pool = new mssql.ConnectionPool(poolConfig(connection));
  // Pool errors are also reported through the awaited connection/requests.
  pool.on('error', () => {});
  try {
    await pool.connect();
    const transaction = new mssql.Transaction(pool);
    await transaction.begin();
    try {
      const result = await work((sql) => transaction.request().batch(sql));
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback().catch(() => {});
      throw error;
    }
  } finally {
    await pool.close();
  }
}

/**
 * Run query for connection
 * Should return { rows, incomplete }
 * @param {string} query
 * @param {object} connection
 */
function runQuery(query, connection, onMessage, signal, capture) {
  signal?.throwIfAborted();
  const config = poolConfig(connection);
  const rawResultSets = [];

  return new Promise((resolve, reject) => {
    const pool = new mssql.ConnectionPool(config, (err) => {
      if (err) {
        return reject(err);
      }
      if (signal?.aborted) {
        pool.close();
        return reject(signal.reason);
      }

      // Check to see if a custom maxrows is set, otherwise use default
      const maxRows = resolvePositiveNumber(
        connection.maxrows_override,
        connection.maxRows
      );

      const request = new mssql.Request(pool);
      // Stream set a config level doesn't seem to work
      request.stream = true;
      request.arrayRowMode = true;
      if (onMessage) {
        request.on('info', (info) => onMessage(info.message));
        request.on('rowsaffected', (count) =>
          onMessage(`${count} ${count === 1 ? 'row' : 'rows'} affected`)
        );
      }

      let current;
      request.on('recordset', (columns) => {
        capture?.startResult(columns.length > 0);
        current = { columns, rows: [], incomplete: false };
        rawResultSets.push(current);
      });
      request.on('row', (row) => {
        capture?.addRow(row);
        if (current.rows.length < (maxRows || Infinity)) {
          current.rows.push(row);
        } else {
          current.incomplete = true;
        }
      });
      const cancel = () => request.cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      let failure;
      request.on('error', (error) => {
        failure ??= error;
        if (error.code === 'ECANCEL' && signal?.aborted) {
          failure = signal.reason;
        }
      });

      // Always emitted as the last one
      request.on('done', () => {
        signal?.removeEventListener('abort', cancel);
        pool.close();
        if (failure) {
          reject(failure);
          return;
        }
        const resultSets = rawResultSets.map((resultSet) =>
          formatResultSet(resultSet)
        );
        resolve({ ...(resultSets[0] || { rows: [] }), resultSets });
      });
      request.query(query);
    });

    pool.on('error', (err) => reject(err));
  });
}

/**
 * Test connectivity of connection
 * @param {*} connection
 */
function testConnection(connection) {
  const query = "SELECT 'success' AS TestQuery;";
  return runQuery(query, connection);
}

/**
 * Get schema for connection
 * @param {*} connection
 */
function getSchema(connection) {
  return runQuery(SCHEMA_SQL, connection).then((queryResult) =>
    formatSchemaQueryResults(queryResult)
  );
}

const fields = [
  {
    key: 'host',
    formType: 'TEXT',
    label: 'Host/Server/IP Address',
  },
  {
    key: 'port',
    formType: 'TEXT',
    label: 'Port (optional)',
  },
  {
    key: 'database',
    formType: 'TEXT',
    label: 'Database',
  },
  {
    key: 'username',
    formType: 'TEXT',
    label: 'Database Username',
  },
  {
    key: 'password',
    formType: 'PASSWORD',
    label: 'Database Password',
  },
  {
    key: 'domain',
    formType: 'TEXT',
    label: 'Domain',
  },
  {
    key: 'sqlserverEncrypt',
    formType: 'CHECKBOX',
    label: 'Encrypt (necessary for Azure)',
  },
  {
    key: 'sqlserverMultiSubnetFailover',
    formType: 'CHECKBOX',
    label: 'MultiSubnetFailover',
  },
  {
    key: 'readOnlyIntent',
    formType: 'CHECKBOX',
    label: 'ReadOnly Application Intent',
  },
  {
    key: 'trustServerCertificate',
    formType: 'CHECKBOX',
    label: 'Trust Server Certificate',
  },
  {
    key: 'maxrows_override',
    formType: 'TEXT',
    label: 'Maximum rows to return',
    description: 'Optional',
  },
];

export default {
  id,
  name,
  fields,
  getSchema,
  supportsDatabaseCatalog: () => true,
  supportsQueryCancellation: true,
  withImportTransaction,
  runQuery,
  testConnection,
};
