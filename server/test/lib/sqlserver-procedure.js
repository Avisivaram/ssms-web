import assert from 'node:assert/strict';
import {
  executeProcedureScript,
  scriptProcedure,
} from '../../drivers/sqlserver/procedure.js';

describe('SQL Server procedure scripting', function () {
  it('qualifies a procedure without parameters for an unrestricted connection', function () {
    assert.equal(
      executeProcedureScript(
        [{ database_name: 'A]B', schema_name: 'dbo', procedure_name: 'List' }],
        false
      ),
      'EXEC [A]]B].[dbo].[List];'
    );
  });
  it('preserves leading comments and the body when scripting a renamed procedure', function () {
    const leading = '/* outer /* inner */ comment */\r\n';
    const body = "\r\n @name nvarchar(50) = N'O''Neil' AS SELECT @name;";
    assert.equal(
      scriptProcedure(
        `${leading}CREATE /* comment */ OR ALTER PROC [dbo]."old"${body}`,
        'Customer',
        'new]name'
      ),
      `${leading}ALTER PROCEDURE [Customer].[new]]name]${body}`
    );
  });

  it('only accepts ALTER for the exact selected procedure', function () {
    const script = 'ALTER PROCEDURE [dbo].[p] AS SELECT 1;';
    assert.equal(scriptProcedure(script, 'dbo', 'p', true), script);
    assert.throws(
      () => scriptProcedure(script, 'dbo', 'other', true),
      /selected procedure/
    );
    assert.throws(
      () => scriptProcedure('CREATE OR ' + script, 'dbo', 'p', true),
      /selected procedure/
    );
    assert.throws(
      () =>
        scriptProcedure(
          'ALTER PROCEDURE dbo.p;2 AS SELECT 1',
          'dbo',
          'p',
          true
        ),
      /selected procedure/
    );
  });
});
