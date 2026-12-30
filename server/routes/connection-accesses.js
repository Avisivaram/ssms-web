import '../typedefs.js';
import { createHash, randomUUID } from 'node:crypto';
import drivers from '../drivers/index.js';
import { DATABASE_PERMISSIONS } from '../drivers/sqlserver/database-access.js';
import { databaseGrantId } from '../models/connection-accesses.js';
import consts from '../lib/consts.js';
import { ADMINISTRATORS_GROUP } from '../lib/user-group.js';
import mustBeAdmin from '../middleware/must-be-admin.js';
import mustBeAuthenticated from '../middleware/must-be-authenticated.js';
import wrap from '../lib/wrap.js';
import express from 'express';
const router = express.Router();

function normalizePermissions(permissions) {
  if (
    !Array.isArray(permissions) ||
    !permissions.length ||
    permissions.some((permission) => !DATABASE_PERMISSIONS.includes(permission))
  ) {
    return null;
  }
  return DATABASE_PERMISSIONS.filter((permission) =>
    permissions.includes(permission)
  );
}

async function withGrantUpdate(req, res, update) {
  const { grantUpdates } = req.models.connectionAccesses;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.utils.notFound();
  if (grantUpdates.has(id))
    return res.utils.error('This database grant is being updated. Try again.');
  grantUpdates.add(id);
  try {
    const grant = await req.models.connectionAccesses.findOneById(id);
    return grant ? await update(req, res, grant) : res.utils.notFound();
  } finally {
    grantUpdates.delete(id);
  }
}

async function disconnectIdleGrantClients(models, grant) {
  const clients = models.connectionClients
    .findAll()
    .filter(
      (client) =>
        client.connection.id === databaseGrantId(grant) &&
        client.connection.databasePrincipal === grant.databasePrincipal &&
        !client.activeQueries
    );
  await Promise.all(
    clients.map((client) => models.connectionClients.disconnectForId(client.id))
  );
}

function publicGrant(grant) {
  if (!grant) return grant;
  const { databasePrincipal, databaseGrantKey, defaultGroupKey, ...data } =
    grant.toJSON();
  return { ...data, isGroupDefault: Boolean(defaultGroupKey) };
}

async function setDefaultDatabase(req, res) {
  const { models, body } = req;
  if (!models.connectionAccesses.usesDatabaseGrants())
    return res.utils.notFound();
  const { groupName, grantId } = body;
  if (
    typeof groupName !== 'string' ||
    !groupName.trim() ||
    groupName.length > 80 ||
    (grantId !== null && (!Number.isSafeInteger(grantId) || grantId < 1))
  ) {
    return res.utils.error('Select a user group and a valid database grant.');
  }
  if (grantId !== null) {
    const grant = await models.connectionAccesses.findOneById(grantId);
    const connection =
      grant && (await models.connections.findOneById(grant.connectionId));
    if (
      grant?.groupName !== groupName ||
      !grant.databaseName ||
      !grant.databasePrincipal ||
      !grant.databaseGrantKey ||
      new Date(grant.expiryDate).getTime() <= Date.now() ||
      !drivers[connection?.driver]?.supportsDatabaseGrants
    ) {
      return res.utils.error(
        'The default must be an active database grant for this group.'
      );
    }
  }
  await models.connectionAccesses.setDefaultDatabase(groupName, grantId);
  return res.utils.data({ grantId });
}

router.put(
  '/api/connection-accesses/default-database',
  mustBeAdmin,
  wrap(setDefaultDatabase)
);

async function listGrantDatabases(req, res) {
  if (!req.models.connectionAccesses.usesDatabaseGrants()) {
    return res.utils.notFound();
  }
  const connection = await req.models.connections.findOneById(
    req.params.connectionId
  );
  const driver = drivers[connection?.driver];
  if (!driver?.supportsDatabaseGrants) {
    return res.utils.error(
      'Select a supported Windows-authenticated SQL Server connection.'
    );
  }
  const databases = await driver.listGrantDatabases(connection);
  return res.utils.data(
    databases.filter(
      (name) => !req.models.connectionAccesses.isAppStorageDatabase(name)
    )
  );
}

router.get(
  '/api/connection-accesses/databases/:connectionId',
  mustBeAdmin,
  wrap(listGrantDatabases)
);

