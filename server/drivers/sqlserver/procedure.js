import {
  quoteIdentifier as identifier,
  unicodeLiteral as literal,
} from './sql-text.js';

// Use the catalog name, not the name in the stored text: sp_rename does not
// update a module's definition. Only parse the header; leave its SQL body alone.
export function scriptProcedure(text, schema, procedure, requireAlter = false) {
  const tokens =
    /\s+|--[^\r\n]*|\/\*|\[(?:[^\]]|\]\])*\]|"(?:[^"]|"")*"|[\p{L}\p{N}\p{M}_@$#]+|./suy;
  const commentBoundary = /\/\*|\*\//g;
  const invalidHeader = () =>
    new Error(
      'Expected an ALTER PROCEDURE definition for the selected procedure.'
    );

  function next() {
    for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
      const value = match[0];
      if (value === '/*') {
        let depth = 1;
        commentBoundary.lastIndex = tokens.lastIndex;
        while (depth > 0) {
          const boundary = commentBoundary.exec(text);
          if (!boundary) throw invalidHeader();
          depth += boundary[0] === '/*' ? 1 : -1;
        }
        tokens.lastIndex = commentBoundary.lastIndex;
      } else if (!/^\s|^--/.test(value)) {
        return { value, start: match.index, end: tokens.lastIndex };
      }
    }
    return { value: '', start: text.length, end: text.length };
  }

  function readName({ value }) {
    if (value.startsWith('[') && value.endsWith(']')) {
      return value.slice(1, -1).replace(/\]\]/g, ']');
    }
    if (value.startsWith('"') && value.endsWith('"')) {
      return value.slice(1, -1).replace(/""/g, '"');
    }
    if (/^[\p{L}\p{N}\p{M}_@$#]+$/u.test(value)) return value;
    throw invalidHeader();
  }

  const start = next();
  const verb = start.value.toUpperCase();
  let kind = next().value.toUpperCase();
  if (verb === 'CREATE' && !requireAlter && kind === 'OR') {
    if (next().value.toUpperCase() !== 'ALTER') throw invalidHeader();
    kind = next().value.toUpperCase();
  }
  if (
    (verb !== 'ALTER' && (verb !== 'CREATE' || requireAlter)) ||
    !['PROC', 'PROCEDURE'].includes(kind)
  ) {
    throw invalidHeader();
  }

  const first = next();
  let last = first;
  let suffix = next();
  if (suffix.value === '.') {
    last = next();
    suffix = next();
  }
  const name = readName(last);
  if (
    suffix.value === '.' ||
    suffix.value === ';' ||
    (requireAlter &&
      (first === last || readName(first) !== schema || name !== procedure))
  ) {
    throw invalidHeader();
  }

  return (
    text.slice(0, start.start) +
    `ALTER PROCEDURE ${identifier(schema)}.${identifier(procedure)}` +
    text.slice(last.end)
  );
}

const revisionSql = `CONCAT(p.object_id, ':', CONVERT(varchar(23), p.modify_date, 126),
  ':', CONVERT(varchar(64), HASHBYTES('SHA2_256', m.definition), 2),
  ':', m.uses_ansi_nulls, m.uses_quoted_identifier)`;

function procedureSource(schema, procedure) {
  return `
    FROM sys.procedures p
    JOIN sys.schemas s ON s.schema_id = p.schema_id
    LEFT JOIN sys.sql_modules m ON m.object_id = p.object_id
    WHERE s.name = ${literal(schema)} AND p.name = ${literal(procedure)}
  `;
}

export function readProcedureSql(schema, procedure) {
  return `
    SELECT p.object_id AS object_id, s.name AS schema_name, p.name AS procedure_name,
           m.definition, m.uses_ansi_nulls, m.uses_quoted_identifier,
           ${revisionSql} AS revision,
           HAS_PERMS_BY_NAME(QUOTENAME(s.name) + '.' + QUOTENAME(p.name), 'OBJECT', 'ALTER') AS can_alter
    ${procedureSource(schema, procedure)}
  `;
}

export function readProcedureParametersSql(schema, procedure) {
  return `
    SELECT DB_NAME() AS database_name, s.name AS schema_name, p.name AS procedure_name,
           param.name AS parameter_name,
           HAS_PERMS_BY_NAME(QUOTENAME(s.name) + '.' + QUOTENAME(p.name), 'OBJECT', 'EXECUTE') AS can_execute
    FROM sys.procedures p
    JOIN sys.schemas s ON s.schema_id = p.schema_id
    LEFT JOIN sys.parameters param
      ON param.object_id = p.object_id AND param.parameter_id > 0
    WHERE s.name = ${literal(schema)} AND p.name = ${literal(procedure)}
    ORDER BY param.parameter_id
  `;
}

export function executeProcedureScript(rows, databaseScoped) {
  const { database_name, schema_name, procedure_name } = rows[0];
  const path = databaseScoped
    ? [schema_name, procedure_name]
    : [database_name, schema_name, procedure_name];
  const header = `EXEC ${path.map(identifier).join('.')}`;
  const parameters = rows
    .filter((row) => row.parameter_name)
    .map((row) => `    ${row.parameter_name} = <value>`);
  return parameters.length
    ? `-- Supply values for the parameters before running.\n${header}\n${parameters.join(
        ',\n'
      )};`
    : `${header};`;
}

export function alterProcedureSql(module, script) {
  const lock = literal(`ssms-web:procedure:${Number(module.object_id)}`);
  return `
    SET XACT_ABORT ON;
    SET ANSI_NULLS ${Number(module.uses_ansi_nulls) ? 'ON' : 'OFF'};
    SET QUOTED_IDENTIFIER ${
      Number(module.uses_quoted_identifier) ? 'ON' : 'OFF'
    };
    BEGIN TRY
      BEGIN TRANSACTION;
      DECLARE @lockResult int;
      EXEC @lockResult = sys.sp_getapplock @Resource = ${lock},
        @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 5000;
      IF @lockResult < 0
        THROW 50000, 'The procedure is busy. Try again.', 1;
      IF NOT EXISTS (
        SELECT 1 ${procedureSource(module.schema_name, module.procedure_name)}
        AND ${revisionSql} = ${literal(module.revision)}
      )
        THROW 50000, 'The procedure changed. Reopen it before applying edits.', 1;
      EXEC sys.sp_executesql ${literal(script)};
      DECLARE @revision varchar(128);
      SELECT @revision = ${revisionSql}
        ${procedureSource(module.schema_name, module.procedure_name)};
      COMMIT TRANSACTION;
      SELECT @revision AS revision;
    END TRY
    BEGIN CATCH
      IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
      THROW;
    END CATCH;
  `;
}
