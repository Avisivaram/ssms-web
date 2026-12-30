import '../typedefs.js';
import mustBeAdmin from '../middleware/must-be-admin.js';
import mustBeAuthenticated from '../middleware/must-be-authenticated.js';
import wrap from '../lib/wrap.js';
import { isValidGroupName } from '../lib/user-group.js';
import express from 'express';
const router = express.Router();

function cleanUser(req, user) {
  if (!user) {
    return user;
  }

  // If admin, remove passhash and return full user object
  if (req.user.role === 'admin') {
    const { passhash, ...rest } = user;
    return rest;
  }

  // Otherwise send back a minimal object
  const { id, name, email, ldapId, role, createdAt, updatedAt } = user;
  return { id, name, email, ldapId, role, createdAt, updatedAt };
}

/**
 * @param {Req} req
 * @param {Res} res
 */
async function listUsers(req, res) {
  const { models } = req;
  const users = await models.users.findAll();
  const cleaned = users.map((u) => cleanUser(req, u));
  return res.utils.data(cleaned);
}

/**
 * @param {Req} req
 * @param {Res} res
 */
async function createUser(req, res) {
  const { models, webhooks, body, config } = req;
  if (body.groupName !== undefined && !isValidGroupName(body.groupName)) {
    return res.utils.error('Group name must contain 1 to 80 characters');
  }

  // Keep the stored login key compatible with existing accounts and auth providers.
  const userId = body.userId ?? body.email;
  if (typeof userId !== 'string' || !userId.trim()) {
    return res.utils.error('User ID is required');
  }
  if (config.get('userpassAuthDisabled') && body.password !== undefined) {
    return res.utils.forbidden();
  }
  if (
    body.password !== undefined &&
    (typeof body.password !== 'string' || !body.password)
  ) {
    return res.utils.error(
      'Enter a non-empty initial password or leave it unset'
    );
  }
  const login = userId.trim().toLowerCase();
  if (await models.users.findOneByEmail(login)) {
    return res.utils.error('User ID already exists');
  }

  // Only accept certain fields
  const user = await models.users.create({
    email: login,
    password: body.password,
    ldapId: body.ldapId,
    role: body.role,
    groupName: body.groupName?.trim(),
    name: body.name,
    data: body.data,
    syncAuthRole: Boolean(body.syncAuthRole),
  });

  webhooks.userCreated(user);

  return res.utils.data(cleanUser(req, user));
}

/**
 * @param {Req} req
 * @param {Res} res
 */
async function getUser(req, res) {
  const { params, models } = req;
  const foundUser = await models.users.findOneById(params.id);
  return res.utils.data(cleanUser(req, foundUser));
}

/**
 * @param {Req} req
 * @param {Res} res
 */
async function updateUser(req, res) {
  const { params, body, user, models, config } = req;
  if (
    config.get('userpassAuthDisabled') &&
    (body.password !== undefined || body.passwordResetId !== undefined)
  ) {
    return res.utils.forbidden();
  }
  const { groupName } = body;
  if (groupName !== undefined) {
    if (user.role !== 'admin') {
      return res.utils.forbidden();
    }
    if (!isValidGroupName(groupName)) {
      return res.utils.error('Group name must contain 1 to 80 characters');
    }
  }

  // Users can update a subset of themselves
  if (user.id === params.id) {
    const {
      name,
      email,
      userId,
      password,
      groupName: selfGroupName,
      ...rest
    } = body;

    if (Object.keys(rest).length > 0) {
      return res.utils.error(
        'Only name, User ID, password, and (for admins) group may be updated for self'
      );
    }

    const login = userId ?? email;
    if (login !== undefined && (typeof login !== 'string' || !login.trim())) {
      return res.utils.error('User ID is required');
    }
    if (login !== undefined) {
      const existingUser = await models.users.findOneByEmail(login.trim());
      if (existingUser && existingUser.id !== user.id) {
        return res.utils.error('User ID already exists');
      }
    }

    const updatedUser = await models.users.update(params.id, {
      name,
      email: login?.trim(),
      password,
      groupName: selfGroupName?.trim(),
    });
    return res.utils.data(cleanUser(req, updatedUser));
  }

  // If user is not updating self, the user doing the update must be an admin
  if (user.role !== 'admin') {
    return res.utils.forbidden();
  }

  const updateUser = await models.users.findOneById(params.id);
  if (!updateUser) {
    return res.utils.error('user not found');
  }

  // this route could handle potentially different kinds of updates
  // only update user properties that are explicitly allowed to be updated and present
  const {
    role,
    passwordResetId,
    name,
    email,
    data,
    disabled,
    syncAuthRole,
    ldapId,
  } = body;

  const update = {
    role,
    groupName: groupName?.trim(),
    passwordResetId,
    name,
    email: typeof email === 'string' ? email.toLowerCase() : email,
    data,
    disabled,
    syncAuthRole,
    ldapId,
  };

  const updatedUser = await models.users.update(params.id, update);
  return res.utils.data(cleanUser(req, updatedUser));
}

/**
 * @param {Req} req
 * @param {Res} res
 */
async function deleteUser(req, res) {
  const { models } = req;
  if (req.user.id === req.params.id) {
    return res.utils.error("You can't delete yourself");
  }
  await models.users.removeById(req.params.id);
  return res.utils.data();
}

router.get('/api/users', mustBeAuthenticated, wrap(listUsers));
router.post('/api/users', mustBeAdmin, wrap(createUser));
router.get('/api/users/:id', mustBeAuthenticated, wrap(getUser));
router.put('/api/users/:id', mustBeAuthenticated, wrap(updateUser));
router.delete('/api/users/:id', mustBeAdmin, wrap(deleteUser));

export default router;
