/* eslint-disable no-await-in-loop */
import ConnectionClient from './connection-client.js';
import DatabaseSessionLostError from './database-session-lost-error.js';
import { captureCsvRows, MAX_EXCEL_ROWS } from './csv-capture.js';

// Stateless drivers close the session after each statement. A standalone USE
// that completed successfully still provides a valid target for the next run.
function standaloneUseDatabase(sql) {
  const match = /^\s*USE\s+(?:\[((?:[^\]]|\]\])+)\]|"((?:[^"]|"")+)"|([\p{L}_][\p{L}\p{N}_@$#]*))\s*;?\s*$/iu.exec(
    sql
  );
  return match?.[1]?.replace(/\]\]/g, ']') ??
    match?.[2]?.replace(/""/g, '"') ??
    match?.[3];
}

/**
 * Execute a query using batch/statement infrastructure
 * Batch must already be created.
 * @param {Object} config
 * @param {import('../models/index')} models
 * @param {import('./webhooks')} webhooks
 * @param {string} batchId
 */
export async function executeBatch(
  config,
  models,
  webhooks,
  batchId,
  signal,
  downloadRows
) {
  const batch = await models.batches.findOneById(batchId);
  const user = await models.users.findOneById(batch.userId);
  const connection = await models.getQueryConnection(batch.connectionId, user);
  const excel = downloadRows === 'excel';
  const captureLimit = { excel: MAX_EXCEL_ROWS + 1, all: Infinity, 1000: 1000 }[
    downloadRows
  ];

  // Initialize inside the first statement so connection failures appear in its output.
  let connectionClient = batch.connectionClientId
    ? models.connectionClients.getOneById(batch.connectionClientId)
    : undefined;
  let disconnectOnFinish = false;

  // run statements
  const batchStartTime = new Date();
  if (!connection?.isAsynchronous) {
    await models.auditEvents.startBatch(batchId, batchStartTime);
  }
  let stopTime;
  let queryResult;
  let status = 'finished';
  let statementStartTime;
  let failedStatementId;
  let ranPossibleUse = false;
  let statelessDatabase;
  const syncDatabase =
    config.get('sqlServerOnly') &&
    ['sqlserver', 'sqlserver-windows'].includes(connection?.driver) &&
    models.connectionAccesses.hasFullDatabaseAccess(user);
  for (const statement of batch.statements) {
    if (signal?.aborted) {
      status = 'cancelled';
      break;
    }
    statementStartTime = new Date();
    const capture = downloadRows
      ? captureCsvRows(config, statement.id, captureLimit, excel)
      : undefined;
    try {
      await models.statements.updateStarted(statement.id, statementStartTime);
      signal?.throwIfAborted();
      if (!connection) {
        throw new Error('Database access is no longer available.');
      }
      if (models.connectionAccesses.usesDatabaseGrants()) {
        const current = await models.getQueryConnection(
          batch.connectionId,
          await models.users.findOneById(batch.userId)
        );
        if (
          !current ||
          current.databasePrincipal !== connection.databasePrincipal ||
          (connectionClient &&
            connectionClient.connection.databasePrincipal !==
              connection.databasePrincipal)
        ) {
          throw new Error(
            'Database permissions changed. Reconnect before running the query again.'
          );
        }
      }
      if (batch.connectionClientId && !connectionClient?.isConnected()) {
        throw new Error(
          'Database session disconnected. Temporary tables from that session are no longer available.'
        );
      }
      if (!connectionClient) {
        connectionClient = new ConnectionClient(connection, user);
        if (connectionClient.Client && !connectionClient.isConnected()) {
          await connectionClient.connect();
          disconnectOnFinish = true;
        }
      }
      const input = connectionClient.driver['asynchronous']
        ? statement.executionId
        : statement.statementText;
      if (syncDatabase && /\buse\b/i.test(input)) {
        ranPossibleUse = true;
      }
      queryResult = await connectionClient.runQuery(
        input,
        (message) => models.statements.addMessage(statement.id, message),
        signal,
        capture
      );
      if (syncDatabase && !connectionClient.isConnected()) {
        statelessDatabase = standaloneUseDatabase(input) ?? statelessDatabase;
      }
      capture?.finish();
      stopTime = new Date();
      await models.statements.updateFinished(
        statement.id,
        queryResult,
        stopTime,
        stopTime - statementStartTime
      );
      webhooks.statementFinished(user, connection, batch, statement.id);
    } catch (error) {
      await capture
        ?.discard()
        .catch(() =>
          models.statements.addMessage(
            statement.id,
            'Could not remove the partial query export.'
          )
        );
      stopTime = new Date();
      const sessionLost = error instanceof DatabaseSessionLostError;
      const cancelled =
        signal?.aborted &&
        (error === signal.reason ||
          (sessionLost && error.cause === signal.reason));
      if (sessionLost) {
        models.statements.addMessage(
          statement.id,
          cancelled
            ? error.message
            : 'The unusable database session was disconnected. Temporary tables from that session are no longer available. The next run will open a new session.'
        );
        if (batch.connectionClientId) {
          await models.connectionClients.disconnectForId(
            batch.connectionClientId
          );
        } else {
          await connectionClient.disconnect();
          disconnectOnFinish = false;
        }
      }
      if (cancelled) {
        status = 'cancelled';
        await models.statements.updateCancelled(
          statement.id,
          stopTime,
          stopTime - statementStartTime
        );
        webhooks.statementCancelled(user, connection, batch, statement.id);
        break;
      }
      status = 'error';

      await models.statements.updateErrored(
        statement.id,
        {
          title: error.message,
        },
        stopTime,
        stopTime - statementStartTime
      );

      await models.statements.updateErrorQueuedToCancelled(batchId);
      failedStatementId = statement.id;
      break;
    }
  }
  stopTime = new Date();

  if (status === 'cancelled') {
    await models.statements.updateErrorQueuedToCancelled(batchId);
  }
  let selectedConnectionId;
  if (ranPossibleUse && connectionClient) {
    try {
      const database = connectionClient.isConnected()
        ? await connectionClient.getCurrentDatabase()
        : statelessDatabase;
      const target =
        database &&
        (await models.getChangedDatabaseTarget(connection, database, user));
      if (target) {
        selectedConnectionId = target.id;
        // Keep the physical session, but accept the new picker ID for later runs.
        Object.assign(connectionClient.connection, target);
      }
    } catch {
      // A failed metadata lookup must not change the submitted SQL's outcome.
    }
  }
  const finalBatch = await models.batches.update(batch.id, {
    status,
    stopTime,
    durationMs: stopTime - batchStartTime,
    selectedConnectionId,
  });
  if (failedStatementId) {
    webhooks.statementFinished(user, connection, finalBatch, failedStatementId);
  }

  if (disconnectOnFinish) {
    await connectionClient.disconnect();
  }

  webhooks.batchFinished(user, connection, finalBatch);
}

