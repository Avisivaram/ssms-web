import React, { useLayoutEffect } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import SplitPane from 'react-split-pane';
import AppHeader from '../app-header/AppHeader';
import SpinKitCube from '../common/SpinKitCube';
import { debouncedResizeChart } from '../common/tauChartRef';
import SchemaInfoLoader from '../schema/SchemaInfoLoader';
import {
  openQueryRoute,
  QueryTabLocationState,
} from '../stores/editor-actions';
import { useEditorStore } from '../stores/editor-store';
import useShortcuts from '../utilities/use-shortcuts';
import DocumentTitle from './DocumentTitle';
import EditorNavProtection from './EditorNavProtection';
import EditorPaneSchemaSidebar from './EditorPaneSchemaSidebar';
import EditorPaneVis from './EditorPaneVis';
import NotFoundModal from './NotFoundModal';
import QueryEditorResultPane from './QueryEditorResultPane';
import QueryEditorSqlEditor from './QueryEditorSqlEditor';
import QueryTabs from './QueryTabs';
import QuerySaveModal from './QuerySaveModal';
import Toolbar from './Toolbar';
import UnsavedQuerySelector from './UnsavedQuerySelector';
import styles from './QueryEditor.module.css';

interface Params {
  queryId?: string;
}

function QueryEditor() {
  const { queryId: routeQueryId } = useParams<Params>();
  const requestedQueryId = routeQueryId === 'new' ? undefined : routeQueryId;
  const sessionId = useEditorStore((state) => state.focusedSessionId);
  const queryId =
    useEditorStore((state) => state.getFocusedSession().queryId) || '';
  const queryStatus = useEditorStore(
    (state) => state.getFocusedSession().queryStatus
  );
  const { state } = useLocation<QueryTabLocationState | undefined>();
  const requestedSessionId = state?.queryTabId;
  useShortcuts();

  useLayoutEffect(() => {
    openQueryRoute(requestedQueryId, requestedSessionId);
  }, [requestedQueryId, requestedSessionId]);

  return (
    <div className={styles.workspace}>
      <AppHeader />
      <QueryTabs />
      <div
        role="tabpanel"
        id="query-editor-panel"
        aria-labelledby={`query-tab-${sessionId}`}
        className={styles.panel}
      >
        {queryStatus === 'loading' ? (
          <div
            className="h-100 w-100 flex-center"
            role="status"
            aria-label="Loading query"
          >
            <SpinKitCube />
          </div>
        ) : (
          queryStatus !== 'notFound' && (
            <>
              <Toolbar />
              <div className={styles.editor}>
                <EditorPaneSchemaSidebar queryId={queryId}>
                  {/* @ts-expect-error SplitPane types are off */}
                  <SplitPane
                    split="horizontal"
                    minSize={100}
                    defaultSize={'60%'}
                    maxSize={-100}
                    onChange={() => debouncedResizeChart(queryId)}
                  >
                    <EditorPaneVis queryId={queryId}>
                      <QueryEditorSqlEditor
                        key={sessionId}
                        sessionId={sessionId}
                      />
                    </EditorPaneVis>
                    <QueryEditorResultPane key={sessionId} />
                  </SplitPane>
                </EditorPaneSchemaSidebar>
              </div>
            </>
          )
        )}
      </div>
      <UnsavedQuerySelector />
      <DocumentTitle queryId={queryId} />
      <SchemaInfoLoader />
      <QuerySaveModal />
      <NotFoundModal visible={queryStatus === 'notFound'} queryId={queryId} />
      <EditorNavProtection />
    </div>
  );
}

export default QueryEditor;
