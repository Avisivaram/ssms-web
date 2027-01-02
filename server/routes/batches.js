import '../typedefs.js';
import moment from 'moment';
import mustBeAuthenticated from '../middleware/must-be-authenticated.js';
import { executeBatch, executeCancellableBatch } from '../lib/execute-batch.js';
import { cancelBatch } from '../lib/cancel-batch.js';
import wrap from '../lib/wrap.js';
import mustHaveConnectionAccess from '../middleware/must-have-connection-access.js';
import express from 'express';
import { auditOperation } from '../middleware/audit-operation.js';
const router = express.Router();

/**
 * Create batch
 * @param {Req} req
 * @param {Res} res
 */
async function create(req, res) {
  const { config, models, body, user, appLog, webhooks } = req;
  const {
    queryId,
    name,
    connectionId,
    connectionClientId,
    batchText,
    selectedText,
    chart,
    downloadRows,
  } = body;

  const sqlText = selectedText || batchText;
  if (typeof sqlText !== 'string' || !sqlText.trim()) {
    return res.utils.error('Enter SQL to execute.');
  }
  const connection = await models.getQueryConnection(connectionId, user);
  if (!connection) {
    return res.utils.notFound();
  }
  if (downloadRows !== undefined) {
    if (!config.get('allowCsvDownload')) return res.utils.forbidden();
    if (
      !['1000', 'all', 'excel'].includes(downloadRows) ||
      !['sqlserver', 'sqlserver-windows'].includes(connection.driver)
    ) {
      return res.utils.error('Choose a valid SQL Server download mode.');
    }
  }
  let client;
  if (config.get('sqlServerOnly') && connectionClientId) {
    client = models.connectionClients.getOneById(connectionClientId);
    if (
      !client ||
      client.user.id !== user.id ||
      client.connection.id !== connectionId ||
      client.connection.databasePrincipal !== connection.databasePrincipal
    ) {
      return res.utils.forbidden();
    }
    if (client.switchingDatabase) {
      return res.utils.error('Wait for the database switch to finish.');
    }
    client.pendingBatches = (client.pendingBatches ?? 0) + 1;
  }
  const releaseClient = () => {
    if (client) client.pendingBatches--;
  };

  const batch = {
    queryId,
    name,
    connectionId,
    connectionClientId,
    batchText,
    selectedText,
    chart,
    userId: user.id,
  };

  let newBatch;
  try {
    newBatch = await models.batches.create(
      batch,
      connection.driver,
      req.auditEventId,
      connection.database || null
    );
    req.auditBatchLinked = true;
    webhooks.batchCreated(user, connection, newBatch);
    for (const statement of newBatch.statements) {
      webhooks.statementCreated(user, connection, newBatch, statement);
    }
  } catch (error) {
    releaseClient();
    throw error;
  }

  // Run batch, but don't wait for it to send response
  // Client will get status via polling or perhaps some future event mechanism
  if (newBatch.status !== 'error') {
    if (connection.isAsynchronous) {
      // Wait for all execution IDs to be available for cancellation
      await executeCancellableBatch(
        config,
        models,
        webhooks,
        newBatch.id
      ).catch((error) => appLog.error(error));
    }
    const controller =
      connection.supportsCancellation && !connection.isAsynchronous
        ? new AbortController()
        : undefined;
    if (controller) {
      models.batches.activeExecutions.set(newBatch.id, controller);
    }
    executeBatch(
      config,
      models,
      webhooks,
      newBatch.id,
      controller?.signal,
      downloadRows
    )
      .catch(async (error) => {
        appLog.error(error);
        await models.auditEvents.update(
          { id: req.auditEventId, status: 'pending' },
          { status: 'error', finishedAt: new Date() }
        );
      })
      .catch(() =>
        appLog.error(
          { auditEventId: req.auditEventId },
          'Could not finalize query audit event'
        )
      )
      .finally(() => {
        models.batches.activeExecutions.delete(newBatch.id);
        releaseClient();
      });
  } else {
    releaseClient();
  }

  return res.utils.data({
    ...newBatch,
    supportsCancellation: connection.supportsCancellation,
  });
}

