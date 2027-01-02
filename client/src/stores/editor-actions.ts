import localforage from 'localforage';
import queryString from 'query-string';
import { v4 as uuidv4 } from 'uuid';
import message from '../common/message';
import { CsvOptions, downloadCsv } from '../utilities/csv-download';
import downloadExcel from '../utilities/excel-download';
import {
  ACLRecord,
  AppInfo,
  Batch,
  BatchHistoryItem,
  Connection,
  ConnectionClient,
  QueryDetail,
} from '../types';
import { api } from '../utilities/api';
import { getHistory } from '../utilities/history';
import {
  getLocalQueryText,
  removeLocalQueryText,
  setLocalQueryText,
} from '../utilities/localQueryText';
import updateCompletions from '../utilities/updateCompletions';
import {
  EditorSession,
  getOpenQueryTabs,
  INITIAL_SESSION,
  INITIAL_STATE,
  MAX_QUERY_TABS,
  QUERY_TAB_LIMIT_MESSAGE,
  SchemaState,
  useEditorStore,
} from './editor-store';
import {
  SavedWorkspace,
  startWorkspaceSaving,
  stopWorkspaceSaving,
  Workspace,
} from './editor-workspace';

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const { getState, setState } = useEditorStore;
let initializing: { userId: string } | undefined;
const restoringBatches = new Set<string>();
const pendingConnections = new Map<
  string,
  { connectionId: string; promise: Promise<boolean> }
>();

function setSession(sessionId: string, update: Partial<EditorSession>) {
  const { editorSessions } = getState();
  const session = getState().getSession(sessionId);
  if (!session) {
    return;
  }
  setState({
    editorSessions: {
      ...editorSessions,
      [sessionId]: { ...session, ...update },
    },
  });
}

function createEditorSession(updates: Partial<EditorSession> = {}) {
  const { editorSessions, nextTabNumber, groupDefaultConnectionId } =
    getState();
  const { connectionId, showSchema } = getState().getFocusedSession();
  const session: EditorSession = {
    ...INITIAL_SESSION,
    connectionId: groupDefaultConnectionId ?? connectionId,
    showSchema,
    ...updates,
    id: uuidv4(),
    tabNumber: nextTabNumber,
  };
  setState({
    editorSessions: { ...editorSessions, [session.id]: session },
    nextTabNumber: nextTabNumber + 1,
  });
  return session;
}

function createQuerySession(updates: Partial<EditorSession> = {}) {
  if (getOpenQueryTabs(getState().editorSessions).length >= MAX_QUERY_TABS) {
    message.error(QUERY_TAB_LIMIT_MESSAGE);
    return undefined;
  }
  return createEditorSession(updates);
}

export interface QueryTabLocationState {
  queryTabId?: string;
}

function queryTabLocation(session: EditorSession) {
  return {
    pathname: `/queries/${
      session.queryId ? encodeURIComponent(session.queryId) : 'new'
    }`,
    state: { queryTabId: session.id },
  };
}

function focusSession(sessionId: string) {
  if (getState().focusedSessionId !== sessionId) {
    setSession(sessionId, { selectedText: '' });
    setState({
      focusedSessionId: sessionId,
      showQueryModal: false,
      mouseOverResultPane: false,
    });
  }
}

export function activateQueryTab(sessionId: string) {
  const session = getState().getSession(sessionId);
  if (!session || sessionId === getState().focusedSessionId) {
    return;
  }
  getHistory()?.push(queryTabLocation(session));
}

export function openNewQueryTab() {
  const session = createQuerySession();
  if (session) activateQueryTab(session.id);
}

export function openTableQueryTab(connectionId: string, queryText: string) {
  const session = createQuerySession({
    connectionId,
    queryText,
    unsavedChanges: true,
  });
  if (session) activateQueryTab(session.id);
}

export async function openProcedureTab(
  connectionId: string,
  path: string[],
  action: 'execute' | 'modify'
) {
  const [database, schema, procedure] = path.map(encodeURIComponent);
  const endpoint = `/api/connections/${encodeURIComponent(
    connectionId
  )}/databases/${database}/procedures/${schema}/${procedure}`;
  const modify = action === 'modify';
  const procedureEdit = modify ? { endpoint, database: path[0] } : undefined;
  const session = createQuerySession({
    queryName: `${modify ? 'Modify' : 'Execute'}: ${path.join('.')}`,
    queryStatus: 'loading',
    connectionId: modify ? connectionId : '',
    procedureEdit,
    canWrite: !modify,
  });
  if (!session) return;
  activateQueryTab(session.id);

  const { data, error } = await api.get<{
    script: string;
    revision?: string;
    connectionId?: string;
  }>(modify ? endpoint : `${endpoint}?action=execute`);
  if (!getState().getSession(session.id)) return;

  if (!data) {
    const queryError = error || 'Could not load the stored procedure.';
    setSession(session.id, { queryStatus: 'ready', queryError });
    if (!modify) message.error(queryError);
    return;
  }

  setSession(session.id, {
    queryStatus: 'ready',
    connectionId: data.connectionId || connectionId,
    queryText: data.script,
    unsavedChanges: !modify,
    procedureEdit: procedureEdit && {
      ...procedureEdit,
      revision: data.revision,
      appliedScript: data.script,
    },
  });
}

