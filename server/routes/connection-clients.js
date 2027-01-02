import '../typedefs.js';
import mustBeAdmin from '../middleware/must-be-admin.js';
import mustBeAuthenticated from '../middleware/must-be-authenticated.js';
import mustHaveConnectionAccess from '../middleware/must-have-connection-access.js';
import wrap from '../lib/wrap.js';
import express from 'express';
import { auditOperation } from '../middleware/audit-operation.js';
const router = express.Router();

/**
 * @param {Req} req
 * @param {Res} res
 */
async function listConnectionClients(req, res) {
  const { models } = req;

  const connectionClients = models.connectionClients
    .findAll()
    .map((connectionClient) => {
      return {
        id: connectionClient.id,
        name: connectionClient.connection.name,
        connectedAt: connectionClient.connectedAt,
        lastKeepAliveAt: connectionClient.lastKeepAliveAt,
      };
    });

  return res.utils.data(connectionClients);
}

router.get('/api/connection-clients', mustBeAdmin, wrap(listConnectionClients));

/**
 * Get a connection client by id
 * If connection client does is not found it means it was probably disconnected, or never existed
 * (May want to build out a historical reference of connection clients to be able to tell the difference)
 * @param {Req} req
 * @param {Res} res
 */
async function getConnectionClient(req, res) {
  const { models, params, user } = req;

  const connectionClient = models.connectionClients.getOneById(
    params.connectionClientId
  );

  if (!connectionClient) {
    return res.utils.notFound();
  }

  // Only the owner of the connection or admin can get the client
  const allowed = connectionClient.user.id === user.id || user.role === 'admin';

  if (!allowed) {
    return res.utils.forbidden();
  }

  return res.utils.data({
    id: connectionClient.id,
    name: connectionClient.connection.name,
    connectedAt: connectionClient.connectedAt,
    lastKeepAliveAt: connectionClient.lastKeepAliveAt,
  });
}

router.get(
  '/api/connection-clients/:connectionClientId',
  mustBeAuthenticated,
  wrap(getConnectionClient)
);

/**
 * Creates and connects a connectionClient
 * @param {Req} req
 * @param {Res} res
 */
async function createConnectionClient(req, res) {
  const { models, body, user, appLog } = req;

  const { connectionId } = body;
  if (!connectionId) {
    return res.utils.error('connectionId required');
  }

  const connection = await models.getQueryConnection(connectionId, user);
  if (!connection) {
    return res.utils.error('connectionId invalid');
  }
  if (
    req.config.get('sqlServerOnly') &&
    !models.connectionAccesses.hasFullDatabaseAccess(user) &&
    !(await models.connectionAccesses.findActiveForConnectionAndUser(
      connectionId,
      user
    ))
  ) {
    return res.utils.forbidden();
  }

  // Return connection client error as it may contain details as to why connection failed (potentially db config related)
  // TODO - Use specific Error for SQL/connection to distinguish between database error and application error
  let connectionClient;
  try {
    await req.startAuditedOperation();
    connectionClient = await models.connectionClients.createNew(
      connection,
      user
    );
  } catch (error) {
    appLog.error(error, 'Error creating connection client');
    return res.utils.error(error);
  }

  return res.utils.data({
    id: connectionClient.id,
    name: connectionClient.connection.name,
    connectedAt: connectionClient.connectedAt,
    lastKeepAliveAt: connectionClient.lastKeepAliveAt,
  });
}

router.post(
  '/api/connection-clients',
  auditOperation('open_session'),
  mustBeAuthenticated,
  wrap(createConnectionClient)
);

async function changeDatabase(req, res) {
  const { models, config, params, user } = req;
  const client = models.connectionClients.getOneById(params.connectionClientId);
  if (!client?.isConnected()) return res.utils.notFound();
  if (client.user.id !== user.id) return res.utils.forbidden();
  if (!config.get('sqlServerOnly')) return res.utils.notFound();

  const target = await models.getQueryConnection(req.body.connectionId, user);
  if (!target) return res.utils.forbidden();
  const { connection } = client;
  // Never reuse a physical connection to cross an impersonation boundary or
  // move to a different saved server connection.
  if (
    !models.connectionAccesses.hasFullDatabaseAccess(user) ||
    connection.databasePrincipal ||
    target.databasePrincipal ||
    connection.driver !== 'sqlserver-windows' ||
    target.driver !== connection.driver ||
    (connection.baseConnectionId ?? connection.id) !==
      (target.baseConnectionId ?? target.id)
  ) {
    return res.utils.data({ reconnectRequired: true });
  }
  if (!client.isConnected()) return res.utils.notFound();
  if (client.activeQueries || client.pendingBatches || client.switchingDatabase) {
    return res.utils.error('Wait for the current database operation to finish.');
  }
  try {
    await client.changeDatabase(target);
    return res.utils.data({
      id: client.id,
      name: client.connection.name,
      connectedAt: client.connectedAt,
      lastKeepAliveAt: client.lastKeepAliveAt,
    });
  } catch (error) {
    return res.utils.error(error);
  }
}

router.post(
  '/api/connection-clients/:connectionClientId/database',
  mustHaveConnectionAccess,
  wrap(changeDatabase)
);

/**
 * Creates and connects a connectionClient
 * @param {Req} req
 * @param {Res} res
 */
async function keepAliveConnectionClient(req, res) {
  const { models, params, user } = req;

  const connectionClient = models.connectionClients.getOneById(
    params.connectionClientId
  );

  // If no connection client it was already closed
  if (!connectionClient) {
    return res.utils.notFound();
  }

  // Only the owner of the connection client can keep client alive
  const allowed = connectionClient.user.id === user.id;

  if (!allowed) {
    return res.utils.forbidden();
  }

  if (models.connectionAccesses.usesDatabaseGrants()) {
    const { id, databasePrincipal } = connectionClient.connection;
    const current = await models.getQueryConnection(id, user);
    if (!current || current.databasePrincipal !== databasePrincipal) {
      if (!connectionClient.activeQueries) {
        await models.connectionClients.disconnectForId(
          params.connectionClientId
        );
      }
      return res.utils.notFound();
    }
  }

  const keptAlive = connectionClient.keepAlive();
  if (!keptAlive) {
    // If keepAlive failed it was already closed
    // remove from in-memory store and respond with nothing
    // disconnect here is not necessary, but should be safe
    await models.connectionClients.disconnectForId(params.connectionClientId);
    return res.utils.notFound();
  }

  return res.utils.data({
    id: connectionClient.id,
    name: connectionClient.connection.name,
    connectedAt: connectionClient.connectedAt,
    lastKeepAliveAt: connectionClient.lastKeepAliveAt,
  });
}

router.put(
  '/api/connection-clients/:connectionClientId',
  mustBeAuthenticated,
  wrap(keepAliveConnectionClient)
);

/**
 * Creates and connects a connectionClient
 * @param {Req} req
 * @param {Res} res
 */
async function disconnectConnectionClient(req, res) {
  const { models, params, user } = req;
  const { connectionClientId } = params;

  const connectionClient = models.connectionClients.getOneById(
    params.connectionClientId
  );

  if (!connectionClient) return res.utils.notFound();

  // Only the owner of the connection or admin can disconnect the client
  const allowed = connectionClient.user.id === user.id || user.role === 'admin';

  if (!allowed) {
    return res.utils.forbidden();
  }

  await models.connectionClients.disconnectForId(connectionClientId);
  return res.utils.data();
}

router.delete(
  '/api/connection-clients/:connectionClientId',
  mustBeAuthenticated,
  wrap(disconnectConnectionClient)
);

export default router;