async function createDatabaseGrant(req, res) {
  const { body, models } = req;
  const { connectionId, databaseName } = body;
  const groupName =
    typeof body.groupName === 'string' ? body.groupName.trim() : '';
  const databasePermissions = normalizePermissions(body.databasePermissions);
  if (
    !groupName ||
    groupName.length > 80 ||
    typeof databaseName !== 'string' ||
    !databaseName ||
    databaseName.length > 128 ||
    typeof connectionId !== 'string' ||
    !databasePermissions
  ) {
    return res.utils.error(
      'Select a connection, database, user group, and at least one permission.'
    );
  }
  const group = await models.userGroups.findByName(groupName);
  if (!group) {
    return res.utils.error('User group does not exist');
  }
  if (group.name === ADMINISTRATORS_GROUP) {
    return res.utils.error('Administrators already have full database access.');
  }
  const connection = await models.connections.findOneById(connectionId);
  const driver = drivers[connection?.driver];
  if (
    !driver?.supportsDatabaseGrants ||
    models.connectionAccesses.isAppStorageDatabase(databaseName) ||
    !(await driver.listGrantDatabases(connection)).includes(databaseName)
  ) {
    return res.utils.error(
      'The selected database does not support scoped grants.'
    );
  }
  const existing = await models.connectionAccesses.findAllActiveByGroupName(
    groupName
  );
  if (
    existing.some(
      (grant) =>
        grant.connectionId === connectionId &&
        grant.databaseName === databaseName
    )
  ) {
    return res.utils.error('This group already has a grant for that database.');
  }
  const databasePrincipal = 'ssmsweb_' + randomUUID().replace(/-/g, '');
  const databaseGrantKey = createHash('sha256')
    .update(JSON.stringify([connectionId, databaseName, groupName]))
    .digest('hex');

  await driver.grantDatabaseAccess(
    connection,
    databaseName,
    databasePrincipal,
    databasePermissions
  );
  try {
    const access = await models.connectionAccesses.create({
      connectionId,
      connectionName: connection.name,
      groupName,
      groupId: group.id,
      databasePrincipal,
      databaseGrantKey,
      databaseName,
      databasePermissions,
    });
    return res.utils.data(publicGrant(access));
  } catch (error) {
    await driver.revokeDatabaseAccess(
      connection,
      databaseName,
      databasePrincipal
    );
    throw error;
  }
}

// TODO - Separate out validation from saving to prevent having to intercept save error and respond accordingly

/**
 * @param {Req} req
 * @param {Res} res
 */
async function listConnectionAccesses(req, res) {
  const { models } = req;
  if (req.config.get('sqlServerOnly') && req.user.role !== 'admin') {
    return res.utils.forbidden();
  }
  const { includeInactives } = req.query;
  let connectionAccesses;
  if (includeInactives) {
    connectionAccesses = await models.connectionAccesses.findAll();
  } else {
    connectionAccesses = await models.connectionAccesses.findAllActive();
  }
  return res.utils.data(connectionAccesses.map(publicGrant));
}

router.get(
  '/api/connection-accesses',
  mustBeAuthenticated,
  wrap(listConnectionAccesses)
);

/**
 * @param {Req} req
 * @param {Res} res
 */
async function getConnectionAccess(req, res) {
  const { models } = req;
  if (req.config.get('sqlServerOnly') && req.user.role !== 'admin') {
    return res.utils.forbidden();
  }
  const connectionAccess = await models.connectionAccesses.findOneById(
    req.params.id
  );
  return res.utils.data(publicGrant(connectionAccess));
}

router.get(
  '/api/connection-accesses/:id',
  mustBeAuthenticated,
  wrap(getConnectionAccess)
);

/**
 * @param {Req} req
 * @param {Res} res
 */