router.post(
  '/api/batches',
  auditOperation((req) => (req.body?.selectedText ? 'run_selection' : 'run')),
  mustBeAuthenticated,
  mustHaveConnectionAccess,
  wrap(create)
);

/**
 * List batches.
 * Restricted to batches for the currently logged in user
 * @param {Req} req
 * @param {Res} res
 */
async function list(req, res) {
  const { models, user, query } = req;
  const { queryId, includeStatements } = query;

  let batches;
  if (queryId) {
    const cleanedQueryId = queryId === 'null' ? null : queryId;
    let cleanedIncludeStatements = false;
    if (includeStatements) {
      cleanedIncludeStatements =
        includeStatements.toString().toLowerCase().trim() === 'true';
    }

    batches = await models.batches.findAllForUserQuery(
      user,
      cleanedQueryId,
      cleanedIncludeStatements
    );
  } else {
    batches = await models.batches.findAllForUser(user);
  }

  batches.forEach((batch) => {
    batch.startTimeCalendar = moment(batch.startTime).calendar();
    batch.stopTimeCalendar = moment(batch.stopTime).calendar();
    batch.createdAtCalendar = moment(batch.createdAt).calendar();
  });

  return res.utils.data(batches);
}

router.get('/api/batches', mustBeAuthenticated, wrap(list));

async function batchToReq(req, res, next) {
  try {
    const { models, user, params } = req;
    const batch = await models.batches.findOneById(params.batchId);

    if (!batch) {
      return res.utils.notFound();
    }

    if (batch.userId !== user.id.toString()) {
      return res.utils.forbidden();
    }

    req.batch = batch;
    return next();
  } catch (error) {
    return next(error);
  }
}

/**
 * Get batch by id.
 * Only batches created by that user are permitted.
 * Eventually this may need to expand to basing this on whether user has access to that query and/or connection
 * @param {Req} req
 * @param {Res} res
 */
async function getBatch(req, res) {
  const { batch, models } = req;
  if (
    batch.status === 'started' &&
    models.batches.activeExecutions.has(batch.id)
  ) {
    return res.utils.data({ ...batch, supportsCancellation: true });
  }
  if (
    (batch.status === 'cancelled' || batch.status === 'error') &&
    batch.connectionClientId
  ) {
    const client = models.connectionClients.getOneById(
      batch.connectionClientId
    );
    if (!client?.isConnected()) {
      return res.utils.data({ ...batch, databaseSessionEnded: true });
    }
  }
  return res.utils.data(batch);
}

router.get(
  '/api/batches/:batchId',
  mustBeAuthenticated,
  batchToReq,
  wrap(getBatch)
);

/**
 * Get statements for batch.
 * Only statements from batch created by that user are permitted.
 * Eventually this may need to expand to basing this on whether user has access to that query and/or connection
 *
 * @param {Req} req
 * @param {Res} res
 */
async function getBatchStatements(req, res) {
  const { batch } = req;
  return res.utils.data(batch.statements);
}

router.get(
  '/api/batches/:batchId/statements',
  mustBeAuthenticated,
  batchToReq,
  wrap(getBatchStatements)
);

/**
 * Cancel batch
 * @param {Req} req
 * @param {Res} res
 */
async function cancel(req, res) {
  const { models, webhooks, batch } = req;
  const controller = models.batches.activeExecutions.get(batch.id);
  if (controller) {
    controller.abort();
    return res.utils.data(batch);
  }

  const connection = await models.connections.findOneById(batch.connectionId);
  if (!connection?.supportsCancellation) {
    return res.utils.error(
      'Cancel batch is only available to drivers that support cancellation'
    );
  }

  if (connection.isAsynchronous && batch.status === 'started') {
    await cancelBatch(models, webhooks, batch.id);
  }
  return res.utils.data(await models.batches.findOneById(batch.id));
}

router.put(
  '/api/batches/:batchId/cancel',
  auditOperation('cancel_request'),
  mustBeAuthenticated,
  batchToReq,
  wrap(cancel)
);

export default router;
