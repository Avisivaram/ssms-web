import Batches from './batches.js';
import AuditEvents from './audit-events.js';
import ConnectionAccesses from './connection-accesses.js';
import ConnectionClients from './connection-clients.js';
import Connections from './connections.js';
import Queries from './queries.js';
import QueryHistory from './query-history.js';
import SchemaInfo from './schema-info.js';
import ServiceTokens from './service-tokens.js';
import Statements from './statements.js';
import Tags from './tags.js';
import Users from './users.js';
import UserGroups from './user-groups.js';
import drivers from '../drivers/index.js';

/**
 * Models today is a perhaps best thought of as a data-access-layer
 * or collection of utility functions for the high level compound objects in SQLPad.
 * These functions wrap complex ORM (sequelize) interactions involving one or more tables.
 *
 * Any direct use of sequelize should be limited to the following:
 *   - initial setup
 *   - these model functions
 *   - migrations
 *   - tests
 *
 * The functions may reach out beyond their own boundaries,
 * and are not a 1-to-1 mapping between objects and tables.
 *
 * For example, there are functions under the `tags` property,
 * but the `queries` property has plenty of functions
 * that look to and modify the tags table as well.
 */
class Models {
  constructor(sequelizeDb, config) {
    this.sequelizeDb = sequelizeDb;
    this.statements = new Statements(sequelizeDb, config);
    this.auditEvents = new AuditEvents(sequelizeDb);
    this.batches = new Batches(
      sequelizeDb,
      config,
      this.statements,
      this.auditEvents
    );
    this.userGroups = new UserGroups(sequelizeDb, config);
    this.connectionAccesses = new ConnectionAccesses(
      sequelizeDb,
      config,
      this.userGroups
    );
    this.connectionClients = new ConnectionClients(sequelizeDb, config);
    this.connections = new Connections(sequelizeDb, config);
    this.queries = new Queries(sequelizeDb, config);
    this.queryHistory = new QueryHistory(sequelizeDb, config);
    this.schemaInfo = new SchemaInfo(sequelizeDb, config);
    this.serviceTokens = new ServiceTokens(sequelizeDb, config);
    this.tags = new Tags(sequelizeDb, config);
    this.users = new Users(sequelizeDb, config, this.userGroups);
  }

  async getQueryConnection(connectionId, user) {
    if (
      !this.connectionAccesses.usesDatabaseGrants() ||
      this.connectionAccesses.hasFullDatabaseAccess(user)
    ) {
      return this.connections.findOneById(connectionId);
    }
    if (!user || user.disabled) return undefined;
    if (!user || user.disabled) return undefined;
    const grant = await this.connectionAccesses.findActiveForConnectionAndUser(
      connectionId,
      user
    );
    if (
      !grant?.databasePrincipal ||
      this.connectionAccesses.grantUpdates.has(grant.id)
    ) {
      return undefined;
    }
    const connection = await this.connections.findOneById(grant.connectionId);
    if (!drivers[connection?.driver]?.supportsDatabaseGrants) return undefined;
    return {
      ...connection,
      id: connectionId,
      name: grant.databaseName,
      database: grant.databaseName,
      databasePrincipal: grant.databasePrincipal,
    };
  }
}

export default Models;
