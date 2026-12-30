import assert from 'node:assert/strict';
import TestUtils from '../utils.js';

describe('User groups', function () {
  const utils = new TestUtils({
    sqlServerOnly: true,
    sqlServerDatabaseAccess: true,
  });
  const path = '/api/user-groups';
  before(() => utils.init(true));

  it('registers empty groups and permits removal only after clearing members and active grants', async function () {
    await utils.get('editor', path, 403);
    await utils.post('editor', path, { name: 'Reports' }, 403);
    await utils.post('admin', path, { name: ' ' }, 400);
    const defaults = await utils.get('admin', path);
    await utils.del(
      'admin',
      `${path}/${defaults.find(({ name }) => name === 'Users').id}`,
      400
    );

    const group = await utils.post('admin', path, { name: ' Reports ' });
    assert.equal(group.name, 'Reports');
    assert((await utils.get('admin', path)).some(({ id }) => id === group.id));
    await utils.post('admin', path, { name: 'Reports' }, 400);
    await utils.del('editor', `${path}/${group.id}`, 403);

    await utils.put('admin', `/api/users/${utils.users.editor.id}`, {
      groupName: group.name,
    });
    await utils.del('admin', `${path}/${group.id}`, 400);
    await utils.put('admin', `/api/users/${utils.users.editor.id}`, {
      groupName: 'Existing typing workflow',
    });
    assert(
      (await utils.get('admin', path)).some(
        ({ name }) => name === 'Existing typing workflow'
      )
    );

    const grant = await utils.models.connectionAccesses.create({
      connectionId: 'test-server',
      connectionName: 'Test server',
      groupName: group.name,
      databaseName: 'Warehouse',
      databasePermissions: ['read'],
    });
    await utils.del('admin', `${path}/${group.id}`, 400);
    await utils.put('admin', `/api/connection-accesses/${grant.id}/expire`, {});
    await utils.del('admin', `${path}/${group.id}`);
    assert(!(await utils.get('admin', path)).some(({ id }) => id === group.id));
    assert(
      !(await utils.get('admin', '/api/connection-accesses')).some(
        ({ id }) => id === grant.id
      )
    );
    assert(
      (
        await utils.get(
          'admin',
          '/api/connection-accesses?includeInactives=true'
        )
      ).some(({ id }) => id === grant.id)
    );
    const replacement = await utils.post('admin', path, { name: group.name });
    assert.notEqual(replacement.id, group.id);
    await utils.del('admin', `${path}/${group.id}`, 404);
    await utils.del('admin', `${path}/${replacement.id}`);
  });
});

describe('Configured default user group', function () {
  const utils = new TestUtils({
    defaultUserGroup: 'Unassigned',
    sqlServerOnly: true,
    sqlServerDatabaseAccess: true,
  });

  before(() => utils.init(true));

  it('assigns new non-admins to the configured default and allows removal of the old empty group', async function () {
    const path = '/api/user-groups';
    const groups = await utils.get('admin', path);
    const previous = groups.find(({ name }) => name === 'Users');
    const current = groups.find(({ name }) => name === 'Unassigned');
    assert.equal(previous.builtIn, false);
    assert.equal(current.builtIn, true);
    await utils.del('admin', `${path}/${current.id}`, 400);
    await utils.del('admin', `${path}/${previous.id}`);
    const user = await utils.post('admin', '/api/users', {
      email: 'new-unassigned-user@example.test',
      role: 'editor',
    });
    assert.equal(user.groupName, 'Unassigned');
    assert.deepEqual(await utils.get('editor', '/api/connections'), []);
    assert(
      !(await utils.get('admin', path)).some(({ name }) => name === 'Users')
    );
  });
});
