export const DATABASES_SQL = `
  SELECT name
  FROM sys.databases
  WHERE state = 0 AND HAS_DBACCESS(name) = 1
  ORDER BY name
`;

export function databaseSchemaSql(database) {
  const catalog = `[${database.replace(/]/g, ']]')}]`;
  return `
    SELECT s.name AS schema_name, t.name AS table_name,
           c.name AS column_name, ty.name AS data_type,
           c.column_id AS ordinal_position, NULL AS procedure_name,
           RTRIM(t.type) AS table_type
    FROM ${catalog}.sys.schemas s
    LEFT JOIN ${catalog}.sys.objects t
      ON t.schema_id = s.schema_id AND t.type IN ('U', 'V', 'ET')
    LEFT JOIN ${catalog}.sys.columns c ON c.object_id = t.object_id
    LEFT JOIN ${catalog}.sys.types ty ON ty.user_type_id = c.user_type_id
    WHERE s.name NOT IN ('sys', 'INFORMATION_SCHEMA')
    UNION ALL
    SELECT s.name, NULL, NULL, NULL, NULL, p.name, NULL
    FROM ${catalog}.sys.procedures p
    JOIN ${catalog}.sys.schemas s ON p.schema_id = s.schema_id
    ORDER BY schema_name, table_name, ordinal_position, procedure_name
  `;
}
