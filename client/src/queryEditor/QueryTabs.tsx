import CloseIcon from 'mdi-react/CloseIcon';
import PlusIcon from 'mdi-react/PlusIcon';
import React, { KeyboardEvent, useEffect } from 'react';
import {
  activateQueryTab,
  closeQueryTab,
  openNewQueryTab,
} from '../stores/editor-actions';
import {
  getOpenQueryTabs,
  MAX_QUERY_TABS,
  QUERY_TAB_LIMIT_MESSAGE,
  useEditorStore,
} from '../stores/editor-store';
import styles from './QueryTabs.module.css';

function focusTab(sessionId: string) {
  requestAnimationFrame(() =>
    document.getElementById(`query-tab-${sessionId}`)?.focus()
  );
}

export default function QueryTabs() {
  const sessions = useEditorStore((state) => state.editorSessions);
  const activeId = useEditorStore((state) => state.focusedSessionId);
  const queuedCount = useEditorStore(
    (state) => state.queuedEditorSessions.length
  );
  const tabs = getOpenQueryTabs(sessions);
  const atLimit = tabs.length >= MAX_QUERY_TABS;

  useEffect(() => {
    document.getElementById(`query-tab-${activeId}`)?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeId]);

  function closeTab(sessionId: string) {
    closeQueryTab(sessionId);
    focusTab(useEditorStore.getState().focusedSessionId);
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) {
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowLeft':
        nextIndex = (index + tabs.length - 1) % tabs.length;
        break;
      case 'ArrowRight':
        nextIndex = (index + 1) % tabs.length;
        break;
      case 'Home':
        nextIndex = 0;
        break;
      case 'End':
        nextIndex = tabs.length - 1;
        break;
      case 'Delete':
        event.preventDefault();
        closeTab(tabs[index].id);
        return;
      default:
        return;
    }
    event.preventDefault();
    activateQueryTab(tabs[nextIndex].id);
    focusTab(tabs[nextIndex].id);
  }

  return (
    <div className={styles.bar}>
      <div className={styles.tabs} role="tablist" aria-label="Query tabs">
        {tabs.map((session, index) => {
          const active = activeId === session.id;
          const title = session.queryName || `Query ${session.tabNumber}`;
          const status = session.isRunning
            ? 'running'
            : session.unsavedChanges
            ? 'unsaved changes'
            : '';
          const label = status ? `${title}, ${status}` : title;
          return (
            <div
              className={active ? styles.activeTab : styles.tab}
              key={session.id}
              role="presentation"
            >
              <button
                id={`query-tab-${session.id}`}
                className={styles.label}
                role="tab"
                type="button"
                aria-controls="query-editor-panel"
                aria-selected={active}
                aria-label={label}
                title={label}
                tabIndex={active ? 0 : -1}
                onClick={() => activateQueryTab(session.id)}
                onKeyDown={(event) => handleKeyDown(event, index)}
              >
                <span className={styles.title}>{title}</span>
                {status && <span className={styles.dot} aria-hidden="true" />}
              </button>
              <button
                className={styles.iconButton}
                type="button"
                aria-label={`Close ${title}`}
                title={
                  session.isRunning || session.isSaving
                    ? 'Wait for this tab to finish'
                    : `Close ${title}`
                }
                disabled={session.isRunning || session.isSaving}
                onClick={() => closeTab(session.id)}
              >
                <CloseIcon size={15} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      <button
        className={styles.iconButton}
        type="button"
        aria-label="New query tab"
        title={atLimit ? QUERY_TAB_LIMIT_MESSAGE : 'New query tab'}
        onClick={openNewQueryTab}
      >
        <PlusIcon size={20} aria-hidden="true" />
      </button>
      {queuedCount > 0 && (
        <span title="Close an open tab to reopen the next saved tab">
          {queuedCount} saved {queuedCount === 1 ? 'tab' : 'tabs'} waiting
        </span>
      )}
    </div>
  );
}