export function openQueryRoute(queryId?: string, sessionId?: string) {
  const { editorSessions, getSession, getFocusedSession, resumeTabId } =
    getState();
  const history = getHistory();
  const resume =
    !queryId && !sessionId && !history?.location.search && resumeTabId
      ? getSession(resumeTabId)
      : undefined;
  if (resumeTabId) setState({ resumeTabId: undefined });
  const requested = sessionId ? getSession(sessionId) : undefined;
  const current = getFocusedSession();
  const existing = Object.values(editorSessions).find(
    (session) => !session.isPreview && session.queryId === queryId
  );
  const session =
    (requested &&
    !requested.isPreview &&
    (!queryId || requested.queryId === queryId)
      ? requested
      : undefined) ||
    resume ||
    (!queryId && !current.isPreview && !current.queryId
      ? current
      : undefined) ||
    existing ||
    createQuerySession({ queryId }) ||
    (current.isPreview ? getOpenQueryTabs(editorSessions)[0] : current);

  focusSession(session.id);
  const target = queryTabLocation(session);
  if (history && (sessionId !== session.id || queryId !== session.queryId)) {
    history.replace({
      ...history.location,
      ...target,
    });
  }
  if (session.queryId && !session.queryStatus) {
    void loadQuery(session.queryId, session.id, true).then(({ data }) => {
      if (data) {
        void connectConnectionClient(session.id);
      }
    });
  } else if (!session.queryId || session.queryStatus === 'ready') {
    void connectConnectionClient(session.id);
    if (session.batchId && !getState().batches[session.batchId]) {
      void restoreTabBatch(session.id, session.batchId);
    }
  }
}

function removeSession(sessionId: string, nextSessionId: string) {
  const { editorSessions, focusedSessionId, queuedEditorSessions } = getState();
  const session = editorSessions[sessionId];
  if (!session) {
    return;
  }
  pendingConnections.delete(sessionId);
  cleanupConnectionClient(session.connectionClient);
  const remaining = { ...editorSessions };
  delete remaining[sessionId];
  const [queued, ...rest] = queuedEditorSessions;
  const reopenQueuedTab = !session.isPreview && queued;
  if (reopenQueuedTab) remaining[queued.id] = queued;
  if (sessionId === focusedSessionId) {
    remaining[nextSessionId] = {
      ...remaining[nextSessionId],
      selectedText: '',
    };
  }
  setState({
    editorSessions: remaining,
    ...(reopenQueuedTab && { queuedEditorSessions: rest }),
    ...(sessionId === focusedSessionId
      ? {
          focusedSessionId: nextSessionId,
          showQueryModal: false,
          mouseOverResultPane: false,
        }
      : {}),
  });
}

export function closeQueryTab(sessionId: string) {
  const { editorSessions, focusedSessionId } = getState();
  const session = editorSessions[sessionId];
  if (!session || session.isRunning || session.isSaving) {
    return;
  }
  if (
    session.unsavedChanges &&
    !window.confirm('Close this query tab and discard its unsaved changes?')
  ) {
    return;
  }
  if (session.unsavedChanges && session.queryId) {
    removeLocalQueryText(session.queryId);
  }
  const tabs = getOpenQueryTabs(editorSessions);
  const index = tabs.findIndex((tab) => tab.id === sessionId);
  const next =
    tabs[index + 1] ||
    tabs[index - 1] ||
    getState().queuedEditorSessions[0] ||
    createEditorSession();
  removeSession(sessionId, next.id);
  if (sessionId === focusedSessionId) {
    getHistory()?.replace(queryTabLocation(next));
  }
}

export function openStandaloneQuery(queryId: string) {
  const previousSessionId = getState().focusedSessionId;
  const session = createEditorSession({ isPreview: true, queryId });
  focusSession(session.id);
  void loadQuery(queryId, session.id).then(({ data }) => {
    if (data) {
      void runQuery(session.id);
    }
  });
  return () => removeSession(session.id, previousSessionId);
}

// Schedule connectionClient Heartbeat
// This only does work if data exists to do the work on
// Assumption here is that the API call will finish in the 10 seconds this is scheduled for
setInterval(async () => {
  const { editorSessions } = getState();
  for (const sessionId of Object.keys(editorSessions)) {
    const { connectionClient } = getState().getSession(sessionId) || {};

    if (connectionClient) {
      const updateJson = await api.put(
        `/api/connection-clients/${connectionClient.id}`,
        {}
      );

      const currentConnectionClient =
        getState().getSession(sessionId)?.connectionClient;

      // If the connectionClient changed since hearbeat, do nothing
      if (
        !currentConnectionClient ||
        currentConnectionClient.id !== connectionClient?.id
      ) {
        continue;
      }

      // If the PUT didn't return a connectionClient object or has an error,
      // the connectionClient has been disconnected
      if (updateJson.error || !updateJson.data) {
        setSession(sessionId, {
          connectionClient: undefined,
        });
      } else {
        setSession(sessionId, {
          connectionClient: updateJson.data,
        });
      }
    }
  }
}, 10000);

