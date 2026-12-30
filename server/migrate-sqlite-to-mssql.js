/* eslint-disable no-await-in-loop, no-console */
import { isDeepStrictEqual } from 'node:util';
import { QueryTypes, Sequelize } from 'sequelize';
import sqlite from 'sqlite3';
import Config from './lib/config/index.js';
import { BUILT_IN_GROUPS } from './lib/user-group.js';
import SequelizeDb from './sequelize-db/index.js';
import { quoteIdentifier } from './drivers/sqlserver/sql-text.js';

const TABLES = [
  'user_groups',
  'users',
  'connections',
  'connection_accesses',
  'queries',
  'query_acl',
  'query_tags',
  'batches',
  'statements',
  'service_tokens',
  'sessions',
  'cache',
];

function normalize(value, type) {
  if (value == null) return value;
  if (type === 'bit') return Boolean(value);
  if (/^datetime/.test(type)) return new Date(value);
  return value;
}

async function migrate(source, target) {
  const select = (db, sql, options) =>
    db.query(sql, { type: QueryTypes.SELECT, logging: false, ...options });
  const sourceTables = await select(
    source,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
  );
  const expectedTables = [...TABLES, 'schema_version'].sort();
  const hasAuditEvents = sourceTables.some(
    ({ name }) => name === 'audit_events'
  );
  if (hasAuditEvents) expectedTables.push('audit_events');
  if (
    !isDeepStrictEqual(
      sourceTables.map(({ name }) => name).sort(),
      expectedTables.sort()
    )
  ) {
    throw new Error(
      'The SQLite snapshot does not match this application schema.'
    );
  }

  const versions = (rows) => rows.map(({ name }) => name).sort();
  const sourceVersions = await select(
    source,
    'SELECT name FROM schema_version'
  );
  const targetVersions = await select(
    target,
    'SELECT name FROM dbo.schema_version'
  );
  const auditMigration = '06-01500-audit-events.js';
  const browserSessionMigration = '06-01600-active-browser-session.js';
  const hasBrowserSessions = versions(sourceVersions).includes(
    browserSessionMigration
  );
  const workspaceMigration = '06-01700-editor-workspace.js';
  const hasWorkspace = versions(sourceVersions).includes(workspaceMigration);
  const browserTabMigration = '06-01800-active-browser-tab.js';
  const hasBrowserTab = versions(sourceVersions).includes(browserTabMigration);
  const expectedVersions = versions(targetVersions).filter(
    (name) =>
      (hasAuditEvents || name !== auditMigration) &&
      (hasBrowserSessions || name !== browserSessionMigration) &&
      (hasWorkspace || name !== workspaceMigration) &&
      (hasBrowserTab || name !== browserTabMigration)
  );
  if (!isDeepStrictEqual(versions(sourceVersions), expectedVersions)) {
    throw new Error('Source and destination migrations must match.');
  }

  const queryInterface = target.getQueryInterface();
  return target.transaction(async (transaction) => {
    const queryOptions = { transaction, logging: false };
    for (const table of [...TABLES, 'audit_events']) {
      const existing = await select(
        target,
        `SELECT COUNT(*) AS total FROM dbo.${quoteIdentifier(
          table
        )} WITH (TABLOCKX, HOLDLOCK)`,
        queryOptions
      );
      let available = existing[0].total === 0;
      if (!available && table === 'user_groups') {
        const groups = await select(
          target,
          'SELECT name FROM dbo.user_groups',
          queryOptions
        );
        available = isDeepStrictEqual(
          versions(groups),
          [...BUILT_IN_GROUPS].sort()
        );
      }
      if (!available) {
        throw new Error(
          `Destination already contains data in ${table}; no rows were replaced.`
        );
      }
      if (table === 'audit_events' && !hasAuditEvents) continue;
    }
    // The user-group migration seeds defaults in a new database. Copy the
    // registry from the snapshot instead, including the original group IDs.
    await target.query('DELETE FROM dbo.user_groups', queryOptions);

    const counts = {};
    for (const table of TABLES) {
      const qualified = `dbo.${quoteIdentifier(table)}`;
      const model = Object.values(target.models).find(
        ({ tableName }) => tableName === table
      );
      const metadata = await select(
        target,
        `SELECT c.name, TYPE_NAME(c.system_type_id) AS type_name, c.is_identity
         FROM sys.columns c WHERE c.object_id = OBJECT_ID(:table)`,
        { ...queryOptions, replacements: { table: qualified } }
      );
      const types = new Map(
        metadata.map(({ name, type_name }) => [name, type_name])
      );
      const identity = Object.fromEntries(
        metadata
          .filter(({ is_identity }) => is_identity)
          .map(({ name }) => [name, { autoIncrement: true }])
      );
      const key = model.primaryKeyField;
      const sourceRows = await select(
        source,
        `SELECT * FROM ${quoteIdentifier(table)}`
      );
      const sqliteColumns = await select(
        source,
        `PRAGMA table_info(${quoteIdentifier(table)})`
      );
      const expectedColumns = [...types.keys()].filter(
        (column) =>
          table !== 'users' ||
          ((hasBrowserSessions || column !== 'active_browser_session') &&
            (hasBrowserTab || column !== 'active_browser_tab') &&
            (hasWorkspace ||
              !['editor_workspace', 'editor_workspace_revision'].includes(
                column
              )))
      );
      if (
        !isDeepStrictEqual(
          sqliteColumns.map(({ name }) => name).sort(),
          expectedColumns.sort()
        )
      ) {
        throw new Error(`Source and destination columns differ for ${table}.`);
      }
      for (let offset = 0; offset < sourceRows.length; offset += 100) {
        const rows = sourceRows
          .slice(offset, offset + 100)
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([column, value]) => [
                column,
                normalize(value, types.get(column)),
              ])
            )
          );
        try {
          await queryInterface.bulkInsert(
            { schema: 'dbo', tableName: table },
            rows,
            queryOptions,
            identity
          );
        } catch {
          // Database errors can include imported text and password hashes.
          throw new Error(
            `Could not copy ${table} at source row ${offset + 1}.`
          );
        }
      }
      const result = await select(
        target,
        `SELECT * FROM ${qualified}`,
        queryOptions
      );
      if (result.length !== sourceRows.length)
        throw new Error(`Row count differs for ${table}.`);
      const byKey = new Map(result.map((row) => [String(row[key]), row]));
      for (const sourceRow of sourceRows) {
        const targetRow = byKey.get(String(sourceRow[key]));
        for (const [column, value] of Object.entries(sourceRow)) {
          if (
            !isDeepStrictEqual(
              normalize(value, types.get(column)),
              normalize(targetRow?.[column], types.get(column))
            )
          ) {
            throw new Error(`Verification failed for ${table}.${column}.`);
          }
        }
      }
      counts[table] = result.length;
    }
    return counts;
  });
}

const [snapshot] = process.argv.slice(2);
const config = new Config({}, process.env);
if (!snapshot || !config.get('backendDatabaseUri').startsWith('mssql://')) {
  console.error(
    'Usage: load SQLPAD_BACKEND_DB_URI, then run node migrate-sqlite-to-mssql.js <snapshot.sqlite>'
  );
  process.exitCode = 1;
} else {
  const source = new Sequelize({
    dialect: 'sqlite',
    storage: snapshot,
    dialectOptions: { mode: sqlite.OPEN_READONLY },
    logging: false,
  });
  const { sequelize: target } = new SequelizeDb(config);
  try {
    console.log(
      'Verified SQL Server row counts:',
      await migrate(source, target)
    );
  } catch (error) {
    console.error(
      error.name === 'Error'
        ? error.message
        : 'Storage migration failed. The destination transaction was rolled back.'
    );
    process.exitCode = 1;
  } finally {
    await Promise.all([source.close(), target.close()]);
  }
}
