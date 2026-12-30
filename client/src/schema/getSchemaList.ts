import { ConnectionSchema, SchemaTable } from '../types';
import { ExpandedMap } from '../stores/editor-store';
import searchSchemaInfo from './searchSchemaInfo';

export interface SchemaListItem {
  type:
    | 'database'
    | 'schema'
    | 'folder'
    | 'table'
    | 'column'
    | 'procedure'
    | 'status';
  id: string;
  path: string[];
  name: string;
  description?: string;
  dataType?: string;
  hasChildren?: boolean;
  level: number;
}

export interface DatabaseSchemaState {
  schema?: ConnectionSchema & { connectionId?: string };
  error?: string;
}

function itemId(path: string[], databaseScoped: boolean) {
  return databaseScoped ? JSON.stringify(path) : path.join('.');
}

export function databaseId(name: string) {
  return itemId([name], true);
}

export default function getSchemaList(
  connectionSchema: ConnectionSchema,
  expanded: ExpandedMap,
  search: string,
  databases: string[],
  databaseSchemas: ReadonlyMap<string, DatabaseSchemaState>
) {
  const items: SchemaListItem[] = [];

  function addTables(
    tables: SchemaTable[],
    parent: string[],
    level: number,
    databaseScoped: boolean
  ) {
    for (const table of tables) {
      const path = [...parent, table.name];
      const id = itemId(path, databaseScoped);
      items.push({
        type: 'table',
        id,
        path,
        name: table.name,
        description: table.description,
        hasChildren: !databaseScoped && table.columns.length > 0,
        level,
      });
      if (!databaseScoped && expanded[id]) {
        for (const column of table.columns) {
          const columnPath = [...path, column.name];
          items.push({
            type: 'column',
            id: itemId(columnPath, databaseScoped),
            path: columnPath,
            name: column.name,
            description: column.description,
            dataType: column.dataType,
            level: level + 1,
          });
        }
      }
    }
  }

  function addFolder(name: string, schemaPath: string[]) {
    const id = `${itemId(schemaPath, true)}:${name}`;
    items.push({
      type: 'folder',
      id,
      path: [],
      name,
      level: schemaPath.length,
    });
    return expanded[id];
  }

  function addSchema(schema: ConnectionSchema, database?: string) {
    const databaseScoped = database !== undefined;
    const parent = databaseScoped ? [database] : [];
    for (const entry of schema.schemas || []) {
      const path = [...parent, entry.name];
      const id = itemId(path, databaseScoped);
      items.push({
        type: 'schema',
        id,
        path,
        name: entry.name,
        description: entry.description,
        hasChildren: Boolean(entry.tables.length || entry.procedures?.length),
        level: parent.length,
      });
      if (!expanded[id]) continue;
      if (databaseScoped) {
        if (entry.tables.length && addFolder('Tables', path)) {
          addTables(entry.tables, path, path.length + 1, true);
        }
        if (entry.procedures?.length && addFolder('Stored procedures', path)) {
          for (const name of entry.procedures) {
            const procedurePath = [...path, name];
            items.push({
              type: 'procedure',
              id: itemId(procedurePath, true),
              path: procedurePath,
              name,
              level: path.length + 1,
            });
          }
        }
      } else {
        addTables(entry.tables, path, path.length, databaseScoped);
      }
    }
    if (!databaseScoped && schema.tables) {
      addTables(schema.tables, parent, parent.length, databaseScoped);
    }
  }

  if (!databases.length) {
    addSchema(searchSchemaInfo(connectionSchema, search));
    return items;
  }

  for (const name of databases) {
    const state = databaseSchemas.get(name);
    const browserSchema = state?.schema && {
      schemas: state.schema.schemas
        ?.map((entry) => ({
          ...entry,
          tables: entry.tables.filter((table) => table.tableType !== 'V'),
        }))
        .filter((entry) => entry.tables.length || entry.procedures?.length),
    };
    const nameMatches = name.toLowerCase().includes(search.toLowerCase());
    const schema =
      browserSchema &&
      (nameMatches
        ? browserSchema
        : searchSchemaInfo(browserSchema, search, { includeColumns: false }));
    const hasMatches = Boolean(schema?.schemas?.length);
    if (!nameMatches && state?.schema && !hasMatches) {
      continue;
    }

    const id = databaseId(name);
    items.push({ type: 'database', id, path: [name], name, level: 0 });
    if (!expanded[id]) {
      continue;
    }
    if (schema && hasMatches) {
      addSchema(schema, name);
    } else {
      items.push({
        type: 'status',
        id: `${id}:status`,
        path: [],
        name:
          state?.error ||
          (schema ? 'No tables or stored procedures to show' : 'Loading…'),
        level: 1,
      });
    }
  }
  return items;
}
