import message from '../common/message';
import { api } from '../utilities/api';
import {
  getOpenQueryTabs,
  ProcedureEdit,
  useEditorStore,
} from './editor-store';

export interface WorkspaceTab {
  id: string;
  queryId?: string;
  connectionId: string;
  draft?: string;
  name: string;
  batchId?: string;
  showSchema: boolean;
  procedure?: Pick<ProcedureEdit, 'endpoint' | 'database'> & {
    revision: string;
  };
  procedureDirty?: boolean;
}

export interface Workspace {
  activeTabId: string;
  tabs: WorkspaceTab[];
}

export interface SavedWorkspace {
  enabled: boolean;
  revision: number;
  workspace?: Workspace;
}

function snapshot(): Workspace | undefined {
  const { editorSessions, focusedSessionId, queuedEditorSessions } =
    useEditorStore.getState();
  const tabs = [...getOpenQueryTabs(editorSessions), ...queuedEditorSessions]
    .filter(
      (tab) =>
        tab.queryStatus !== 'notFound' &&
        (!tab.procedureEdit || tab.procedureEdit.revision)
    )
    .map((tab): WorkspaceTab => {
      const procedure = tab.procedureEdit;
      return {
        id: tab.id,
        queryId: tab.queryId,
        connectionId: tab.connectionId,
        name: tab.queryName,
        draft: !tab.queryId || tab.unsavedChanges ? tab.queryText : undefined,
        batchId: tab.batchId || undefined,
        showSchema: tab.showSchema,
        procedure: procedure?.revision
          ? {
              endpoint: procedure.endpoint,
              database: procedure.database,
              revision: procedure.revision,
            }
          : undefined,
        procedureDirty: procedure ? tab.unsavedChanges : undefined,
      };
    });
  if (!tabs.length) return;
  return {
    tabs,
    activeTabId:
      tabs.find(({ id }) => id === focusedSessionId)?.id ?? tabs[0].id,
  };
}

let stop: (() => void) | undefined;
let flush: (() => Promise<void>) | undefined;

export async function saveWorkspaceBeforeSignout() {
  await flush?.();
}

export function stopWorkspaceSaving() {
  stop?.();
  stop = undefined;
  flush = undefined;
}

export function startWorkspaceSaving(ownerId: string, initialRevision: number) {
  stopWorkspaceSaving();
  let revision = initialRevision;
  let previous = JSON.stringify(snapshot());
  let pending: Promise<void> | undefined;
  let timer: number | undefined;
  let stopped = false;
  let warned = false;

  async function save(keepalive = false): Promise<void> {
    if (stopped || useEditorStore.getState().workspaceOwnerId !== ownerId)
      return;
    if (pending) {
      await pending;
      if (keepalive || warned) return;
    }
    if (stopped || pending) return;
    const workspace = snapshot();
    const serialized = JSON.stringify(workspace);
    if (!workspace || serialized === previous) return;
    const body = { ownerId, revision, workspace };
    const canKeepAlive =
      keepalive && new Blob([JSON.stringify(body)]).size < 60000;
    pending = api
      .putEditorWorkspace(body, canKeepAlive)
      .then(({ data, error, status }) => {
        if (stopped) return;
        if (data) {
          previous = serialized;
          revision = data.revision;
          warned = false;
        } else {
          if (!warned) message.error(error || 'Could not save your workspace.');
          warned = true;
          if (status === 401 || status === 403 || status === 409)
            stopWorkspaceSaving();
        }
      })
      .finally(() => {
        pending = undefined;
      });
    await pending;
  }

  const unsubscribe = useEditorStore.subscribe((state, prior) => {
    if (
      state.editorSessions === prior.editorSessions &&
      state.focusedSessionId === prior.focusedSessionId
    )
      return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void save(), 350);
  });
  const onHidden = () => {
    if (document.visibilityState === 'hidden') void save(true);
  };
  const onPageHide = () => void save(true);
  document.addEventListener('visibilitychange', onHidden);
  window.addEventListener('pagehide', onPageHide);
  flush = async () => {
    window.clearTimeout(timer);
    await save();
  };
  stop = () => {
    stopped = true;
    unsubscribe();
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', onHidden);
    window.removeEventListener('pagehide', onPageHide);
  };
}
