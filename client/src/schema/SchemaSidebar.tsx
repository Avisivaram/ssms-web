import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  MenuPopover,
} from '@reach/menu-button';
import OpenIcon from 'mdi-react/MenuDownIcon';
import ClosedIcon from 'mdi-react/MenuRightIcon';
import RefreshIcon from 'mdi-react/RefreshIcon';
import React, {
  ChangeEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Measure from 'react-measure';
import { FixedSizeList as List, ListChildComponentProps } from 'react-window';
import useSWR from 'swr';
import { useDebounce } from 'use-debounce';
import Divider from '../common/Divider';
import ErrorBlock from '../common/ErrorBlock';
import IconButton from '../common/IconButton';
import Input from '../common/Input';
import Sidebar from '../common/Sidebar';
import SpinKitCube from '../common/SpinKitCube';
import Text from '../common/Text';
import Tooltip from '../common/Tooltip';
import {
  loadSchema,
  openProcedureTab,
  openTableQueryTab,
  toggleSchemaItem,
} from '../stores/editor-actions';
import {
  ExpandedMap,
  useSchemaState,
  useSessionConnectionId,
  useSessionSchemaExpanded,
} from '../stores/editor-store';
import { api } from '../utilities/api';
import getSchemaList, {
  databaseId,
  DatabaseSchemaState,
  SchemaListItem,
} from './getSchemaList';
import ImportDataDialog from './ImportDataDialog';
import styles from './SchemaSidebar.module.css';

const ICON_SIZE = 22;
const ICON_STYLE = { marginBottom: -6, marginRight: 0, marginLeft: -6 };
const NO_DATABASES: string[] = [];
const MAX_ACTIVE_CATALOG_REQUESTS = 4;

const SchemaList = React.forwardRef<
  HTMLUListElement,
  React.HTMLProps<HTMLUListElement>
>(({ style, ...props }, ref) => (
  <ul {...props} ref={ref} style={{ ...style, margin: 0, padding: 0 }} />
));

function formatIdentifiers(path: string[], quoteChars = '') {
  const leftQuote = quoteChars[0] || '';
  const rightQuote = quoteChars[1] || quoteChars[0] || '';

  return path
    .map((name) => {
      const escaped = rightQuote
        ? name.split(rightQuote).join(rightQuote + rightQuote)
        : name;
      return `${leftQuote}${escaped}${rightQuote}`;
    })
    .join('.');
}

/**
 * Input fields for clipboard copy value sourcing
 * The input must be visible/displayed somewhere, in our case offscreen
 * @param props
 */
function OffScreenInput({ id, value }: { id: string; value: string }) {
  return (
    <input
      id={id}
      type="text"
      readOnly
      style={{ position: 'absolute', left: -9999 }}
      value={value}
    />
  );
}

/**
 * MenuItem to query for related input rendered and select and copy its text
 * @param props
 */
function CopyMenuItem({ id, value }: { id: string; value: string }) {
  return (
    <MenuItem
      onSelect={() => {
        const copyText: HTMLInputElement | null = document.querySelector(id);
        if (copyText) {
          copyText.select();
          document.execCommand('copy');
        }
      }}
    >
      Copy <span className="monospace-font">{value}</span> to clipboard
    </MenuItem>
  );
}

interface RowData {
  connectionId: string;
  toggleItem: (row: SchemaListItem) => void;
  visibleItems: SchemaListItem[];
}

function SchemaRow({ index, style, data }: ListChildComponentProps<RowData>) {
  const { visibleItems, toggleItem, connectionId } = data;
  const row = visibleItems[index];

  if (!row) {
    return null;
  }

  const classNames = [styles.schemaItem];

  let icon = null;

  const expandable =
    row.type === 'database' || row.type === 'folder' || row.hasChildren;
  if (expandable) {
    classNames.push(styles.expandable);
    icon =
      row.isExpanded ? (
        <OpenIcon size={ICON_SIZE} style={ICON_STYLE} />
      ) : (
        <ClosedIcon size={ICON_SIZE} style={ICON_STYLE} />
      );
  }

  const indentationPadding = row.level * 20 + (!expandable ? 10 : 0);

  const description = row.description ? (
    <Tooltip
      key="colDesc"
      label={row.description}
      style={{
        maxWidth: '300px',
        whiteSpace: 'normal',
      }}
    >
      <span>{row.description}</span>
    </Tooltip>
  ) : null;

  const dataType = row.dataType ? <span>{row.dataType}</span> : null;

  let secondary = null;
  if (dataType && description) {
    secondary = (
      <Text type="secondary" style={{ paddingLeft: 8 }}>
        {dataType} - {description}
      </Text>
    );
  } else if (dataType) {
    secondary = (
      <Text type="secondary" style={{ paddingLeft: 8 }}>
        {dataType}
      </Text>
    );
  } else if (description) {
    secondary = (
      <Text type="secondary" style={{ paddingLeft: 8 }}>
        {description}
      </Text>
    );
  }

  return (
    <li
      data-schema-row={row.path.length > 0 ? index : undefined}
      className={classNames.join(' ')}
      style={{ ...style, paddingLeft: indentationPadding }}
    >
      {expandable ? (
        <button
          type="button"
          className={styles.rowButton}
          aria-expanded={Boolean(row.isExpanded)}
          onClick={() => toggleItem(row)}
        >
          {icon}
          {row.name}
        </button>
      ) : row.type === 'procedure' ? (
        <button
          type="button"
          className={styles.rowButton}
          title="Modify stored procedure"
          onClick={() => openProcedureTab(connectionId, row.path, 'modify')}
        >
          {row.name}
        </button>
      ) : (
        row.name
      )}
      {secondary}
    </li>
  );
}

function SchemaSidebar() {
  const connectionId = useSessionConnectionId();
  const [search, setSearch] = useState('');
  const searchTerm = search.trim();
  const [debouncedSearch] = useDebounce(searchTerm, 250);
  const [searchExpanded, setSearchExpanded] = useState<ExpandedMap>({});
  const listRef = useRef<List>(null);
  const [dimensions, setDimensions] = useState({
    width: -1,
    height: -1,
  });

  const [contextTop, setContextTop] = useState(0);
  const [contextLeft, setContextLeft] = useState(0);
  const [schemaItem, setSchemaItem] = useState<SchemaListItem>();
  const schemaItemPath = schemaItem?.path ?? [];
  const [importDatabase, setImportDatabase] = useState<string>();

  const expanded = useSessionSchemaExpanded(connectionId);
  const { loading, connectionSchema, error } = useSchemaState(connectionId);
  const catalogUrl = connectionId
    ? `/api/connections/${encodeURIComponent(connectionId)}/databases`
    : null;
  const { data: catalog, mutate: refreshCatalog } = useSWR(
    catalogUrl,
    (url: string) => api.get<{ databases: string[] }>(url),
    { revalidateOnFocus: false }
  );
  const databaseNames = catalog?.data?.databases ?? NO_DATABASES;
  const [databaseSchemas, setDatabaseSchemas] = useState(
    () => new Map<string, DatabaseSchemaState>()
  );
  const searchingCatalog = Boolean(searchTerm && databaseNames.length);
  const searchPending =
    searchingCatalog &&
    databaseNames.some((name) => {
      const state = databaseSchemas.get(name);
      return !state?.schema && !state?.error;
    });
  const searchIncomplete =
    searchingCatalog &&
    !searchPending &&
    databaseNames.some((name) => databaseSchemas.get(name)?.error);
  const isCatalogTable =
    schemaItem?.type === 'table' && schemaItemPath.length === 3;
  const tableConnectionId = isCatalogTable
    ? databaseSchemas.get(schemaItemPath[0])?.schema?.connectionId
    : undefined;
  const selectTableSql = `SELECT * FROM ${formatIdentifiers(
    schemaItemPath,
    '[]'
  )}`;

  useEffect(() => {
    if (!catalogUrl) {
      return;
    }
    const canSearch = Boolean(searchTerm && searchTerm === debouncedSearch);
    const inFlight = [...databaseSchemas.values()].filter(
      (state) => !state.schema && !state.error
    ).length;
    const missing = databaseNames
      .filter(
        (name) =>
          (expanded[databaseId(name)] || canSearch) && !databaseSchemas.has(name)
      )
      .slice(0, Math.max(0, MAX_ACTIVE_CATALOG_REQUESTS - inFlight));
    if (!missing.length) {
      return;
    }

    const pending = new Map(databaseSchemas);
    for (const name of missing) {
      const request: DatabaseSchemaState = {};
      pending.set(name, request);
      api
        .get<NonNullable<DatabaseSchemaState['schema']>>(
          `${catalogUrl}/${encodeURIComponent(name)}`
        )
        .then(({ data, error }) => {
          setDatabaseSchemas((previous) => {
            if (previous.get(name) !== request) {
              return previous;
            }
            return new Map(previous).set(name, {
              schema: data,
              error: data
                ? undefined
                : error || 'Could not load database metadata',
            });
          });
        });
    }
    setDatabaseSchemas(pending);
  }, [
    catalogUrl,
    databaseNames,
    databaseSchemas,
    debouncedSearch,
    expanded,
    searchTerm,
  ]);

  useEffect(() => {
    listRef.current?.scrollTo(0);
  }, [searchTerm]);

  const handleRefreshClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (connectionId) {
      loadSchema(connectionId, true);
      setDatabaseSchemas(new Map());
      refreshCatalog();
    }
  };

  const visibleItems = useMemo(
    () =>
      getSchemaList(
        connectionSchema || {},
        expanded,
        searchTerm,
        databaseNames,
        databaseSchemas,
        searchExpanded
      ),
    [
      connectionSchema,
      expanded,
      searchTerm,
      databaseNames,
      databaseSchemas,
      searchExpanded,
    ]
  );
  const searchStatus = searchPending
    ? 'Searching databases…'
    : searchIncomplete
    ? 'Some databases could not be searched. Refresh to try again.'
    : searchTerm && !visibleItems.length
    ? 'No matches found.'
    : undefined;

  let content: ReactNode = null;
  if (catalog?.error || (!databaseNames.length && error)) {
    content = <ErrorBlock>{catalog?.error || error}</ErrorBlock>;
  } else if (connectionId && (!catalog || (!databaseNames.length && loading))) {
    content = (
      <div className={styles.schemaSpinner}>
        <SpinKitCube />
      </div>
    );
  } else {
    content = (
      <List
        ref={listRef}
        // Position absolute takes the list out of flow for react-measure.
        style={{ position: 'absolute' }}
        height={dimensions.height}
        innerElementType={SchemaList}
        itemCount={visibleItems.length}
        itemData={{
          visibleItems,
          toggleItem: (row: SchemaListItem) => {
            if (searchingCatalog) {
              setSearchExpanded((previous) => ({
                ...previous,
                [row.id]: !row.isExpanded,
              }));
            } else {
              toggleSchemaItem(connectionId, row);
            }
          },
          connectionId,
        }}
        itemKey={(index, data) => data.visibleItems[index].id}
        itemSize={22}
        width={dimensions.width}
        overscanCount={10}
      >
        {SchemaRow}
      </List>
    );
  }

  // On right-click we'd like to show a context menu related to item clicked
  // The way this works is kind of hacky:
  // * We take note of location clicked
  // * Move hidden menu button to location
  // * Fire a click event on that hidden menu button
  function handleContextMenu(event: React.MouseEvent) {
    event.preventDefault();

    // target needs casting as no way of knowing what it is
    const target = (event.target as Element).closest('[data-schema-row]');
    const rowIndex = target?.getAttribute('data-schema-row');
    const row = rowIndex == null ? undefined : visibleItems[Number(rowIndex)];

    setSchemaItem(row);
    setContextTop(event.clientY);
    setContextLeft(event.clientX);

    if (row) {
      const el = document.getElementById('context-menu');
      const clickEvent = document.createEvent('MouseEvents');
      clickEvent.initEvent('mousedown', true, true);
      el?.dispatchEvent(clickEvent);
    }
  }

  return (
    <Measure
      bounds
      onResize={(contentRect) => {
        if (contentRect.bounds) {
          setDimensions(contentRect.bounds);
        }
      }}
    >
      {({ measureRef }) => (
        <Sidebar>
          <div style={{ display: 'flex' }}>
            <Input
              value={search}
              placeholder={
                databaseNames.length
                  ? 'Search databases, schemas, tables, or procedures'
                  : 'Search schema'
              }
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setSearch(event.target.value);
                setSearchExpanded({});
              }}
            />
            <IconButton
              tooltip="Refresh schema"
              style={{ marginLeft: 8 }}
              disabled={loading}
              onClick={handleRefreshClick}
            >
              <RefreshIcon />
            </IconButton>
          </div>

          <Divider style={{ margin: '4px 0' }} />
          {searchStatus && (
            <div className={styles.searchStatus} role="status">
              {searchStatus}
            </div>
          )}

          {/* Input fields for copy-paste value sourcing */}
          <OffScreenInput
            id="schema-copy-value-no-quote"
            value={formatIdentifiers(schemaItemPath)}
          />
          <OffScreenInput
            id="schema-copy-value-quote"
            value={formatIdentifiers(schemaItemPath, '"')}
          />
          <OffScreenInput
            id="schema-copy-value-bracket"
            value={formatIdentifiers(schemaItemPath, '[]')}
          />

          {/* 
            This menu is hidden and moves around based on where context-menu click happens 
            This is hacky but works! reach-ui does not expose the menu components 
            in a way that allows them to be used for context menu
          */}
          <Menu>
            <MenuButton
              id="context-menu"
              style={{
                visibility: 'hidden',
                position: 'fixed',
                height: 1,
                left: contextLeft,
                top: contextTop,
              }}
            >
              Hidden context menu
            </MenuButton>
            <MenuPopover style={{ zIndex: 999999 }}>
              <MenuItems>
                {schemaItem?.type === 'database' && (
                  <MenuItem onSelect={() => setImportDatabase(schemaItem.name)}>
                    Import data
                  </MenuItem>
                )}
                {schemaItem?.type === 'procedure' && (
                  <>
                    <MenuItem
                      onSelect={() =>
                        openProcedureTab(
                          connectionId,
                          schemaItemPath,
                          'execute'
                        )
                      }
                    >
                      Execute stored procedure
                    </MenuItem>
                    <MenuItem
                      onSelect={() =>
                        openProcedureTab(connectionId, schemaItemPath, 'modify')
                      }
                    >
                      Modify stored procedure
                    </MenuItem>
                  </>
                )}
                {isCatalogTable ? (
                  <MenuItem
                    disabled={!tableConnectionId}
                    onSelect={() => {
                      if (tableConnectionId) {
                        openTableQueryTab(
                          tableConnectionId,
                          `${selectTableSql};`
                        );
                      }
                    }}
                  >
                    <span className="monospace-font">{selectTableSql}</span>
                  </MenuItem>
                ) : (
                  <>
                    <CopyMenuItem
                      id="#schema-copy-value-no-quote"
                      value={formatIdentifiers(schemaItemPath)}
                    />
                    <CopyMenuItem
                      id="#schema-copy-value-quote"
                      value={formatIdentifiers(schemaItemPath, '"')}
                    />
                    <CopyMenuItem
                      id="#schema-copy-value-bracket"
                      value={formatIdentifiers(schemaItemPath, '[]')}
                    />
                  </>
                )}
              </MenuItems>
            </MenuPopover>
          </Menu>

          {importDatabase && (
            <ImportDataDialog
              connectionId={connectionId}
              database={importDatabase}
              onClose={() => setImportDatabase(undefined)}
              onImported={() => {
                setDatabaseSchemas((previous) => {
                  const next = new Map(previous);
                  next.delete(importDatabase);
                  return next;
                });
                loadSchema(connectionId, true);
                setImportDatabase(undefined);
              }}
            />
          )}

          <div
            style={{
              display: 'flex',
              flexGrow: 1,
            }}
          >
            <div
              ref={measureRef}
              onContextMenu={handleContextMenu}
              style={{
                display: 'flex',
                width: '100%',
              }}
            >
              {content}
            </div>
          </div>
        </Sidebar>
      )}
    </Measure>
  );
}

export default React.memo(SchemaSidebar);
