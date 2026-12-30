import { createHash } from 'node:crypto';
import consts from '../lib/consts.js';
import { ADMINISTRATORS_GROUP } from '../lib/user-group.js';
import { Op } from 'sequelize';

export const databaseGrantId = (access) => `db-grant-${access.id}`;

class ConnectionAccesses {
  /**
   * @param {import('../sequelize-db')} sequelizeDb
   * @param {import('../lib/config')} config
   */
  constructor(sequelizeDb, config, userGroups) {
    this.sequelizeDb = sequelizeDb;
    this.config = config;
    this.userGroups = userGroups;
    this.grantUpdates = new Set();
  }

  async create(data) {
    if (!data.connectionId) {
      throw new Error('connectionId required when saving connection access');
    }

    if (!data.userId && !data.groupName) {
      throw new Error(
        'userId or groupName required when saving connection access'
      );
    }

    if (data.duration > 0) {
      data.expiryDate = new Date(new Date().getTime() + data.duration * 1000);
    } else {
      data.expiryDate = new Date().setFullYear(2099);
    }

    const access = {
      connectionId: data.connectionId,
      connectionName: data.connectionName,
      userId: data.userId ?? '',
      userEmail: data.userEmail ?? '',
      groupName: data.groupName,
      databaseName: data.databaseName,
      databasePermissions: data.databasePermissions,
      databasePrincipal: data.databasePrincipal,
      databaseGrantKey: data.databaseGrantKey,
      duration: data.duration,
      expiryDate: data.expiryDate,
    };
    if (!access.groupName)
      return this.sequelizeDb.ConnectionAccesses.create(access);
    return this.userGroups.transact(async (transaction) => {
      const group = await this.userGroups.findByName(
        access.groupName,
        transaction
      );
      if (!group || (data.groupId && group.id !== data.groupId)) {
        throw new Error('User group does not exist.');
      }
      return this.sequelizeDb.ConnectionAccesses.create(access, {
        transaction,
      });
    });
  }

  async expire(id) {
    const connectionAccess = await this.sequelizeDb.ConnectionAccesses.findOne({
      where: { id },
    });
    if (!connectionAccess) {
      throw new Error('Connection access not found');
    }
    await this.sequelizeDb.ConnectionAccesses.update(
      { expiryDate: new Date(), databaseGrantKey: null, defaultGroupKey: null },
      { where: { id } }
    );
    return this.findOneById(id);
  }

  findOneById(id) {
    return this.sequelizeDb.ConnectionAccesses.findOne({ where: { id } });
  }

  async setDefaultDatabase(groupName, grantId) {
    const defaultGroupKey = createHash('sha256')
      .update(groupName)
      .digest('hex');
    const { ConnectionAccesses, sequelize } = this.sequelizeDb;
    await sequelize.transaction(async (transaction) => {
      await ConnectionAccesses.update(
        { defaultGroupKey: null },
        { where: { defaultGroupKey }, transaction }
      );
      if (grantId !== null) {
        const [updated] = await ConnectionAccesses.update(
          { defaultGroupKey },
          {
            where: {
              id: grantId,
              databaseGrantKey: { [Op.ne]: null },
              expiryDate: { [Op.gt]: new Date() },
            },
            transaction,
          }
        );
        if (updated !== 1) {
          throw new Error('The database grant is no longer active.');
        }
      }
    });
  }

  async replaceDatabasePrincipal(
    grant,
    databasePrincipal,
    databasePermissions
  ) {
    const [updated] = await this.sequelizeDb.ConnectionAccesses.update(
      { databasePrincipal, databasePermissions },
      {
        where: {
          id: grant.id,
          databasePrincipal: grant.databasePrincipal,
          databaseGrantKey: grant.databaseGrantKey,
        },
      }
    );
    if (updated !== 1)
      throw new Error('Database access changed. Reload and try again.');
    return this.findOneById(grant.id);
  }

  usesDatabaseGrants() {
    return (
      this.config.get('sqlServerOnly') &&
      this.config.get('sqlServerDatabaseAccess')
    );
  }