/**
 * Execute a query using batch/statement infrastructure
 * Batch must already be created.
 * @param {Object} config
 * @param {import('../models/index')} models
 * @param {import('./webhooks')} webhooks
 * @param {string} batchId
 */
export async function executeCancellableBatch(
  config,
  models,
  webhooks,
  batchId
) {
  const batch = await models.batches.findOneById(batchId);
  const user = await models.users.findOneById(batch.userId);
  const connection = await models.connections.findOneById(batch.connectionId);

  // Get existing connectionClient if one was specified to use per batch
  // Otherwise create a new one and connect it if the ConnectionClient supports it.
  // If a new connectionClient was created *and* connected, take note to disconnect later
  let connectionClient;
  let disconnectOnFinish = false;
  if (batch.connectionClientId) {
    connectionClient = models.connectionClients.getOneById(
      batch.connectionClientId
    );
    if (!connectionClient) {
      throw new Error('Connection client disconnected');
    }
  } else {
    connectionClient = new ConnectionClient(connection, user);
    // If connectionClient supports the "Client" driver,
    // and it is not connected, connect it
    if (connectionClient.Client && !connectionClient.isConnected()) {
      await connectionClient.connect();
      disconnectOnFinish = true;
    }
  }

  // run statements
  const batchStartTime = new Date();
  await models.auditEvents.startBatch(batchId, batchStartTime);
  let executionId;
  let statementStartTime;
  let stopTime;
  let statementError;
  for (const statement of batch.statements) {
    try {
      statementStartTime = new Date();
      await models.statements.updateStarted(statement.id, statementStartTime);
      if (connectionClient.driver['asynchronous']) {
        // Set execution ID ASAP to enable cancellation
        executionId = await connectionClient.startQueryExecution(
          statement.statementText
        );

        await models.statements.updateExecutionId(statement.id, executionId);
      }
    } catch (error) {
      statementError = error;
      stopTime = new Date();

      await models.statements.updateErrored(
        statement.id,
        {
          title: error.message,
        },
        stopTime,
        stopTime - statementStartTime
      );

      const updatedBatch = await models.batches.update(batch.id, {
        status: 'error',
        stopTime,
        durationMs: stopTime - batchStartTime,
      });
      webhooks.statementFinished(user, connection, updatedBatch, statement.id);
      break;
    }
  }
  if (statementError) {
    await models.statements.updateErrorQueuedToCancelled(batchId);
  }
  if (disconnectOnFinish) {
    await connectionClient.disconnect();
  }

  const finalBatch = await models.batches.findOneById(batchId);
  webhooks.batchFinished(user, connection, finalBatch);
}
