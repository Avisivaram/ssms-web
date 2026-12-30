import passhash from '../lib/passhash.js';
import { Op } from 'sequelize';
import { ADMINISTRATORS_GROUP } from '../lib/user-group.js';
import ensureJson from './ensure-json.js';

class Users {
  /**
   * @param {import('../sequelize-db')} sequelizeDb
   * @param {import('../lib/config')} config
   */
  constructor(sequelizeDb, config, userGroups) {
    this.sequelizeDb = sequelizeDb;
    this.config = config;
    this.userGroups = userGroups;
  }

  async create(data) {
    const { password, ...rest } = data;
    if (rest.groupName === undefined) {
      rest.groupName =
        rest.role === 'admin'
          ? ADMINISTRATORS_GROUP
          : this.userGroups.defaultUserGroup;
    }
    if (password) {
      rest.passhash = await passhash.getPasshash(password);
    }
    if (rest.email) {
      rest.email = rest.email.toLowerCase();
    }
    if (rest.ldapId) {
      rest.ldapId = rest.ldapId.toLowerCase();
    }

    const newUser = await this.userGroups.transact(async (transaction) => {
      await this.userGroups.ensure(rest.groupName, transaction);
      return this.sequelizeDb.Users.create(rest, { transaction });
    });
    return this.findOneById(newUser.id);
  }

  async update(id, changes) {
    const { password, ...rest } = changes;
    if (password) {
      rest.passhash = await passhash.getPasshash(password);
    }
    if (rest.email) {
      rest.email = rest.email.toLowerCase();
    }
    if (rest.ldapId) {
      rest.ldapId = rest.ldapId.toLowerCase();
    }

    if (rest.groupName !== undefined) {
      await this.userGroups.transact(async (transaction) => {
        await this.userGroups.ensure(rest.groupName, transaction);
        await this.sequelizeDb.Users.update(rest, {
          where: { id },
          transaction,
        });
      });
    } else {
      await this.sequelizeDb.Users.update(rest, { where: { id } });
    }
    return this.findOneById(id);
  }

  /**
   * @param {string} email
   */
  async findOneByEmail(email) {
    const user = await this.sequelizeDb.Users.findOne({
      where: { email: email.toLowerCase() },
    });
    if (user) {
      let final = user.toJSON();
      final.data = ensureJson(final.data);
      return final;
    }
  }

  /**
   * @param {string} ldapId
   */
  async findOneByLdapId(ldapId) {
    const user = await this.sequelizeDb.Users.findOne({
      where: { ldapId: ldapId.toLowerCase() },
    });
    if (user) {
      let final = user.toJSON();
      final.data = ensureJson(final.data);
      return final;
    }
  }

  async findOneById(id, activeBrowserSession) {
    const where = { id };
    if (activeBrowserSession) where.activeBrowserSession = activeBrowserSession;
    const user = await this.sequelizeDb.Users.findOne({
      where,
      ...(activeBrowserSession && {
        attributes: { include: ['activeBrowserTab'] },
      }),
      logging: false,
    });
    if (user) {
      let final = user.toJSON();
      final.data = ensureJson(final.data);
      return final;
    }
  }

  async activateBrowserSession(id, key, tabId) {
    const [updated] = await this.sequelizeDb.Users.update(
      { activeBrowserSession: key, activeBrowserTab: tabId },
      {
        where: { id, disabled: { [Op.or]: [false, null] } },
        silent: true,
        logging: false,
      }
    );
    if (updated !== 1)
      throw new Error('User is no longer available for login.');
  }

  async claimBrowserTab(id, key, tabId) {
    const [updated] = await this.sequelizeDb.Users.update(
      { activeBrowserTab: tabId },
      {
        where: {
          id,
          activeBrowserSession: key,
          disabled: { [Op.or]: [false, null] },
        },
        silent: true,
        logging: false,
      }
    );
    return updated === 1;
  }

  async revokeBrowserSession(id, key, tabId) {
    const [updated] = await this.sequelizeDb.Users.update(
      { activeBrowserSession: null, activeBrowserTab: null },
      {
        where: { id, activeBrowserSession: key, activeBrowserTab: tabId },
        silent: true,
        logging: false,
      }
    );
    return updated === 1;
  }

  async getEditorWorkspace(id, key, tabId) {
    const user = await this.sequelizeDb.Users.unscoped().findOne({
      where: { id, activeBrowserSession: key, activeBrowserTab: tabId },
      attributes: ['editorWorkspace', 'editorWorkspaceRevision'],
      raw: true,
      logging: false,
    });
    if (!user) return undefined;
    return {
      workspace: ensureJson(user.editorWorkspace),
      revision: user.editorWorkspaceRevision,
    };
  }

  async saveEditorWorkspace(id, key, tabId, revision, workspace) {
    const [updated] = await this.sequelizeDb.Users.update(
      {
        editorWorkspace: JSON.stringify(workspace),
        editorWorkspaceRevision: revision + 1,
      },
      {
        where: {
          id,
          activeBrowserSession: key,
          activeBrowserTab: tabId,
          editorWorkspaceRevision: revision,
        },
        silent: true,
        logging: false,
      }
    );
    return updated === 1;
  }

  findOneByPasswordResetId(passwordResetId) {
    return this.sequelizeDb.Users.findOne({ where: { passwordResetId } });
  }

  async findAll() {
    const users = await this.sequelizeDb.Users.findAll({
      attributes: [
        'id',
        'name',
        'email',
        'ldapId',
        'role',
        'groupName',
        'disabled',
        'signupAt',
        'createdAt',
        'updatedAt',
      ],
      order: [['email']],
    });

    return users.map((user) => {
      return user.toJSON();
    });
  }

  removeById(id) {
    return this.sequelizeDb.Users.destroy({ where: { id } });
  }
}

export default Users;
