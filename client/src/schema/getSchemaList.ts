import escapeRegExp from 'lodash/escapeRegExp';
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
  isExpanded?: boolean;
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
  databaseSchemas: ReadonlyMap<string, DatabaseSchemaState>,
  searchExpanded: ExpandedMap = {}
) {
  const items: SchemaListItem[] = [];
  const isExpanded = (id: string, revealMatches = false) =>
    searchExpanded[id] ?? (revealMatches || Boolean(expanded[id]));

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
        isExpanded: !databaseScoped && isExpanded(id),
        level,
      });
      if (!databaseScoped && isExpanded(id)) {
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

  function addFolder(name: string, schemaPath: string[], revealMatches: boolean) {
    const id = `${itemId(schemaPath, true)}:${name}`;
    const open = isExpanded(id, revealMatches);
    items.push({
      type: 'folder',
      id,
      path: [],
      name,
      isExpanded: open,
      level: schemaPath.length,
    });
    return open;
  }

  function addSchema(
    schema: ConnectionSchema,
    database?: string,
    revealMatches = false
  ) {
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
        isExpanded: isExpanded(id, revealMatches),
        level: parent.length,
      });
      if (!isExpanded(id, revealMatches)) continue;
      if (databaseScoped) {
        if (entry.tables.length && addFolder('Tables', path, revealMatches)) {
          addTables(entry.tables, path, path.length + 1, true);
        }
        if (
          entry.procedures?.length &&
          addFolder('Stored procedures', path, revealMatches)
        ) {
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

  const searchTerm = search.toLowerCase();
  const literalSearch = escapeRegExp(search);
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
    const nameMatches = name.toLowerCase().includes(searchTerm);
    const filteredSchema =
      searchTerm && browserSchema
        ? searchSchemaInfo(browserSchema, literalSearch, {
            includeColumns: false,
          })
        : undefined;
    const revealMatches = Boolean(filteredSchema?.schemas?.length);
    if (!nameMatches && !revealMatches) {
      continue;
    }
    const schema = revealMatches ? filteredSchema : browserSchema;

    const id = databaseId(name);
    const open = isExpanded(id, revealMatches);
    items.push({
      type: 'database',
      id,
      path: [name],
      name,
      level: 0,
      isExpanded: open,
    });
    if (!open) {
      continue;
    }
    if (schema?.schemas?.length) {
      addSchema(schema, name, revealMatches);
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
