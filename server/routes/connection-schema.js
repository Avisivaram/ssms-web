import '../typedefs.js';
import compression from 'compression';
import mustHaveConnectionAccess from '../middleware/must-have-connection-access.js';
import ConnectionClient from '../lib/connection-client.js';
import { databaseGrantId } from '../models/connection-accesses.js';
import {
  createImportTableWriter,
  ImportTablePermissionError,
  ImportTooLargeError,
  MAX_UPLOAD_BYTES,
  readDelimitedData,
} from '../drivers/sqlserver/import-data.js';
import {
  alterProcedureSql,
  executeProcedureScript,
  readProcedureParametersSql,
  readProcedureSql,
  scriptProcedure,
} from '../drivers/sqlserver/procedure.js';
import wrap from '../lib/wrap.js';
import express from 'express';
import { auditOperation } from '../middleware/audit-operation.js';
const router = express.Router();

/**
 * @param {Req} req
 * @param {Res} res
 */
async function getConnectionSchema(req, res) {
  const { models, user } = req;
  const { connectionId } = req.params;
  const reload = req.query.reload === 'true';

  const conn = await models.getQueryConnection(connectionId, user);

  if (!conn) {
    return res.utils.notFound();
  }

  const connectionClient = new ConnectionClient(conn, user);
  const schemaCacheId = connectionClient.getSchemaCacheId(2);
  const isSqlServer =
    conn.driver === 'sqlserver' || conn.driver === 'sqlserver-windows';
  const sendSchema = (schema) =>
    res.utils.data(isSqlServer ? { ...schema, isSqlServer } : schema);

  let schemaInfo = await models.schemaInfo.getSchemaInfo(schemaCacheId);

  if (schemaInfo && !reload) {
    return sendSchema(schemaInfo);
  }

  try {
    schemaInfo = await connectionClient.getSchema();
  } catch (error) {
    // Assumption is that error is due to user configuration
    // letting it bubble up results in 500, but it should be 400
    return res.utils.error(error);
  }

  if (Object.keys(schemaInfo).length) {
    await models.schemaInfo.saveSchemaInfo(schemaCacheId, schemaInfo);
  }
  return sendSchema(schemaInfo);
}

// compression is added here becasue a big database server can have huge amount
// of metadata and since this is not retrieved schema by schema 20mb+ would easily be possible in plain/text
// on slow connections where a LB does not compress this can be a big bottleneck.
router.get(
  '/api/connections/:connectionId/schema',
  compression(),
  mustHaveConnectionAccess,
  wrap(getConnectionSchema)
);

async function getCatalogGrants(req) {
  const { models, user } = req;
  const access = models.connectionAccesses;
  const grants = await access.findAllActiveForUser(user);
  const selected = grants.find(
    (grant) => databaseGrantId(grant) === req.params.connectionId
  );
  if (!selected) return [];

  return grants.filter(
    (grant) =>
      grant.connectionId === selected.connectionId &&
      grant.databasePrincipal &&
      !access.grantUpdates.has(grant.id)
  );
}

function isObjectName(name) {
  return (
    typeof name === 'string' &&
    name.trim() &&
    name.length <= 128 &&
    !name.includes('\0')
  );
}

async function getDatabaseCatalog(req, res) {
  const { models, user } = req;
  const { connectionId, database } = req.params;
  if (database !== undefined && !isObjectName(database)) {
    return res.utils.error('Invalid database name');
  }

  let connection = await models.getQueryConnection(connectionId, user);
  if (!connection) {
    return res.utils.notFound();
  }
  if (connection.databasePrincipal) {
    const available = await getCatalogGrants(req);
    if (!available.length) return res.utils.forbidden();
    if (database === undefined) {
      return res.utils.data({
        databases: [
          ...new Set(available.map((grant) => grant.databaseName)),
        ].sort(),
      });
    }

    const target = available.find((grant) => grant.databaseName === database);
    if (!target) return res.utils.forbidden();
    connection = await models.getQueryConnection(databaseGrantId(target), user);
    if (!connection?.databasePrincipal) return res.utils.forbidden();
  }

  try {
    const client = new ConnectionClient(connection, req.user);
    const catalog = await client.getDatabaseCatalog(database);
    return res.utils.data(
      database === undefined
        ? catalog
        : { ...catalog, connectionId: connection.id }
    );
  } catch (error) {
    return res.utils.error(error);
  }
}

router.get(
  '/api/connections/:connectionId/databases/:database?',
  compression(),
  mustHaveConnectionAccess,
  wrap(getDatabaseCatalog)
);

async function getSqlServerTarget(req, res) {
  const { models, user } = req;
  const { connectionId, database } = req.params;
  let connection = await models.getQueryConnection(connectionId, user);
  if (!connection) {
    res.utils.notFound();
    return;
  }
  if (connection.databasePrincipal) {
    const available = await getCatalogGrants(req);
    const target = available.find((grant) => grant.databaseName === database);
    connection =
      target &&
      (await models.getQueryConnection(databaseGrantId(target), user));
    if (!connection?.databasePrincipal) {
      res.utils.forbidden();
      return;
    }
  }
  if (!['sqlserver', 'sqlserver-windows'].includes(connection.driver)) {
    res.utils.notFound();
    return;
  }

  const client = new ConnectionClient(connection, user);
  // The database name is literal data, never a connection template.
  return {
    driver: client.driver,
    connection: { ...client.connection, database },
  };
}

