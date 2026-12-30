import { performance } from 'node:perf_hooks';
import wrap from '../lib/wrap.js';

const label = (value, length = 255) =>
  typeof value === 'string' ? value.slice(0, length) : null;

export function auditOperation(action) {
  return wrap(async (req, res, next) => {
    const { user, models, params, body } = req;
    const kind = typeof action === 'function' ? action(req) : action;
    const isQuery = kind === 'run' || kind === 'run_selection';
    const event = await models.auditEvents.create({
      action: kind,
      userId: user?.id,
      actor: user?.email,
      connectionId: label(params.connectionId || body?.connectionId),
      databaseName: label(params.database),
      objectName: label(
        params.procedure
          ? `${params.schema}.${params.procedure}`
          : req.query.table,
        260
      ),
      batchId: label(params.batchId, 36),
      sqlText:
        user && (isQuery || kind === 'alter_procedure')
          ? label(
              isQuery ? body?.selectedText || body?.batchText : body?.script,
              Infinity
            )
          : null,
      status: 'pending',
      requestedAt: new Date(),
    });
    req.auditEventId = event.id;
    let started;
    req.startAuditedOperation = async () => {
      await models.auditEvents.update(
        { id: event.id },
        { startedAt: new Date() }
      );
      started = performance.now();
    };
    res.once('close', () => {
      if (req.auditBatchLinked) return;
      const httpStatus = res.writableFinished ? res.statusCode : null;
      const status =
        httpStatus === null
          ? 'interrupted'
          : httpStatus < 400
          ? 'finished'
          : !started && httpStatus < 500
          ? 'rejected'
          : 'error';
      models.auditEvents
        .update(isQuery ? { id: event.id, batchId: null } : { id: event.id }, {
          httpStatus,
          status,
          finishedAt: new Date(),
          durationMs:
            started === undefined
              ? null
              : Math.round(performance.now() - started),
        })
        .catch(() =>
          req.appLog.error(
            { auditEventId: event.id },
            'Could not finalize audit event'
          )
        );
    });
    next();
  });
}