function setBatch(sessionId: string, batchId: string, batch: Batch) {
  const { batches, statements } = getState();
  const session = getState().getSession(sessionId);
  if (!session) {
    return;
  }
  const { selectedStatementId } = session;

  const updatedStatements = {
    ...statements,
  };

  if (batch?.statements) {
    for (const statement of batch.statements) {
      updatedStatements[statement.id] = statement;
    }
    if (batch.statements.length === 1) {
      const onlyStatementId = batch.statements[0].id;
      if (selectedStatementId !== onlyStatementId) {
        setSession(sessionId, { selectedStatementId: onlyStatementId });
      }
    }
  }

  setState({
    statements: updatedStatements,
    batches: {
      ...batches,
      [batchId]: batch,
    },
  });
}

async function restoreWorkspace(
  workspace: Workspace,
  connections: Connection[]
) {
  const ids = new Set(connections.map(({ id }) => id));
  const restored = await Promise.all(
    workspace.tabs.map(async (tab, index) => {
      const response = tab.queryId
        ? await api.getQuery(encodeURIComponent(tab.queryId))
        : undefined;
      if (response?.error && ![403, 404].includes(response.status ?? 0)) {
        throw new Error('Could not restore saved query tabs.');
      }
      const saved = response?.data;
      if (
        (tab.queryId && !saved) ||
        (tab.procedure && !ids.has(tab.connectionId))
      ) {
        return undefined;
      }
      const connectionId = ids.has(tab.connectionId) ? tab.connectionId : '';
      const session: EditorSession = {
        ...INITIAL_SESSION,
        ...(saved && savedQueryFields(saved)),
        ...(!saved && { queryName: tab.name }),
        id: uuidv4(),
        tabNumber: index + 1,
        connectionId,
        queryId: tab.queryId,
        queryStatus: 'ready',
        ...(tab.draft !== undefined && { queryText: tab.draft }),
        batchId: tab.batchId,
        showSchema: tab.showSchema,
        unsavedChanges: tab.procedure
          ? Boolean(tab.procedureDirty)
          : tab.draft !== undefined && Boolean(tab.draft || saved),
        procedureEdit: tab.procedure && {
          ...tab.procedure,
          appliedScript: tab.procedureDirty ? undefined : tab.draft,
        },
        ...(tab.procedure && { canWrite: false }),
      };
      return { originalId: tab.id, session };
    })
  );
  const tabs = restored.flatMap((tab) => (tab ? [tab] : []));
  if (!tabs.length) return;
  const active =
    tabs.find((tab) => tab.originalId === workspace.activeTabId) ?? tabs[0];
  const openTabs = tabs
    .filter((tab) => tab !== active)
    .slice(0, MAX_QUERY_TABS - 1);
  const openIds = new Set([active, ...openTabs]);
  return {
    editorSessions: Object.fromEntries(
      tabs
        .filter((tab) => openIds.has(tab))
        .map(({ session }) => [session.id, session])
    ),
    queuedEditorSessions: tabs
      .filter((tab) => !openIds.has(tab))
      .map(({ session }) => session),
    focusedSessionId: active.session.id,
    resumeTabId: active.session.id,
    nextTabNumber: workspace.tabs.length + 1,
  };
}

async function restoreTabBatch(sessionId: string, batchId: string) {
  if (restoringBatches.has(sessionId)) return;
  restoringBatches.add(sessionId);
  try {
    while (getState().getSession(sessionId)?.batchId === batchId) {
      const { data, status } = await api.getBatch(encodeURIComponent(batchId));
      if (getState().getSession(sessionId)?.batchId !== batchId) return;
      if (!data || !data.statements.length) {
        if (data || status === 403 || status === 404)
          setSession(sessionId, { batchId: undefined });
        setSession(sessionId, { isRunning: false });
        return;
      }
      setBatch(sessionId, batchId, data);
      setSession(sessionId, {
        isRunning: data.status === 'started',
        canCancelQuery: Boolean(data.supportsCancellation),
      });
      if (data.status !== 'started') return;
      await sleep(500);
    }
  } finally {
    restoringBatches.delete(sessionId);
  }
}

