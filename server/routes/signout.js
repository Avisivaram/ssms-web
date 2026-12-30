import '../typedefs.js';
import express from 'express';
import wrap from '../lib/wrap.js';
import {
  rejectReplacedTab,
  requireActiveBrowserTab,
} from '../middleware/browser-tab.js';
const router = express.Router();

/**
 * Clear out session regardless of auth strategy
 * @param {Req} req
 * @param {Res} res
 */
async function handleSignout(req, res) {
  const sessionUser = req.session?.passport?.user;
  if (sessionUser?.id && sessionUser.key) {
    const revoked = await req.models.users.revokeBrowserSession(
      sessionUser.id,
      sessionUser.key,
      req.activeBrowserTab ?? null
    );
    if (!revoked) return rejectReplacedTab(res);
  }
  if (req.session) {
    await new Promise((resolve, reject) =>
      req.session.destroy((error) => (error ? reject(error) : resolve()))
    );
  }
  res.clearCookie(req.config.get('cookieName'));
  return res.utils.data('signout', {});
}

router.get('/api/signout', requireActiveBrowserTab, wrap(handleSignout));

export default router;
