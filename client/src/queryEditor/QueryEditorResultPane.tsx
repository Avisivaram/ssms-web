import React, { useId, useState } from 'react';
import Button from '../common/Button';
import QueryResultContainer from '../common/QueryResultContainer';
import QueryResultRunning from '../common/QueryResultRunning';
import { setMouseOverResultPane } from '../stores/editor-actions';
import {
  useEditorStore,
  useSessionBatch,
  useSessionIsRunning,
  useSessionSelectedStatementId,
  useStatementStatus,
} from '../stores/editor-store';
import { Statement } from '../types';
import { api } from '../utilities/api';
import QueryResultHeader from './QueryResultHeader';
import QueryResultGrids, { ResultGrid } from './QueryResultGrids';
import StatementsTable from './StatementsTable';
import styles from './QueryEditorResultPane.module.css';

const tabs = ['Results', 'Messages'] as const;

function statementStatus(statement: Statement) {
  switch (statement.status) {
    case 'queued':
      return 'Queued';
    case 'started':
      return 'Running…';
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return statement.error?.title || 'Statement failed';
    case 'finished':
      if (statement.additionalResults?.length) {
        const results = [statement, ...statement.additionalResults];
        const rows = results.reduce(
          (total, result) => total + (result.rowCount ?? 0),
          0
        );
        return `Completed · ${results.length} result sets · ${rows} ${
          rows === 1 ? 'row' : 'rows'
        } returned`;
      }
      if (statement.rowCount) {
        const count = statement.rowCount;
        return `Completed · ${count} ${count === 1 ? 'row' : 'rows'} returned`;
      }
      return 'Completed';
  }
}