  hasFullDatabaseAccess(user) {
    return Boolean(
      user &&
        !user.disabled &&
        (user.role === 'admin' ||
          (this.usesDatabaseGrants() &&
            user.groupName === ADMINISTRATORS_GROUP))
    );
  }

  findOneActiveByConnectionIdAndUserId(connectionId, userId) {
    const where = {
      [Op.and]: {
        [Op.or]: [
          {
            connectionId: {
              [Op.in]: [connectionId, consts.EVERY_CONNECTION_ID],
            },
            userId,
          },
          {
            connectionId,
            userId: { [Op.in]: [userId, consts.EVERYONE_ID] },
          },
          {
            connectionId: consts.EVERY_CONNECTION_ID,
            userId: consts.EVERYONE_ID,
          },
        ],
      },
      expiryDate: { [Op.gt]: new Date() },
    };

    return this.sequelizeDb.ConnectionAccesses.findOne({ where });
  }

  findAllActiveByUserId(userId) {
    const where = {
      userId: { [Op.in]: [userId, consts.EVERYONE_ID] },
      expiryDate: { [Op.gt]: new Date() },
    };

    return this.sequelizeDb.ConnectionAccesses.findAll({ where });
  }

  async findAllActiveByGroupName(groupName) {
    if (!groupName) {
      return [];
    }
    const accesses = await this.sequelizeDb.ConnectionAccesses.findAll({
      where: { groupName, expiryDate: { [Op.gt]: new Date() } },
    });
    // Match the exact group label even on case-insensitive storage engines.
    return accesses.filter((access) => access.groupName === groupName);
  }

  findAllActiveForUser(user) {
    if (!this.config.get('sqlServerOnly'))
      return this.findAllActiveByUserId(user.id);
    return this.findAllActiveByGroupName(user.groupName).then((grants) =>
      grants.filter(
        (grant) =>
          Boolean(grant.databaseName) === this.usesDatabaseGrants() &&
          !this.isAppStorageDatabase(grant.databaseName)
      )
    );
  }

  isAppStorageDatabase(database) {
    const sequelize = this.sequelizeDb.sequelize;
    return (
      sequelize.getDialect() === 'mssql' &&
      typeof database === 'string' &&
      database.toLowerCase() === sequelize.config.database.toLowerCase()
    );
  }

  async findActiveForConnectionAndUser(connectionId, user) {
    if (!connectionId) {
      return;
    }
    if (!this.config.get('sqlServerOnly')) {
      return this.findOneActiveByConnectionIdAndUserId(connectionId, user.id);
    }
    const accesses = await this.findAllActiveForUser(user);
    if (this.usesDatabaseGrants()) {
      return accesses.find(
        (access) => databaseGrantId(access) === connectionId
      );
    }
    return accesses.find(
      (access) =>
        access.connectionId === connectionId ||
        access.connectionId === consts.EVERY_CONNECTION_ID
    );
  }

  findAllActiveByConnectionId(connectionId) {
    const where = {
      connectionId: { [Op.in]: [connectionId, consts.EVERY_CONNECTION_ID] },
      expiryDate: { [Op.gt]: new Date() },
    };

    return this.sequelizeDb.ConnectionAccesses.findOne({ where });
  }

  findAllByConnectionId(connectionId) {
    const where = {
      connectionId: { [Op.in]: [connectionId, consts.EVERY_CONNECTION_ID] },
    };
    return this.sequelizeDb.ConnectionAccesses.findAll({ where });
  }

  findAllActive() {
    return this.sequelizeDb.ConnectionAccesses.findAll({
      where: {
        ...this.grantScope(),
        expiryDate: { [Op.gt]: new Date() },
      },
      order: [['expiryDate', 'DESC']],
    });
  }

  findAll() {
    return this.sequelizeDb.ConnectionAccesses.findAll({
      where: this.grantScope(),
      order: [['expiryDate', 'DESC']],
    });
  }

  grantScope() {
    return {
      groupName: this.config.get('sqlServerOnly') ? { [Op.ne]: null } : null,
      databaseName: this.usesDatabaseGrants() ? { [Op.ne]: null } : null,
    };
  }

  removeById(id) {
    return this.sequelizeDb.ConnectionAccesses.destroy({ where: { id } });
  }
}

export default ConnectionAccesses;