export const initEditor = async (config: AppInfo['config'], userId: string) => {
  const state = getState();
  if (
    initializing?.userId === userId ||
    (state.initialized && state.workspaceOwnerId === userId)
  )
    return;
  if (state.workspaceOwnerId !== userId) void resetState();
  const attempt = { userId };
  initializing = attempt;
  setState({ workspaceOwnerId: userId });
  try {
    const [selectedConnectionId, connectionsResponse, saved] =
      await Promise.all([
        localforage.getItem('selectedConnectionId'),
        api.getConnections(),
        api.get<SavedWorkspace>('/api/editor-workspace'),
      ]);
    if (initializing !== attempt) return;
    if (!connectionsResponse.data)
      throw new Error('Could not load connections.');
    const connections = connectionsResponse.data;
    let restoreFailed = Boolean(saved.error);
    const restored =
      saved.data?.workspace &&
      (await restoreWorkspace(saved.data.workspace, connections).catch(() => {
        restoreFailed = true;
        return undefined;
      }));
    if (initializing !== attempt) return;

    let initialConnectionId = '';
    const groupDefaultConnectionId = connections.find(
      (connection) => connection.isGroupDefault
    )?.id;

    if (connections.length === 1) {
      initialConnectionId = connections[0].id;
    } else {
      const { defaultConnectionId } = config || {};
      if (defaultConnectionId) {
        const foundDefault = connections.find(
          (c) => c.id === defaultConnectionId
        );
        if (foundDefault) {
          initialConnectionId = defaultConnectionId;
        }
      }

      if (typeof selectedConnectionId === 'string') {
        const selectedConnection = connections.find(
          (c) => c.id === selectedConnectionId
        );
        if (selectedConnection) {
          initialConnectionId = selectedConnectionId;
        }
      }
      if (groupDefaultConnectionId) {
        initialConnectionId = groupDefaultConnectionId;
      }

      const qs = queryString.parse(window.location.search);
      const qsConnectionName = qs.connectionName;
      if (qsConnectionName) {
        const selectedConnection = connections.find(
          (c) => c.name === qsConnectionName
        );
        if (selectedConnection?.id) {
          initialConnectionId = selectedConnection?.id;
        }
      }

      const qsConnectionId = qs.connectionId;
      if (qsConnectionId) {
        const selectedConnection = connections.find(
          (c) => c.id === qsConnectionId
        );
        if (selectedConnection?.id) {
          initialConnectionId = selectedConnection?.id;
        }
      }
    }

    const { focusedSessionId } = getState();
    if (restored) {
      setState(restored);
    } else {
      setSession(focusedSessionId, { connectionId: initialConnectionId });
    }
    if (initialConnectionId) {
      loadSchema(initialConnectionId);
    }
    if (saved.data?.enabled && !restoreFailed)
      startWorkspaceSaving(userId, saved.data.revision);
    if (restoreFailed)
      message.error(
        'Could not restore your workspace. Workspace saving is unavailable until reload.'
      );
    setState({ initialized: true, groupDefaultConnectionId });
  } catch (error) {
    console.error(error);
    message.error('Error initializing application');
  } finally {
    if (initializing === attempt) initializing = undefined;
  }
};

export function toggleShowQueryModal() {
  if (getState().getFocusedSession().procedureEdit) return;
  const { showQueryModal } = getState();
  setState({ showQueryModal: !showQueryModal });
}

export function setMouseOverResultPane(mouseOverResultPane: boolean) {
  setState({ mouseOverResultPane });
}

/**
 * Reset state (on signout for example)
 */
export async function resetState(disconnect = true) {
  initializing = undefined;
  stopWorkspaceSaving();
  pendingConnections.clear();
  if (disconnect) {
    Object.values(getState().editorSessions).forEach(({ connectionClient }) => {
      cleanupConnectionClient(connectionClient);
    });
  }
  setState({ ...INITIAL_STATE });
}

/**
 * Open a connection client for the currently selected connection if supported
 */
export async function connectConnectionClient(
  sessionId = getState().focusedSessionId
) {
  const session = getState().getSession(sessionId);
  if (
    !session ||
    session.procedureEdit ||
    session.connectionClient ||
    !session.connectionId
  ) {
    return;
  }
  const { connectionId } = session;
  const pending = pendingConnections.get(sessionId);
  if (pending?.connectionId === connectionId) {
    return pending.promise;
  }

  const promise: Promise<boolean> = Promise.resolve()
    .then(() => openDatabaseSession(sessionId, connectionId, promise))
    .finally(() => {
      if (pendingConnections.get(sessionId)?.promise === promise) {
        pendingConnections.delete(sessionId);
      }
    });
  pendingConnections.set(sessionId, { connectionId, promise });
  return promise;
}

async function openDatabaseSession(
  sessionId: string,
  connectionId: string,
  promise: Promise<boolean>
) {
  // Only admins can fetch a single connection by id.
  const isCurrent = () =>
    pendingConnections.get(sessionId)?.promise === promise;
  const { data: connections, error } = await api.getConnections();
  if (error) {
    return false;
  }
  const connection = (connections || []).find(
    (connection) => connection.id === connectionId
  );

  const current = getState().getSession(sessionId);
  if (
    !current ||
    !isCurrent() ||
    current.connectionId !== connectionId ||
    current.connectionClient
  ) {
    return false;
  }

  const supportedAndEnabled =
    connection &&
    connection.supportsConnectionClient &&
    connection.multiStatementTransactionEnabled;

  if (!supportedAndEnabled) {
    return true;
  }

  const json = await api.post<ConnectionClient>('/api/connection-clients', {
    connectionId,
  });
  const latest = getState().getSession(sessionId);
  if (
    !latest ||
    !isCurrent() ||
    latest.connectionId !== connectionId ||
    latest.connectionClient
  ) {
    cleanupConnectionClient(json.data);
    return false;
  }
  if (json.error || !json.data) {
    return false;
  }

  setSession(sessionId, {
    connectionClient: json.data,
  });
  return true;
}

/**
 * Disconnect the current connection client if one exists
 */
export async function disconnectConnectionClient() {
  const { focusedSessionId } = getState();
  pendingConnections.delete(focusedSessionId);
  const { connectionClient } = getState().getFocusedSession();

  if (connectionClient) {
    api
      .delete(`/api/connection-clients/${connectionClient.id}`)
      .then((json) => {
        if (json.error) {
          message.error(json.error);
        }
      });
  }

  setSession(focusedSessionId, {
    connectionClient: undefined,
  });
}

function cleanupConnectionClient(connectionClient?: ConnectionClient) {
  // Close connection client but do not wait for this to complete
  if (connectionClient) {
    api
      .delete(`/api/connection-clients/${connectionClient.id}`)
      .then((json) => {
        if (json.error) {
          message.error(json.error);
        }
      });
  }
}

/**
 * Select connection and disconnect connectionClient if it exists
 * @param connectionId
 */
