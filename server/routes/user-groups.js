import express from 'express';
import { isValidGroupName } from '../lib/user-group.js';
import mustBeAdmin from '../middleware/must-be-admin.js';
import wrap from '../lib/wrap.js';

const router = express.Router();

function publicGroup({ id, name }, userGroups) {
  return { id, name, builtIn: userGroups.isProtected(name) };
}

async function listGroups(req, res) {
  const { userGroups } = req.models;
  return res.utils.data(
    (await userGroups.findAll()).map((group) => publicGroup(group, userGroups))
  );
}

async function createGroup(req, res) {
  if (!isValidGroupName(req.body.name)) {
    return res.utils.error('Group name must contain 1 to 80 characters.');
  }
  const { userGroups } = req.models;
  const name = req.body.name.trim();
  const { group, created } = await userGroups.transact((transaction) =>
    userGroups.ensure(name, transaction)
  );
  if (!created)
    return res.utils.error('A group with this name already exists.');
  return res.utils.data(publicGroup(group, userGroups));
}

async function removeGroup(req, res) {
  const result = await req.models.userGroups.remove(req.params.id);
  if (result === 'missing') return res.utils.notFound();
  if (result === 'built-in')
    return res.utils.error('Default groups cannot be removed.');
  if (result === 'members')
    return res.utils.error(
      'Move all members to another group before removing this group.'
    );
  if (result === 'grants')
    return res.utils.error('Revoke active grants before removing this group.');
  return res.utils.data();
}

router.get('/api/user-groups', mustBeAdmin, wrap(listGroups));
router.post('/api/user-groups', mustBeAdmin, wrap(createGroup));
router.delete('/api/user-groups/:id', mustBeAdmin, wrap(removeGroup));

export default router;
