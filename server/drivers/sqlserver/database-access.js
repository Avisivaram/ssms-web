const ROLES = {
  read: 'db_datareader',
  write: 'db_datawriter',
  ddladmin: 'db_ddladmin',
};

export const DATABASE_PERMISSIONS = [...Object.keys(ROLES), 'execute'];

export const ELIGIBLE_DATABASES_SQL = `
  SELECT name FROM sys.databases
  WHERE database_id > 4 AND state = 0 AND is_read_only = 0
    AND is_trustworthy_on = 0 AND is_db_chaining_on = 0
    AND HAS_DBACCESS(name) = 1
    AND NOT EXISTS (
      SELECT 1 FROM sys.configurations
      WHERE name = N'cross db ownership chaining' AND value_in_use = 1
    )
  ORDER BY name;
`;

const ENSURE_ELIGIBLE_DATABASE = `
  IF NOT EXISTS (
    SELECT 1 FROM sys.databases
    WHERE database_id = DB_ID() AND database_id > 4
      AND is_trustworthy_on = 0 AND is_db_chaining_on = 0
  ) OR EXISTS (
    SELECT 1 FROM sys.configurations
    WHERE name = N'cross db ownership chaining' AND value_in_use = 1
  )
    THROW 50000, 'This database is not eligible for scoped access.', 1;
`;

function principalIdentifier(principal) {
  if (!/^ssmsweb_[a-f0-9]{32}$/.test(principal)) {
    throw new Error('Invalid database access principal');
  }
  return `[${principal}]`;
}

function grantSql(principal, permissions) {
  const name = principalIdentifier(principal);
  const grants = permissions.map((permission) =>
    permission === 'execute'
      ? `GRANT EXECUTE TO ${name};`
      : `ALTER ROLE [${ROLES[permission]}] ADD MEMBER ${name};`
  );
  return `
    CREATE USER ${name} WITHOUT LOGIN WITH DEFAULT_SCHEMA = [dbo];
    ${grants.join('\n')}`;
}

function revokeSql(principal) {
  const name = principalIdentifier(principal);
  const removeRoles = Object.values(ROLES).map(
    (role) => `IF IS_ROLEMEMBER(N'${role}', N'${principal}') = 1
      ALTER ROLE [${role}] DROP MEMBER ${name};`
  );
  return `
    IF DATABASE_PRINCIPAL_ID(N'${principal}') IS NOT NULL
    BEGIN
      ${removeRoles.join('\n')}
      REVOKE EXECUTE FROM ${name};
      DENY CONNECT TO ${name};
    END;`;
}

export function createDatabasePrincipalSql(principal, permissions, replace) {
  return `
    SET XACT_ABORT ON;
    ${ENSURE_ELIGIBLE_DATABASE}
    BEGIN TRANSACTION;
    ${grantSql(principal, permissions)}
    ${replace ? revokeSql(replace) : ''}
    COMMIT TRANSACTION;`;
}

export function revokeDatabasePrincipalSql(principal) {
  return `
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    ${revokeSql(principal)}
    COMMIT TRANSACTION;`;
}

// Only the driver holds the cookie needed to restore the Windows identity
// before returning this physical connection to the ODBC pool.
export function scopeDatabaseSessionSql(principal) {
  principalIdentifier(principal);
  return `
    ${ENSURE_ELIGIBLE_DATABASE}
    DECLARE @scopeCookie varbinary(8000);
    EXECUTE AS USER = N'${principal}' WITH COOKIE INTO @scopeCookie;
    SELECT @scopeCookie AS ScopeCookie;
  `;
}