export function selectConnectionId(connectionId: string) {
  const { focusedSessionId } = getState();
  const { connectionClient, procedureEdit } = getState().getFocusedSession();
  if (procedureEdit) return;

  localforage
    .setItem('selectedConnectionId', connectionId)
    .catch((error) => message.error(error));

  pendingConnections.delete(focusedSessionId);
  cleanupConnectionClient(connectionClient);

  setSession(focusedSessionId, {
    connectionId,
    connectionClient: undefined,
  });
}

export async function changeEditorDatabase(connectionId: string) {
  const session = getState().getFocusedSession();
  if (
    session.isRunning ||
    session.isSwitchingDatabase ||
    session.procedureEdit ||
    session.connectionId === connectionId
  ) {
    return;
  }
  const { id, connectionClient } = session;
  if (!connectionClient) {
    selectConnectionId(connectionId);
    await connectConnectionClient(id);
    return;
  }

  setSession(id, { isSwitchingDatabase: true });
  try {
    const { data, error, status } = await api.post<
      ConnectionClient | { reconnectRequired: true }
    >(`/api/connection-clients/${connectionClient.id}/database`, {
      connectionId,
    });
    const current = getState().getSession(id);
    if (
      current?.connectionId !== session.connectionId ||
      (current.connectionClient?.id !== connectionClient.id && status !== 404)
    ) {
      return;
    }
    if (status === 404 || (data && 'reconnectRequired' in data)) {
      // A different scoped identity must not inherit the old SQL session.
      if (status !== 404) cleanupConnectionClient(connectionClient);
      setSession(id, { connectionId, connectionClient: undefined });
      if ((await connectConnectionClient(id)) === false) {
        message.error('Could not open the database session.');
      }
    } else if (data && 'id' in data) {
      setSession(id, { connectionId, connectionClient: data });
    } else {
      message.error(error || 'Could not switch databases.');
      return;
    }
    localforage
      .setItem('selectedConnectionId', connectionId)
      .catch((storageError) => message.error(storageError));
  } finally {
    setSession(id, { isSwitchingDatabase: false });
  }
}

export const formatQuery = async () => {
  const { focusedSessionId } = getState();
  const { queryText, procedureEdit } = getState().getFocusedSession();
  if (procedureEdit) return;

  const json = await api.post('/api/format-sql', {
    query: queryText,
  });

  if (json.error) {
    message.error(json.error);
    return;
  }

  if (!json.data || !json.data.query) {
    console.warn('unexpected API result');
    return;
  }

  if (getState().getSession(focusedSessionId)?.queryText === queryText) {
    setQueryText(json.data.query, focusedSessionId);
  }
};

/**
 * Loads query and stores in editor session state.
 * Returns a promise of API result to allow context-dependent behavior,
 * like showing not found modal in query editor.
 * @param queryId
 */
function savedQueryFields(data: QueryDetail) {
  return {
    queryText: data.queryText,
    queryName: data.name,
    tags: data.tags,
    acl: data.acl,
    chartType: data.chart?.chartType || '',
    chartFields: data.chart?.fields || {},
    canDelete: data.canDelete,
    canRead: data.canRead,
    canWrite: data.canWrite,
  };
}

const loadQuery = async (
  queryId: string,
  sessionId: string,
  recoverDraft = false
) => {
  setSession(sessionId, { queryStatus: 'loading' });
  const [response, localText] = await Promise.all([
    api.getQuery(queryId),
    recoverDraft ? getLocalQueryText(queryId) : undefined,
  ]);

  const { error, data } = response;
  if (error || !data) {
    setSession(sessionId, { queryStatus: 'notFound' });
    return response;
  }

  const session = getState().getSession(sessionId);
  if (!session) {
    return response;
  }
  const { connectionClient } = session;

  // Cleanup existing connection
  // Even if the connection isn't changing, the client should be refreshed
  // This is to prevent accidental state from carrying over
  // For example, if there is an open transaction,
  // we don't want that impacting the new query if same connectionId is used)
  pendingConnections.delete(sessionId);
  cleanupConnectionClient(connectionClient);

  setSession(sessionId, {
    // Map query object to flattened editor session data
    queryId,
    queryStatus: 'ready',
    recoveredQueryText:
      typeof localText === 'string' &&
      localText.trim() &&
      localText !== data.queryText
        ? localText
        : undefined,
    connectionId: data.connectionId,
    connectionClient: undefined,
    ...savedQueryFields(data),
    // Reset result/error/unsaved/running states
    batchId: '',
    selectedStatementId: '',
    selectedText: '',
    isRunning: false,
    queryError: undefined,
    unsavedChanges: false,
  });

  return response;
};

type RunDownload =
  | { rows: '1000' | 'all'; options: CsvOptions }
  | { rows: 'excel' };

export async function runEditorQuery(
  mode: 'auto' | 'full' | 'selection' = 'auto',
  download?: RunDownload,
  sessionId = getState().focusedSessionId
) {
  const session = getState().getSession(sessionId);
  if (!session || session.isRunning || session.isSwitchingDatabase) return;
  const { connectionId, queryText, selectedText, procedureEdit } = session;
  if (procedureEdit) {
    return applyProcedureChanges(sessionId);
  }
  if (
    (mode === 'selection' && !selectedText.trim()) ||
    (mode === 'auto' && selectedText && !selectedText.trim())
  ) {
    return;
  }
  const connected = await connectConnectionClient(sessionId);
  if (getState().getSession(sessionId)?.connectionId === connectionId) {
    if (connected === false) {
      return setSession(sessionId, {
        queryError: 'Could not open the database session. Try running again.',
      });
    }
    return runQuery(
      sessionId,
      {
        queryText,
        selectedText: mode === 'full' ? '' : selectedText,
      },
      download
    );
  }
}

