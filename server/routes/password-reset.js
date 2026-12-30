import '../typedefs.js';
import wrap from '../lib/wrap.js';
import express from 'express';
const router = express.Router();

/**
 * This route used to set new password given a passwordResetId
 * This route doesn't fit API REST conventions used elsewhere in app
 * @param {Req} req
 * @param {Res} res
 */
async function handlePasswordReset(req, res) {
  const { config, models } = req;
  if (config.get('userpassAuthDisabled')) {
    return res.utils.forbidden();
  }
  const user = await models.users.findOneByPasswordResetId(
    req.params.passwordResetId
  );

  if (!user) {
    return res.utils.error('Password reset permissions not found');
  }
  const userId = req.body.userId ?? req.body.email;
  if (
    typeof userId !== 'string' ||
    userId.trim().toLowerCase() !== user.email
  ) {
    return res.utils.error('Incorrect User ID');
  }
  if (typeof req.body.password !== 'string' || !req.body.password) {
    return res.utils.error('Password is required');
  }
  if (req.body.password !== req.body.passwordConfirmation) {
    return res.utils.error('Passwords do not match');
  }
  const changes = {
    password: req.body.password,
    passwordResetId: null,
  };
  await models.users.update(user.id, changes);
  return res.utils.data();
}

router.post('/api/password-reset/:passwordResetId', wrap(handlePasswordReset));

export default router;
