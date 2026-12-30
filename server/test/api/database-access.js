import assert from 'node:assert/strict';
import request from 'supertest';
import drivers from '../../drivers/index.js';
import TestUtils from '../utils.js';

describe('SQL Server database grants', function () {
  const utils = new TestUtils({
    sqlServerOnly: true,
    sqlServerDatabaseAccess: true,
  });

  before(() => utils.init(true));

  it('reads SQL Server JSON permission text as an array for grant management', function () {
    const grant = utils.sequelizeDb.ConnectionAccesses.build(
      { databasePermissions: '["read","execute"]' },
      { raw: true }
    );
    assert.deepEqual(grant.databasePermissions, ['read', 'execute']);
    assert.deepEqual(grant.toJSON().databasePermissions, ['read', 'execute']);
    grant.setDataValue('databasePermissions', null);
    assert.equal(grant.databasePermissions, null);
  });

  it('supports multiple databases, rotates edited permissions, and revokes grants independently', async function () {
    const original = drivers['sqlserver-windows'];
    const calls = [];
    const catalogCalls = [];
    const procedureCalls = [];
    const importCalls = [];
    drivers['sqlserver-windows'] = {
      ...original,
      supportsDatabaseGrants: true,
      supportsQueryCancellation: true,
      async listGrantDatabases() {
        return ['Warehouse', 'Reports'];
      },
      async grantDatabaseAccess(
        _connection,
        database,
        principal,
        permissions,
        replace
      ) {
        calls.push({ database, principal, permissions, replace });
      },
      async revokeDatabaseAccess(_connection, database, principal) {
        calls.push({ database, principal });
      },
      supportsDatabaseCatalog: () => true,
      async withImportTransaction(connection, work) {
        const statements = [];
        const result = await work(async (sql) => {
          if (sql.startsWith('CREATE TABLE [dbo].[Denied]')) {
            throw Object.assign(new Error('CREATE TABLE permission denied'), {
              code: 262,
            });
          }
          statements.push(sql);
        });
        importCalls.push({
          sql: statements.join('\n'),
          database: connection.database,
          principal: connection.databasePrincipal,
        });
        return result;
      },
      async runQuery(sql, connection) {
        if (sql.includes('FROM sys.databases')) {
          assert.equal(connection.databasePrincipal, undefined);
          return {
            rows: ['Private', 'Reports', 'Warehouse'].map((name) => ({ name })),
          };
        }
        if (sql.includes(' AS can_execute')) {
          assert.equal(connection.database, 'Reports');
          assert.equal(connection.databasePrincipal, calls[1].principal);
          return {
            rows: [
              {
                database_name: 'Reports',
                schema_name: 'dbo',
                procedure_name: 'ListInventory',
                parameter_name: '@limit',
                can_execute: true,
              },
            ],
          };
        }
        if (
          sql.includes(' AS can_alter') ||
          sql.includes('sys.sp_getapplock')
        ) {
          assert.equal(connection.database, 'Reports');
          procedureCalls.push({ principal: connection.databasePrincipal, sql });
          return {
            rows: sql.includes(' AS can_alter')
              ? [
                  {
                    object_id: 30,
                    schema_name: 'dbo',
                    procedure_name: 'ListInventory',
                    definition: 'CREATE PROC [dbo].[ListInventory] AS SELECT 1',
                    revision: 'current-revision',
                    uses_ansi_nulls: true,
                    uses_quoted_identifier: false,
                    can_alter: true,
                  },
                ]
              : [{ revision: 'next-revision' }],
          };
        }
        assert.match(sql, /\[Reports\]\.sys\.procedures/);
        catalogCalls.push(connection.databasePrincipal);
        return {
          rows: [
            {
              schema_name: 'dbo',
              table_name: 'Inventory',
              column_name: 'Id',
              table_type: 'U',
            },
            {
              schema_name: 'dbo',
              table_name: 'InventoryView',
              table_type: 'V',
            },
            { schema_name: 'dbo', procedure_name: 'ListInventory' },
          ],
        };
      },
    };
    try {
      const connection = await utils.sequelizeDb.Connections.create({
        name: 'Instance',
        driver: 'sqlserver-windows',
        data: utils.models.connections.cryptr.encrypt(
          JSON.stringify({ host: 'localhost' })
        ),
      });
      const editor = await utils.models.users.findOneById(
        utils.users.editor.id
      );
      const groupName = editor.groupName;
      await utils.models.connectionAccesses.create({
        connectionId: connection.id,
        connectionName: connection.name,
        groupName,
      });
      assert.deepEqual(await utils.get('editor', '/api/connections'), []);

      const payload = {
        connectionId: connection.id,
        groupName,
        databaseName: 'Warehouse',
        databasePermissions: ['read', 'execute'],
      };
      await utils.post('editor', '/api/connection-accesses', payload, 403);
      await utils.get(
        'editor',
        `/api/connection-accesses/databases/${connection.id}`,
        403
      );
      const grant = await utils.post(
        'admin',
        '/api/connection-accesses',
        payload
      );
      assert.deepEqual(grant.databasePermissions, ['read', 'execute']);
      assert.equal(grant.databasePrincipal, undefined);
      assert.equal(calls.length, 1);
      await utils.post('admin', '/api/connection-accesses', payload, 400);
      assert.equal(calls.length, 1);

      const [option] = await utils.get('editor', '/api/connections');
      assert.equal(option.name, 'Warehouse');
      assert.notEqual(option.id, connection.id);
      assert.deepEqual(
        await utils.get('editor', `/api/connections/${option.id}/databases`),
        {
          databases: ['Warehouse'],
        }
      );
      const scoped = await utils.models.getQueryConnection(option.id, editor);
      assert.equal(scoped.database, 'Warehouse');
      assert.equal(scoped.databasePrincipal, calls[0].principal);
      await utils.get(
        'editor',
        `/api/connections/${option.id}/databases/Private`,
        403
      );
      await utils.post(
        'editor',
        '/api/batches',
        {
          connectionId: connection.id,
          batchText: 'SELECT 1;',
        },
        403
      );

      const reports = await utils.post('admin', '/api/connection-accesses', {
        ...payload,
        databaseName: 'Reports',
        databasePermissions: ['read'],
      });
      const options = await utils.get('editor', '/api/connections');
      assert.deepEqual(options.map(({ name }) => name).sort(), [
        'Reports',
        'Warehouse',
      ]);
      const warehouseCatalog = `/api/connections/${option.id}/databases`;
      assert.deepEqual(await utils.get('editor', warehouseCatalog), {
        databases: ['Reports', 'Warehouse'],
      });
      const { schemas, connectionId: reportsConnectionId } = await utils.get(
        'editor',
        `${warehouseCatalog}/Reports`
      );
      assert.equal(
        reportsConnectionId,
        options.find(({ name }) => name === 'Reports').id
      );
      assert.deepEqual(schemas[0].procedures, ['ListInventory']);
      assert.equal(schemas[0].tables[0].name, 'Inventory');
      assert.deepEqual(
        schemas[0].tables.map((table) => table.tableType),
        ['U', 'V']
      );
      assert.deepEqual(catalogCalls, [calls[1].principal]);
      const procedureEndpoint = `${warehouseCatalog}/Reports/procedures/dbo/ListInventory`;
      await utils.get(
        'editor',
        `${warehouseCatalog}/Private/procedures/dbo/ListInventory`,
        403
      );
      const source = await utils.get('editor', procedureEndpoint);
      const execution = await utils.get(
        'editor',
        procedureEndpoint + '?action=execute'
      );
      assert.equal(
        execution.connectionId,
        options.find(({ name }) => name === 'Reports').id
      );
      assert.match(
        execution.script,
        /EXEC \[dbo\]\.\[ListInventory\]\n +@limit = <value>;/
      );
      assert.equal(
        source.script,
        'ALTER PROCEDURE [dbo].[ListInventory] AS SELECT 1'
      );
      assert.equal(procedureCalls.length, 1);
      await utils.put(
        'editor',
        procedureEndpoint,
        { ...source, revision: 'old-revision' },
        400
      );
      await utils.put(
        'editor',
        procedureEndpoint,
        { ...source, script: 'ALTER PROC dbo.Other AS SELECT 1' },
        400
      );
      assert(
        !procedureCalls.some(({ sql }) => sql.includes('sys.sp_getapplock'))
      );
      const appliedProcedure = await utils.put('editor', procedureEndpoint, {
        ...source,
        script: "ALTER PROC dbo.ListInventory AS SELECT N'updated'",
      });
      assert.equal(appliedProcedure.revision, 'next-revision');
      assert(
        procedureCalls.every(
          ({ principal }) => principal === calls[1].principal
        )
      );
      const applied = procedureCalls.at(-1).sql;
      assert.match(applied, /SET QUOTED_IDENTIFIER OFF/);
      assert.match(applied, /SELECT N''updated''/);

      const importFile = (database, query, csv, status = 200) =>
        request(utils.app)
          .post(`${warehouseCatalog}/${database}/import?${query}`)
          .set('X-WEBAUTH-EMAIL', editor.email)
          .set('Content-Type', 'application/vnd.ssms-web.delimited-text')
          .send(csv)
          .expect(status);
      const csv = 'Code,Name\r\n001,"O\'Brien, Ada"\r\n';
      await importFile('Private', 'schema=dbo&table=Imported', csv, 403);
      const preview = await importFile('Reports', 'preview=true', csv);
      assert.deepEqual(preview.body, {
        rowCount: 1,
        columnCount: 2,
        columns: ['Code', 'Name'],
        rows: [['001', "O'Brien, Ada"]],
      });
      await importFile('Reports', 'table=Imported', 'Code,Name\n001', 400);
      const denied = await importFile('Reports', 'table=Denied', csv, 403);
      assert.equal(
        denied.body.title,
        'DDL Admin access is required to import data into a new table. Contact your administrator for access.'
      );
      assert.equal(importCalls.length, 0);
      const imported = await importFile('Reports', 'table=Imported', csv);
      assert.deepEqual(imported.body, { rowCount: 1, columnCount: 2 });
      assert.equal(importCalls.length, 1);
      assert.equal(importCalls[0].principal, calls[1].principal);
      assert.equal(importCalls[0].database, 'Reports');
      assert.match(importCalls[0].sql, /VALUES\s+\(N'001', N'O''Brien, Ada'\)/);

      const defaultUrl = '/api/connection-accesses/default-database';
      const setDefault = (grantId) =>
        utils.put('admin', defaultUrl, { groupName, grantId });
      const getDefaults = async () =>
        (await utils.get('editor', '/api/connections'))
          .filter((connection) => connection.isGroupDefault)
          .map(({ name }) => name);
      assert.deepEqual(await getDefaults(), []);
      await utils.put(
        'editor',
        defaultUrl,
        { groupName, grantId: grant.id },
        403
      );
      await setDefault(reports.id);
      assert.deepEqual(await getDefaults(), ['Reports']);
      await utils.put(
        'admin',
        defaultUrl,
        { groupName: 'Unrelated group', grantId: grant.id },
        400
      );
      assert.deepEqual(await getDefaults(), ['Reports']);
      await setDefault(null);
      assert.deepEqual(await getDefaults(), []);
      await setDefault(grant.id);
      assert.deepEqual(await getDefaults(), ['Warehouse']);

      const stale = {
        id: 'editing-database-permissions',
        user: editor,
        connection: scoped,
        activeQueries: 1,
      };
      const clients = utils.models.connectionClients;
      clients.connectionClients.push(stale);
      const editUrl = `/api/connection-accesses/${grant.id}`;
      try {
        await utils.put(
          'editor',
          editUrl,
          { databasePermissions: ['write'] },
          403
        );
        const edited = await utils.put('admin', editUrl, {
          databasePermissions: ['read'],
        });
        assert.equal(edited.id, grant.id);
        assert.deepEqual(edited.databasePermissions, ['read']);
        assert.equal(edited.isGroupDefault, true);
        assert.deepEqual(await getDefaults(), ['Warehouse']);
        assert.equal(calls[2].replace, scoped.databasePrincipal);
        const current = await utils.models.getQueryConnection(
          option.id,
          editor
        );
        assert.equal(current.databasePrincipal, calls[2].principal);
        assert.notEqual(current.databasePrincipal, scoped.databasePrincipal);
        await utils.post(
          'editor',
          '/api/batches',
          {
            connectionId: option.id,
            connectionClientId: stale.id,
            batchText: 'SELECT 1;',
          },
          403
        );
      } finally {
        clients.connectionClients = clients.connectionClients.filter(
          (client) => client !== stale
        );
      }

      await utils.put(
        'admin',
        `/api/connection-accesses/${grant.id}/expire`,
        {}
      );
      assert.deepEqual(calls[3], {
        database: 'Warehouse',
        principal: calls[2].principal,
      });
      assert.deepEqual(
        (await utils.get('editor', '/api/connections')).map(({ name }) => name),
        ['Reports']
      );
      assert.deepEqual(await getDefaults(), []);
      await utils.put(
        'admin',
        defaultUrl,
        { groupName, grantId: grant.id },
        400
      );
      await utils.post(
        'editor',
        '/api/batches',
        {
          connectionId: option.id,
          batchText: 'SELECT 1;',
        },
        403
      );
      await utils.put(
        'admin',
        `/api/connection-accesses/${reports.id}/expire`,
        {}
      );
      const emptyGroup = await utils.post('admin', '/api/user-groups', {
        name: 'Preconfigured group',
      });
      const preconfigured = await utils.post(
        'admin',
        '/api/connection-accesses',
        {
          ...payload,
          groupName: emptyGroup.name,
        }
      );
      assert.deepEqual(await utils.get('editor', '/api/connections'), []);
      await utils.put('admin', `/api/users/${editor.id}`, {
        groupName: emptyGroup.name,
      });
      assert.deepEqual(
        (await utils.get('editor', '/api/connections')).map(({ name }) => name),
        ['Warehouse']
      );
      await utils.put('admin', `/api/users/${editor.id}`, { groupName });
      await utils.put(
        'admin',
        `/api/connection-accesses/${preconfigured.id}/expire`,
        {}
      );
      await utils.del('admin', `/api/user-groups/${emptyGroup.id}`);

      const userUrl = `/api/users/${editor.id}`;
      const catalogUrl = `/api/connections/${connection.id}/databases`;
      const administrator = await utils.put('admin', userUrl, {
        groupName: 'Administrators',
      });
      assert.equal(administrator.role, 'editor');
      assert.deepEqual(
        (await utils.get('editor', '/api/connections')).map(({ id }) => id),
        [connection.id]
      );
      assert.deepEqual(await utils.get('editor', catalogUrl), {
        databases: ['Private', 'Reports', 'Warehouse'],
      });
      const { currentUser } = await utils.get('editor', '/api/app');
      assert.equal(currentUser.hasFullDatabaseAccess, true);
      await utils.get('editor', '/api/user-groups', 403);
      await utils.post(
        'admin',
        '/api/connection-accesses',
        { ...payload, groupName: 'Administrators' },
        400
      );

      await utils.put('admin', userUrl, { groupName });
      assert.deepEqual(await utils.get('editor', '/api/connections'), []);
      await utils.get('editor', catalogUrl, 403);
    } finally {
      if (original) drivers['sqlserver-windows'] = original;
      else delete drivers['sqlserver-windows'];
    }
  });
});
