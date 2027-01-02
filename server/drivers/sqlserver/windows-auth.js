import {
  createDatabasePrincipalSql,
  ELIGIBLE_DATABASES_SQL,
  revokeDatabasePrincipalSql,
  scopeDatabaseSessionSql,
} from './database-access.js';
import { quoteIdentifier } from './sql-text.js';

const ODBC_DRIVER = 'ODBC Driver 17 for SQL Server';

function odbcValue(value, label) {
  if (typeof value !== 'string' || !value.trim() || /[}\r\n\0]/.test(value)) {
    throw new Error(`Enter a valid SQL Server ${label}`);
  }
  return `{${value.trim()}}`;
}

export function asOdbcConnection(connection) {
  const { host, database, sqlserverEncrypt, trustServerCertificate } =
    connection;
  const connectionString = [
    `Driver={${ODBC_DRIVER}}`,
    `Server=${odbcValue(host, 'host')}`,
    database && `Database=${odbcValue(database, 'database')}`,
    'Trusted_Connection=Yes',
    connection.databasePrincipal && 'APP=ssms-web restricted',
    `Encrypt=${sqlserverEncrypt ? 'Yes' : 'No'}`,
    `TrustServerCertificate=${trustServerCertificate ? 'Yes' : 'No'}`,
  ]
    .filter(Boolean)
    .join(';');

  return {
    connection_string: connectionString,
    limit_strategies: 'top',
    allowUnsupportedLimitSyntax: true,
    maxRows: connection.maxRows,
  };
}

export default function windowsAuthDriver(odbc, openConnection) {
  const masterConnection = (connection) =>
    asOdbcConnection({ ...connection, database: 'master' });
  const useDatabase = (client, database) =>
    client.query(`USE ${quoteIdentifier(database || 'master')};`);
  const openForConnection = (connection) => {
    if (connection.databasePrincipal && !openConnection) {
      throw new Error(
        'Restricted database sessions require the native ODBC connector'
      );
    }
    return async (connectionString) => {
      const native = await (openConnection ?? odbc.openConnection)(
        connectionString
      );
      let cookie;
      const close = async () => {
        try {
          if (cookie) {
            await native.query(
              'DECLARE @scopeCookie varbinary(8000) = ?; REVERT WITH COOKIE = @scopeCookie;',
              [cookie]
            );
          }
        } catch {
          // Do not expose the restoration cookie or feed this session to any
          // unrestricted work. Scoped connections have a separate pool.
          throw new Error('Could not reset the restricted ODBC session.');
        } finally {
          await native.close();
        }
      };
      try {
        await useDatabase(native, connection.database);
        if (!connection.databasePrincipal) return native;

        const [scope] = await native.query(
          scopeDatabaseSessionSql(connection.databasePrincipal)
        );
        cookie = scope?.ScopeCookie;
        const [identity] = await native.query(
          'SELECT USER_NAME() AS PrincipalName, DB_NAME() AS DatabaseName;'
        );
        if (
          !Buffer.isBuffer(cookie) ||
          identity?.PrincipalName !== connection.databasePrincipal ||
          identity.DatabaseName !== connection.database
        ) {
          throw new Error(
            'Could not establish the restricted database session.'
          );
        }
        return { ...native, close };
      } catch (error) {
        await close();
        throw error;
      }
    };
  };

  const runControl = (sql, connection) =>
    odbc.runQuery(
      sql,
      masterConnection(connection),
      undefined,
      undefined,
      openForConnection(connection)
    );

  return {
    id: 'sqlserver-windows',
    name: 'SQL Server (Windows Authentication)',
    supportsQueryCancellation: Boolean(openConnection),
    supportsDatabaseGrants: Boolean(openConnection),
    async withImportTransaction(connection, work) {
      const session = new odbc.Client(
        masterConnection(connection),
        openForConnection(connection)
      );
      await session.connect();
      // Use the pinned connection directly: regular query processing logs
      // driver errors and adds result limits that are not needed for imports.
      const execute = (sql) => session.client.query(sql);
      try {
        await execute('SET XACT_ABORT ON; BEGIN TRANSACTION;');
        const result = await work(execute);
        await execute('COMMIT TRANSACTION;');
        return result;
      } catch (error) {
        await execute('IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;').catch(
          () => {}
        );
        throw error;
      } finally {
        await session.disconnect();
      }
    },
    async listGrantDatabases(connection) {
      const { rows } = await runControl(ELIGIBLE_DATABASES_SQL, {
        ...connection,
        maxRows: 100000,
      });
      return rows
        .map(({ name }) => name)
        .filter((name) => !/[}\r\n\0]/.test(name));
    },
    async grantDatabaseAccess(
      connection,
      databaseName,
      principal,
      permissions,
      replace
    ) {
      await runControl(
        createDatabasePrincipalSql(principal, permissions, replace),
        {
          ...connection,
          database: databaseName,
        }
      );
    },
    async revokeDatabaseAccess(connection, databaseName, principal) {
      await runControl(revokeDatabasePrincipalSql(principal), {
        ...connection,
        database: databaseName,
      });
    },
    fields: [
      {
        key: 'host',
        formType: 'TEXT',
        label: 'Server / instance',
        description:
          'Uses ODBC Driver 17 for SQL Server and the Windows account running SQLPad.',
      },
      {
        key: 'database',
        formType: 'TEXT',
        label: 'Database (optional)',
      },
      {
        key: 'sqlserverEncrypt',
        formType: 'CHECKBOX',
        label: 'Encrypt connection',
      },
      {
        key: 'trustServerCertificate',
        formType: 'CHECKBOX',
        label: 'Trust server certificate',
      },
    ],
    supportsDatabaseCatalog: () => true,
    getSchema: (connection) =>
      odbc.getSchema(
        masterConnection(connection),
        openForConnection(connection)
      ),
    runQuery: (sql, connection, onMessage, signal, capture) =>
      odbc.runQuery(
        sql,
        masterConnection(connection),
        onMessage,
        signal,
        openForConnection(connection),
        capture
      ),
    testConnection: (connection) =>
      odbc.testConnection(
        masterConnection(connection),
        openForConnection(connection)
      ),
    Client: class extends odbc.Client {
      constructor(connection) {
        super(masterConnection(connection), openForConnection(connection));
      }

      async changeDatabase(database) {
        await useDatabase(this.client, database);
      }
    },
  };
}