export async function applyProcedureChanges(
  sessionId = getState().focusedSessionId
) {
  const session = getState().getSession(sessionId);
  if (
    !session ||
    !session.procedureEdit?.revision ||
    !session.unsavedChanges ||
    !session.queryText.trim() ||
    session.isRunning
  ) {
    return;
  }
  const { procedureEdit, queryText } = session;
  setSession(sessionId, { isRunning: true, queryError: undefined });
  const { data, error } = await api.put<{ revision?: string }>(
    procedureEdit.endpoint,
    { revision: procedureEdit.revision, script: queryText }
  );
  const current = getState().getSession(sessionId);
  if (!current) return;
  if (!data) {
    setSession(sessionId, {
      isRunning: false,
      queryError:
        error ||
        'Could not confirm that the procedure was updated. Reopen it before trying again.',
    });
    return;
  }
  setSession(sessionId, {
    isRunning: false,
    unsavedChanges: current.queryText !== queryText,
    procedureEdit: {
      ...procedureEdit,
      revision: data.revision,
      appliedScript: queryText,
      applied: true,
    },
  });
  message.success('Stored procedure updated.');
}

const runQuery = async (
  sessionId: string,
  input?: Pick<EditorSession, 'queryText' | 'selectedText'>,
  download?: RunDownload
) => {
  const session = getState().getSession(sessionId);
  if (
    !session ||
    session.isRunning ||
    session.isSwitchingDatabase ||
    session.queryStatus === 'loading' ||
    session.queryStatus === 'notFound'
  ) {
    return;
  }
  const {
    queryId,
    queryName,
    chartType,
    chartFields,
    connectionId,
    connectionClient,
  } = session;
  const { queryText, selectedText } = input ?? session;

  if (!connectionId) {
    return setSession(sessionId, {
      queryError: 'Connection required',
      selectedStatementId: '',
    });
  }

  if (!queryText) {
    return setSession(sessionId, {
      queryError: 'SQL text required',
      selectedStatementId: '',
    });
  }

  setSession(sessionId, {
    batchId: undefined,
    isRunning: true,
    isCancelling: false,
    canCancelQuery: false,
    runQueryStartTime: new Date(),
    selectedStatementId: '',
    queryError: undefined,
  });

  const postData = {
    connectionId,
    connectionClientId: connectionClient && connectionClient.id,
    queryId,
    name: queryName,
    batchText: queryText,
    selectedText,
    downloadRows: download?.rows,
    chart: {
      chartType,
      fields: chartFields,
    },
  };

  let res = await api.createBatch(postData);

  let error = res.error;
  let batch = res.data;

  if (error) {
    return setSession(sessionId, {
      queryError: error,
      isRunning: false,
    });
  }

  if (!batch) {
    return setSession(sessionId, {
      queryError: 'error creating batch',
      isRunning: false,
    });
  }

  setSession(sessionId, {
    batchId: batch.id,
    canCancelQuery: Boolean(batch.supportsCancellation),
  });
  setBatch(sessionId, batch.id, batch);

  while (
    getState().getSession(sessionId) &&
    batch?.id &&
    !(
      (batch?.status === 'finished' ||
        batch?.status === 'error' ||
        batch?.status === 'cancelled') &&
      !error
    )
  ) {
    await sleep(500);
    res = await api.getBatch(batch.id);
    error = res.error;
    batch = res.data;

    const currentClient = getState().getSession(sessionId)?.connectionClient;
    setSession(sessionId, {
      batchId: batch?.id,
      queryError: error,
      ...(batch?.databaseSessionEnded &&
      batch.connectionClientId === currentClient?.id
        ? { connectionClient: undefined }
        : {}),
    });

    if (batch) {
      setBatch(sessionId, batch.id, batch);
    }
  }

  const current = getState().getSession(sessionId);
  const selectedConnectionId =
    batch?.selectedConnectionId &&
    current?.connectionId === connectionId &&
    current.connectionClient?.id === connectionClient?.id
      ? batch.selectedConnectionId
      : undefined;
  setSession(sessionId, {
    isRunning: false,
    isCancelling: false,
    ...(selectedConnectionId ? { connectionId: selectedConnectionId } : {}),
  });
  if (
    download &&
    batch?.status === 'finished' &&
    getState().getSession(sessionId)
  ) {
    const grids = batch.statements.flatMap((statement) =>
      [statement, ...(statement.additionalResults ?? [])].flatMap(
        (result, index) =>
          result.columns?.length ? [{ statementId: statement.id, index }] : []
      )
    );
    const first = grids[0];
    if (first) {
      if (download.rows === 'excel') {
        const downloaded = await downloadExcel(
          first.statementId,
          first.index,
          true
        );
        if (downloaded && grids.length > 1) {
          message.success(
            'First result downloaded. Run each remaining query separately to export it as Excel.'
          );
        }
        return;
      }
      const downloaded = await downloadCsv(
        first.statementId,
        first.index,
        download.options,
        true
      );
      if (downloaded && grids.length > 1) {
        message.success(
          'First result downloaded. Use the other grids to download their CSV files.'
        );
      }
    } else {
      message.error(
        'The query did not return any tabular results to download.'
      );
    }
  }
};

