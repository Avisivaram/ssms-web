import { ConnectionSchema, Schema, SchemaTable } from '../types';

function searchTables(
  tables: SchemaTable[],
  searchRegEx: RegExp,
  includeColumns: boolean
) {
  const res: SchemaTable[] = [];
  tables.forEach((table) => {
    if (
      searchRegEx.test(table.name) ||
      (includeColumns &&
        table.columns.some((col) => searchRegEx.test(col.name)))
    ) {
      res.push(table);
    }
  });
  return res;
}

/**
 * Search connectionSchema (the hierarchy object storage of schema data) for the search string passed in
 * @param connectionSchema
 * @param  search
 */
export default function searchSchemaInfo(
  connectionSchema: ConnectionSchema,
  search: string,
  { includeColumns = true } = {}
) {
  const filteredSchemas: Schema[] = [];
  let searchRegEx: RegExp;
  try {
    searchRegEx = new RegExp(search, 'i');
  } catch {
    searchRegEx = new RegExp(
      search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      'i'
    );
  }

  if (connectionSchema.schemas) {
    connectionSchema.schemas.forEach((schema) => {
      // if the search matches the schema add the entire schema. search box says "Search schema" so....
      if (searchRegEx.test(schema.name)) {
        const filteredSchema = { ...schema, tables: [...schema.tables] };
        filteredSchemas.push(filteredSchema);
      } else {
        const filteredTables = searchTables(
          schema.tables,
          searchRegEx,
          includeColumns
        );
        const procedures = schema.procedures?.filter((name) =>
          searchRegEx.test(name)
        );
        const filteredSchema = {
          ...schema,
          tables: filteredTables,
          procedures,
        };
        if (filteredTables.length || procedures?.length) {
          filteredSchemas.push(filteredSchema);
        }
      }
    });
    return { schemas: filteredSchemas } as ConnectionSchema;
  }

  if (connectionSchema.tables) {
    const filteredTables = searchTables(
      connectionSchema.tables,
      searchRegEx,
      includeColumns
    );
    return { tables: filteredTables } as ConnectionSchema;
  }

  return connectionSchema;
}
