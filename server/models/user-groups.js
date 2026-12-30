import { Op, Transaction } from 'sequelize';
import { ADMINISTRATORS_GROUP, userGroupNameKey } from '../lib/user-group.js';

class UserGroups {
  constructor(sequelizeDb, config) {
    this.sequelizeDb = sequelizeDb;
    this.config = config;
    this.defaultUserGroup = config.get('defaultUserGroup').trim();
  }

  isProtected(name) {
    return name === ADMINISTRATORS_GROUP || name === this.defaultUserGroup;
  }

  ensureDefaults() {
    return this.transact(async (transaction) => {
      await this.ensure(ADMINISTRATORS_GROUP, transaction);
      if (this.defaultUserGroup !== ADMINISTRATORS_GROUP) {
        await this.ensure(this.defaultUserGroup, transaction);
      }
    });
  }

  transact(callback) {
    return this.sequelizeDb.sequelize.transaction(
      { type: Transaction.TYPES.IMMEDIATE },
      callback
    );
  }

  findAll() {
    return this.sequelizeDb.UserGroups.findAll({ order: [['name', 'ASC']] });
  }

  findByName(name, transaction) {
    return this.sequelizeDb.UserGroups.findOne({
      where: { nameKey: userGroupNameKey(name) },
      transaction,
      lock: transaction?.LOCK.UPDATE,
    });
  }

  lock(id, transaction) {
    return this.sequelizeDb.UserGroups.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
  }

  async ensure(name, transaction) {
    const [group, created] = await this.sequelizeDb.UserGroups.findOrCreate({
      where: { nameKey: userGroupNameKey(name) },
      defaults: { name },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    return { group, created };
  }

  async remove(id) {
    const { Users, ConnectionAccesses } = this.sequelizeDb;
    return this.transact(async (transaction) => {
      const group = await this.lock(id, transaction);
      if (!group) return 'missing';
      if (this.isProtected(group.name)) return 'built-in';
      const members = await Users.findAll({
        attributes: ['groupName'],
        where: { groupName: group.name },
        transaction,
      });
      if (members.some((user) => user.groupName === group.name))
        return 'members';
      const grants = (
        await ConnectionAccesses.findAll({
          where: { groupName: group.name, expiryDate: { [Op.gt]: new Date() } },
          transaction,
        })
      ).filter((grant) => grant.groupName === group.name);
      const databaseMode =
        this.config.get('sqlServerOnly') &&
        this.config.get('sqlServerDatabaseAccess');
      if (grants.some((grant) => grant.databaseName || !databaseMode))
        return 'grants';
      if (grants.length) {
        // Retain historical server-wide grants, but don't let them reappear
        // if the name is reused and database mode is later turned off.
        await ConnectionAccesses.update(
          { expiryDate: new Date() },
          { where: { id: grants.map((grant) => grant.id) }, transaction }
        );
      }
      await group.destroy({ transaction });
      return 'removed';
    });
  }
}

export default UserGroups;