export const cancelQuery = async () => {
  const { focusedSessionId } = getState();
  const { isRunning, isCancelling, canCancelQuery, batchId } =
    getState().getFocusedSession();
  if (!isRunning || isCancelling || !canCancelQuery || !batchId) {
    return;
  }

  setSession(focusedSessionId, { isCancelling: true });
  const { error } = await api.cancelBatch(batchId);
  if (error && getState().getSession(focusedSessionId)?.batchId === batchId) {
    setSession(focusedSessionId, { isCancelling: false });
    message.error(error);
  }
  // Polling continues until the server reports the final status.
};

export const setEditorBatchHistoryItem = async (
  batchHistoryItem: BatchHistoryItem
) => {
  // Statements might not exist if query result data is purged
  // In that case, just restore the SQL and chart config and similar
  // clear out batchId/selectedStatementId
  const hasStatements = batchHistoryItem.statements;

  const session = createQuerySession({
    queryName: batchHistoryItem.name,
    queryText: batchHistoryItem.batchText,
    chartType: batchHistoryItem.chart?.chartType,
    chartFields: batchHistoryItem.chart?.fields,
    connectionId: batchHistoryItem.connectionId,
    connectionClient: undefined,
    selectedText: '',
    batchId: hasStatements ? batchHistoryItem.id : undefined,
    selectedStatementId: undefined,
    isRunning: false,
    unsavedChanges: Boolean(batchHistoryItem.batchText),
    runQueryStartTime: batchHistoryItem.startTime,
  });
  if (!session) return;

  if (hasStatements) {
    setBatch(session.id, batchHistoryItem.id, batchHistoryItem);
  }
  activateQueryTab(session.id);
};

export const saveQuery = async (additionalUpdates?: Partial<EditorSession>) => {
  const { focusedSessionId } = getState();
  const session = getState().getFocusedSession();
  if (
    session.isSaving ||
    session.queryStatus === 'loading' ||
    session.queryStatus === 'notFound'
  ) {
    return;
  }

  // If can't write, bail early
  if (!session.canWrite) {
    setSession(focusedSessionId, { showValidation: false });
    setState({ showQueryModal: false });
    return;
  }

  const mergedSession = { ...session, ...additionalUpdates };

  const {
    queryId,
    connectionId,
    queryName,
    queryText,
    chartFields,
    chartType,
    tags,
    acl,
  } = mergedSession;

  if (!queryName) {
    setSession(focusedSessionId, { showValidation: true });
    setState({ showQueryModal: true });
    return;
  }

  setSession(focusedSessionId, { isSaving: true, saveError: undefined });
  const queryData = {
    connectionId,
    name: queryName,
    queryText,
    acl,
    chart: {
      chartType,
      fields: chartFields,
    },
    tags,
  };

  const { data, error } = queryId
    ? await api.updateQuery(queryId, queryData)
    : await api.createQuery(queryData);
  const current = getState().getSession(focusedSessionId);
  if (!current) {
    return;
  }
  const isActive = getState().focusedSessionId === focusedSessionId;
  if (error || !data) {
    setSession(focusedSessionId, {
      isSaving: false,
      saveError: error || 'Could not save query',
    });
    if (isActive) {
      setState({ showQueryModal: true });
    } else {
      message.error('Could not save query: ' + queryName);
    }
    return;
  }

  const savedValues = {
    queryText: data.queryText,
    queryName: data.name,
    connectionId: data.connectionId,
    tags: data.tags,
    acl: data.acl,
    chartType: data.chart?.chartType || '',
    chartFields: data.chart?.fields || {},
  };
  // Preserve edits made after the save request began.
  const changed = (
    Object.keys(savedValues) as Array<keyof typeof savedValues>
  ).filter((key) => current[key] !== session[key]);
  const laterEdits = Object.fromEntries(
    changed.map((key) => [key, current[key]])
  );
  if (changed.includes('queryText')) {
    setLocalQueryText(data.id, current.queryText);
  } else {
    removeLocalQueryText(data.id);
  }
  const updated = {
    ...current,
    ...savedValues,
    ...laterEdits,
    queryId: data.id,
    queryStatus: 'ready' as const,
    isSaving: false,
    unsavedChanges: changed.length > 0,
    canDelete: data.canDelete,
    canRead: data.canRead,
    canWrite: data.canWrite,
  };
  setSession(focusedSessionId, updated);
  if (isActive) {
    setState({ showQueryModal: false });
    if (!queryId) {
      getHistory()?.replace(queryTabLocation(updated));
    }
  }
};

export const handleCloneClick = () => {
  const {
    queryName,
    queryText,
    connectionId,
    tags,
    acl,
    chartType,
    chartFields,
  } = getState().getFocusedSession();
  const session = createQuerySession({
    queryName: `Copy of ${queryName}`,
    queryText,
    connectionId,
    tags,
    acl,
    chartType,
    chartFields,
    unsavedChanges: true,
  });
  if (session) activateQueryTab(session.id);
};