async function createConnectionAccess(req, res) {
  const { models, config, body } = req;

  if (models.connectionAccesses.usesDatabaseGrants()) {
    return createDatabaseGrant(req, res);
  }

  if (config.get('sqlServerOnly')) {
    const groupName =
      typeof body.groupName === 'string' ? body.groupName.trim() : '';
    if (body.userId !== undefined || !groupName || groupName.length > 80) {
      return res.utils.error('Select a user group');
    }
    const group = await models.userGroups.findByName(groupName);
    if (!group) {
      return res.utils.error('User group does not exist');
    }
    const connection =
      body.connectionId === consts.EVERY_CONNECTION_ID
        ? { id: consts.EVERY_CONNECTION_ID, name: consts.EVERY_CONNECTION_NAME }
        : body.connectionId &&
          (await models.connections.findOneById(body.connectionId));
    if (!connection) {
      return res.utils.error('Connection does not exist');
    }
    const activeAccess =
      await models.connectionAccesses.findActiveForConnectionAndUser(
        connection.id,
        { groupName }
      );
    if (activeAccess) {
      return res.utils.error('Group has active access to connection');
    }
    const access = await models.connectionAccesses.create({
      connectionId: connection.id,
      connectionName: connection.name,
      groupName,
      groupId: group.id,
      duration: body.duration,
    });
    return res.utils.data(access);
  }

  let user = {
    id: consts.EVERYONE_ID,
    email: consts.EVERYONE_EMAIL,
  };
  let connection = {
    id: consts.EVERY_CONNECTION_ID,
    name: consts.EVERY_CONNECTION_NAME,
  };

  if (req.body.userId !== consts.EVERYONE_ID) {
    user = await models.users.findOneById(req.body.userId);
    if (!user) {
      return res.utils.error('User does not exist');
    }
    if (user.role === 'admin') {
      return res.utils.error(
        'User is admin and already has access to connection'
      );
    }
  }
  if (req.body.connectionId !== consts.EVERY_CONNECTION_ID) {
    connection = await models.connections.findOneById(req.body.connectionId);
    if (!connection) {
      return res.utils.error('Connection does not exist');
    }
  }
  let activeAccess =
    await models.connectionAccesses.findOneActiveByConnectionIdAndUserId(
      req.body.connectionId,
      req.body.userId
    );
  if (activeAccess) {
    return res.utils.error('User has active access to connection');
  }
  let connectionAccess = await models.connectionAccesses.create({
    connectionId: req.body.connectionId,
    connectionName: connection.name,
    userId: req.body.userId,
    userEmail: user.email,
    duration: req.body.duration,
  });
  return res.utils.data(connectionAccess);
}

router.post(
  '/api/connection-accesses',
  mustBeAdmin,
  wrap(createConnectionAccess)
);

/**
 * @param {Req} req
 * @param {Res} res
 */
async function updateDatabaseGrant(req, res, grant) {
  const { models } = req;
  if (
    !models.connectionAccesses.usesDatabaseGrants() ||
    !grant.databaseGrantKey ||
    !grant.databasePrincipal ||
    new Date(grant.expiryDate).getTime() <= Date.now()
  ) {
    return res.utils.notFound();
  }
  if (grant.groupName === ADMINISTRATORS_GROUP) {
    return res.utils.error('Administrators already have full database access.');
  }
  const permissions = normalizePermissions(req.body.databasePermissions);
  if (!permissions)
    return res.utils.error('Select at least one valid database permission.');
  const current = grant.databasePermissions ?? [];
  if (
    permissions.length === current.length &&
    permissions.every((permission) => current.includes(permission))
  ) {
    return res.utils.data(publicGrant(grant));
  }
  const connection = await models.connections.findOneById(grant.connectionId);
  const driver = drivers[connection?.driver];
  if (!driver?.supportsDatabaseGrants) {
    return res.utils.error('The original connection is unavailable.');
  }
  const principal = 'ssmsweb_' + randomUUID().replace(/-/g, '');
  await driver.grantDatabaseAccess(
    connection,
    grant.databaseName,
    principal,
    permissions,
    grant.databasePrincipal
  );
  let updated;
  try {
    updated = await models.connectionAccesses.replaceDatabasePrincipal(
      grant,
      principal,
      permissions
    );
  } catch (error) {
    // If writing app storage fails, the old principal stays revoked. Never
    // restore permissions to an identity that the admin just replaced.
    await driver.revokeDatabaseAccess(
      connection,
      grant.databaseName,
      principal
    );
    throw error;
  } finally {
    await disconnectIdleGrantClients(models, grant);
  }
  return res.utils.data(publicGrant(updated));
}

router.put(
  '/api/connection-accesses/:id',
  mustBeAdmin,
  wrap((req, res) => withGrantUpdate(req, res, updateDatabaseGrant))
);

async function expireConnectionAccess(req, res, grant) {
  const { models } = req;
  if (grant.databasePrincipal) {
    const connection = await models.connections.findOneById(grant.connectionId);
    const driver = drivers[connection?.driver];
    if (!driver?.supportsDatabaseGrants) {
      return res.utils.error(
        'The original connection is unavailable. Restore it before revoking this grant.'
      );
    }
    await driver.revokeDatabaseAccess(
      connection,
      grant.databaseName,
      grant.databasePrincipal
    );
  }
  const connectionAccess = await models.connectionAccesses.expire(grant.id);
  if (grant.databasePrincipal) {
    await disconnectIdleGrantClients(models, grant);
  }
  return res.utils.data(publicGrant(connectionAccess));
}

router.put(
  '/api/connection-accesses/:id/expire',
  mustBeAdmin,
  wrap((req, res) => withGrantUpdate(req, res, expireConnectionAccess))
);

export default router;