async function importDatabaseData(req, res) {
  const { database } = req.params;
  const {
    schema = 'dbo',
    table,
    delimiter,
    qualifier,
    header,
    preview,
  } = req.query;
  if (!isObjectName(database)) return res.utils.error('Invalid database name.');
  if (preview !== 'true' && (!isObjectName(table) || table.startsWith('#'))) {
    return res.utils.error('Enter a name for a permanent table.');
  }
  if (preview !== 'true' && !isObjectName(schema)) {
    return res.utils.error('Invalid schema name.');
  }
  if (delimiter !== undefined && typeof delimiter !== 'string') {
    return res.utils.error('Choose a supported delimiter.');
  }
  res.set('Cache-Control', 'no-store');
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) controller.abort();
  };
  res.once('close', onClose);
  try {
    if (Number(req.get('content-length')) > MAX_UPLOAD_BYTES) {
      throw new ImportTooLargeError();
    }
    if (!req.is('application/vnd.ssms-web.delimited-text')) {
      return res.utils.error('Upload a CSV or text file.');
    }
    const target = await getSqlServerTarget(req, res);
    if (!target) return;
    const options = {
      delimiter,
      qualifier,
      header: header !== 'false',
      signal: controller.signal,
    };
    if (preview === 'true') {
      await req.startAuditedOperation();
      return res.utils.data(await readDelimitedData(req, options));
    }
    await req.startAuditedOperation();
    const summary = await target.driver.withImportTransaction(
      target.connection,
      async (execute) => {
        const write = createImportTableWriter(execute, schema, table);
        const result = await readDelimitedData(req, options, write);
        if (req.models.connectionAccesses.usesDatabaseGrants()) {
          const user = await req.models.users.findOneById(req.user.id);
          const current = await req.models.getQueryConnection(
            target.connection.id,
            user
          );
          if (
            !current ||
            current.databasePrincipal !== target.connection.databasePrincipal
          ) {
            throw new Error('Database permissions changed during the import.');
          }
        }
        controller.signal.throwIfAborted();
        return result;
      }
    );
    return res.utils.data(summary);
  } catch (error) {
    if (controller.signal.aborted || res.destroyed) return;
    if (error instanceof ImportTooLargeError) {
      return res.status(413).json({ title: error.message });
    }
    if (error instanceof ImportTablePermissionError) {
      return res.status(403).json({ title: error.message });
    }
    return res.utils.error(error);
  } finally {
    res.removeListener('close', onClose);
    if (!req.readableEnded && !req.destroyed) req.resume();
  }
}

router.post(
  '/api/connections/:connectionId/databases/:database/import',
  auditOperation((req) =>
    req.query.preview === 'true' ? 'import_preview' : 'import'
  ),
  mustHaveConnectionAccess,
  wrap(importDatabaseData)
);

async function editProcedure(req, res) {
  const { database, schema, procedure } = req.params;
  const apply = req.method === 'PUT';
  const scriptExecution = !apply && req.query.action === 'execute';
  if (![database, schema, procedure].every(isObjectName)) {
    return res.utils.error('Invalid database, schema, or procedure name.');
  }
  if (
    apply &&
    (typeof req.body.script !== 'string' ||
      typeof req.body.revision !== 'string')
  ) {
    return res.utils.error('The procedure script and revision are required.');
  }
  res.set('Cache-Control', 'no-store');
  try {
    const target = await getSqlServerTarget(req, res);
    if (!target) return;
    const { driver, connection: targetConnection } = target;
    if (scriptExecution) {
      const { rows } = await driver.runQuery(
        readProcedureParametersSql(schema, procedure),
        { ...targetConnection, maxRows: 2100, maxrows_override: undefined }
      );
      if (!rows.length) return res.utils.notFound();
      if (!Number(rows[0].can_execute)) {
        return res.status(403).json({
          title: 'EXECUTE permission is required for this procedure.',
        });
      }
      return res.utils.data({
        script: executeProcedureScript(
          rows,
          Boolean(targetConnection.databasePrincipal)
        ),
        connectionId: targetConnection.id,
      });
    }
    const { rows } = await driver.runQuery(
      readProcedureSql(schema, procedure),
      targetConnection
    );
    const module = rows[0];
    if (!module) return res.utils.notFound();
    if (!Number(module.can_alter)) {
      return res
        .status(403)
        .json({ title: 'ALTER permission is required for this procedure.' });
    }
    if (!module.definition) {
      return res.utils.error(
        'This procedure does not have a readable T-SQL definition.'
      );
    }
    if (!apply) {
      return res.utils.data({
        script: scriptProcedure(
          module.definition,
          module.schema_name,
          module.procedure_name
        ),
        revision: module.revision,
      });
    }
    if (req.body.revision !== module.revision) {
      return res.utils.error(
        'The procedure changed. Reopen it before applying edits.'
      );
    }
    const script = scriptProcedure(
      req.body.script,
      module.schema_name,
      module.procedure_name,
      true
    );
    await req.startAuditedOperation();
    const result = await driver.runQuery(
      alterProcedureSql(module, script),
      targetConnection
    );
    return res.utils.data({ revision: result.rows[0]?.revision });
  } catch (error) {
    return res.utils.error(error);
  }
}

router
  .route(
    '/api/connections/:connectionId/databases/:database/procedures/:schema/:procedure'
  )
  .get(compression(), mustHaveConnectionAccess, wrap(editProcedure))
  .put(
    auditOperation('alter_procedure'),
    mustHaveConnectionAccess,
    wrap(editProcedure)
  );

export default router;