export const selectStatementId = (selectedStatementId: string) => {
  const { focusedSessionId } = getState();
  setSession(focusedSessionId, { selectedStatementId });
};

export const setQueryText = (
  queryText: string,
  sessionId = getState().focusedSessionId
) => {
  const session = getState().getSession(sessionId);
  if (!session || session.queryText === queryText) {
    return;
  }
  if (session.queryId) {
    setLocalQueryText(session.queryId, queryText);
  }
  setSession(sessionId, {
    queryText,
    unsavedChanges:
      !session.procedureEdit ||
      queryText !== session.procedureEdit.appliedScript,
  });
};

export function resolveRecoveredQuery(useDraft: boolean) {
  const { queryId, recoveredQueryText, id } = getState().getFocusedSession();
  if (!queryId || recoveredQueryText === undefined) {
    return;
  }
  setSession(id, { recoveredQueryText: undefined });
  if (useDraft) {
    setQueryText(recoveredQueryText, id);
  } else {
    removeLocalQueryText(queryId);
  }
}

export const setQueryName = (queryName: string) => {
  const { focusedSessionId } = getState();
  setSession(focusedSessionId, { queryName, unsavedChanges: true });
};

export const setTags = (tags: string[]) => {
  const { focusedSessionId } = getState();
  setSession(focusedSessionId, { tags, unsavedChanges: true });
};

export const setAcl = (acl: Partial<ACLRecord>[]) => {
  const { focusedSessionId } = getState();
  setSession(focusedSessionId, { acl, unsavedChanges: true });
};

export const handleQuerySelectionChange = (
  selectedText: string,
  sessionId = getState().focusedSessionId
) => {
  setSession(sessionId, { selectedText });
};

export function toggleSchema() {
  const { focusedSessionId } = getState();
  const { showSchema } = getState().getFocusedSession();
  setSession(focusedSessionId, { showSchema: !showSchema });
}

export function setSchemaState(connectionId: string, schemaState: SchemaState) {
  const { schemaStates } = getState();
  const update = {
    ...schemaStates,
    [connectionId]: schemaState,
  };
  setState({ schemaStates: update });
}

/**
 * Get schema via API and store into editor store
 * @param connectionId - connection id to get schema for
 * @param reload - force cache refresh for schema
 */
export async function loadSchema(connectionId: string, reload?: boolean) {
  const { schemaStates, focusedSessionId } = getState();
  const { showSchema } = getState().getFocusedSession();

  if (!schemaStates[connectionId] || reload) {
    setSchemaState(connectionId, {
      loading: true,
    });

    const [{ error, data }, catalog] = await Promise.all([
      api.getConnectionSchema(connectionId, reload),
      api.get<{ databases: string[] }>(
        `/api/connections/${encodeURIComponent(connectionId)}/databases`
      ),
    ]);

    if (error) {
      setSchemaState(connectionId, {
        loading: false,
        error,
      });
      // If sidebar is not shown, send error notification
      // It is otherwise shown in sidebar where schema would be
      if (!showSchema) {
        message.error(error);
      }
      return;
    }

    // Pre-expand schemas
    const expanded: { [key: string]: boolean } = {};
    // Added schemas length restriction before auto-expand.
    // This limit is there because there is no collapse-all function in the UI
    // and render time can explode quickly.
    // In datawarehousing there can be 100's of schema's each containing 50-100
    // tables and those containing each 5+ columns and manually collapsing
    // them is very annoying.
    // NOTE: the 5 here is completely arbitrary it may be preferable to not auto expand unless there is only 1.
    if (data?.schemas && data?.schemas.length <= 5) {
      data.schemas.forEach((schema) => {
        expanded[schema.name] = true;
      });
    }

    const stringCompare = new Intl.Collator('en', { sensitivity: 'base' });
    const nameCompare: {
      (a: { name: string }, b: { name: string }): number;
    } = (a, b) => stringCompare.compare(a.name, b.name);
    if (data?.schemas) {
      data.schemas.sort(nameCompare);
      data.schemas.forEach((schema) => {
        schema.tables.sort(nameCompare);
        // NOTE: we do not sort columns that can be annoying with regards to creation order.
      });
    }
    if (data?.tables) {
      data.tables.sort(nameCompare);
    }

    setSchemaState(connectionId, {
      loading: false,
      connectionSchema: data,
      databaseNames: catalog.data?.databases,
      error: undefined,
    });

    const session = getState().getSession(focusedSessionId);
    if (session) {
      const { schemaExpansions } = session;
      setSession(focusedSessionId, {
        schemaExpansions: {
          ...schemaExpansions,
          [connectionId]: { ...expanded, ...schemaExpansions[connectionId] },
        },
      });
    }
  }

  // Refresh completions
  if (getState().getFocusedSession().connectionId !== connectionId) {
    return;
  }
  const { connectionSchema, databaseNames } =
    getState().schemaStates[connectionId] ?? {};

  updateCompletions(connectionSchema ?? { schemas: [] }, databaseNames);
}

export function toggleSchemaItem(connectionId: string, item: { id: string }) {
  const { focusedSessionId } = getState();
  const { schemaExpansions } = getState().getFocusedSession();

  const expanded = { ...schemaExpansions[connectionId] };
  expanded[item.id] = !expanded[item.id];

  setSession(focusedSessionId, {
    schemaExpansions: { ...schemaExpansions, [connectionId]: expanded },
  });
}