function QueryEditorResultPane() {
  const id = useId();
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]>('Results');
  const selectedStatementId = useSessionSelectedStatementId();
  const isRunning = useSessionIsRunning();
  const status = useStatementStatus(selectedStatementId);

  // Batch reference will change frequently during load
  // This component should be cheap to render though so this should be okay
  const batch = useSessionBatch();
  const [statementsListBatchId, setStatementsListBatchId] = useState<string>();
  const queryError = useEditorStore(
    (state) => state.getFocusedSession().queryError
  );
  const procedureEdit = useEditorStore(
    (state) => state.getFocusedSession().procedureEdit
  );

  const grids: ResultGrid[] = [];
  for (const statement of batch?.statements ?? []) {
    if (
      statement.status !== 'finished' ||
      (selectedStatementId && statement.id !== selectedStatementId)
    ) {
      continue;
    }
    const results = [
      {
        columns: statement.columns ?? [],
        rowCount: statement.rowCount ?? 0,
        incomplete: statement.incomplete,
      },
      ...(statement.additionalResults ?? []),
    ];
    results.forEach((result, resultIndex) => {
      if (result.columns.length) {
        grids.push({
          statementId: statement.id,
          statementSequence: statement.sequence,
          resultIndex,
          result,
        });
      }
    });
  }
  const showStatementsList = !!batch && statementsListBatchId === batch.id;
  const showGridStack =
    grids.length > 1 && (!!selectedStatementId || !showStatementsList);

  // This API call is also made in QueryResultContainer
  // Calls will be shared. This is here to access loading status
  const { data, error } = api.useStatementResults(
    showGridStack ? undefined : selectedStatementId,
    status
  );

  if (procedureEdit) {
    return (
      <div className={styles.pane}>
        <div className={styles.messages}>
          {queryError ? (
            <div role="alert" className={styles.error}>
              {queryError.message || String(queryError)}
            </div>
          ) : (
            <div role="status">
              {isRunning
                ? 'Applying stored procedure changes…'
                : procedureEdit.applied
                ? 'Stored procedure updated.'
                : 'Edit the definition, then select Apply changes.'}
            </div>
          )}
        </div>
      </div>
    );
  }

  let paneContent = null;
  // In order to prevent jitter on loading/runnig indicator all loading state needs to be figured at this level
  if (showGridStack) {
    paneContent = (
      <QueryResultGrids
        grids={grids}
        showStatement={(batch?.statements.length ?? 0) > 1}
      />
    );
  } else if (
    // User started run and haven't gotten initial batch data back yet
    (isRunning && !batch) ||
    // user ran single query and it is still running
    (isRunning && batch?.statements.length === 1) ||
    // selected statement is still running or queued
    (selectedStatementId && (status === 'queued' || status === 'started')) ||
    // selected statement's data is loading from fetch
    (selectedStatementId && status === 'finished' && !data && !error)
  ) {
    paneContent = <QueryResultRunning />;
  } else if (selectedStatementId) {
    paneContent = <QueryResultContainer statementId={selectedStatementId} />;
  } else if (batch?.statements) {
    paneContent = <StatementsTable statements={batch?.statements || []} />;
  }

  return (
    <div
      className={styles.pane}
      onMouseOver={() => setMouseOverResultPane(true)}
      onMouseLeave={() => setMouseOverResultPane(false)}
    >
      <div
        className={styles.tabs}
        role="tablist"
        aria-label="Query output"
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
            return;
          }
          event.preventDefault();
          const nextTab =
            event.key === 'Home' ||
            (event.key !== 'End' && activeTab === 'Messages')
              ? 'Results'
              : 'Messages';
          setActiveTab(nextTab);
          document.getElementById(`${id}-${nextTab}-tab`)?.focus();
        }}
      >
        {tabs.map((tab) => (
          <button
            type="button"
            role="tab"
            id={`${id}-${tab}-tab`}
            aria-selected={activeTab === tab}
            aria-controls={`${id}-${tab}-panel`}
            tabIndex={activeTab === tab ? 0 : -1}
            key={tab}
            onClick={() => setActiveTab(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
      <div
        className={styles.results}
        role="tabpanel"
        id={`${id}-Results-panel`}
        aria-labelledby={`${id}-Results-tab`}
        hidden={activeTab !== 'Results'}
      >
        <div className={styles.toolbar}>
          <QueryResultHeader rows={data} showGridStack={showGridStack} />
          {!selectedStatementId && grids.length > 1 && (
            <Button
              variant="primary-ghost"
              onClick={() =>
                setStatementsListBatchId(
                  showStatementsList ? undefined : batch?.id
                )
              }
            >
              {showStatementsList ? 'Result grids' : 'Statements'}
            </Button>
          )}
        </div>
        <div className={styles.resultBody}>{paneContent}</div>
      </div>
      <div
        className={styles.messages}
        role="tabpanel"
        id={`${id}-Messages-panel`}
        aria-labelledby={`${id}-Messages-tab`}
        hidden={activeTab !== 'Messages'}
        tabIndex={0}
      >
        {batch?.statements.map((statement) => (
          <section className={styles.statement} key={statement.id}>
            {batch.statements.length > 1 && (
              <div className={styles.statementLabel}>
                Statement {statement.sequence}
              </div>
            )}
            {!!statement.messages?.length && (
              <div>{statement.messages.join('\n')}</div>
            )}
            <div
              className={
                statement.status === 'error' ? styles.error : undefined
              }
            >
              {statementStatus(statement)}
            </div>
            {statement.startTime && (
              <div>
                Started: {new Date(statement.startTime).toLocaleString()}
                {typeof statement.durationMs === 'number' &&
                  ` · Runtime: ${statement.durationMs.toLocaleString()} ms`}
              </div>
            )}
          </section>
        ))}
        {queryError ? (
          <div className={styles.error}>
            {queryError.message || String(queryError)}
          </div>
        ) : !batch?.statements.length ? (
          <div>{isRunning ? 'Running…' : 'No messages yet.'}</div>
        ) : null}
      </div>
    </div>
  );
}

export default React.memo(QueryEditorResultPane);
