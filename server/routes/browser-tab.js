import express from 'express';
import {
  readBrowserTabId,
  rejectReplacedTab,
} from '../middleware/browser-tab.js';
import wrap from '../lib/wrap.js';

const router = express.Router();

router.post(
  '/api/browser-tab',
  wrap(async (req, res) => {
    const key = req.session?.passport?.user?.key;
    if (!req.user || !key) return res.utils.unauthorized();
    const tabId = readBrowserTabId(req);
    if (!tabId) return res.utils.error('Invalid browser tab.');
    const claimed = await req.models.users.claimBrowserTab(
      req.user.id,
      key,
      tabId
    );
    return claimed ? res.utils.data({ active: true }) : rejectReplacedTab(res);
  })
);

export default router;
