import express from 'express';
import mustBeAdmin from '../middleware/must-be-admin.js';
import wrap from '../lib/wrap.js';

const router = express.Router();
const eventId = /^[0-9a-f-]{36}$/i;

router.get(
  '/api/audit-events',
  mustBeAdmin,
  wrap(async (req, res) => {
    const { before, beforeId } = req.query;
    const date = typeof before === 'string' ? new Date(before) : null;
    if (
      (before !== undefined || beforeId !== undefined) &&
      (!date || Number.isNaN(date.getTime()) || !eventId.test(beforeId))
    ) {
      return res.utils.error('Invalid audit cursor.');
    }
    res.set('Cache-Control', 'no-store');
    return res.utils.data(await req.models.auditEvents.list(date, beforeId));
  })
);

router.get(
  '/api/audit-events/:id',
  mustBeAdmin,
  wrap(async (req, res) => {
    const { id } = req.params;
    if (!eventId.test(id)) return res.utils.notFound();
    res.set('Cache-Control', 'no-store');
    const event = await req.models.auditEvents.detail(id);
    return event ? res.utils.data(event) : res.utils.notFound();
  })
);

export default router;
