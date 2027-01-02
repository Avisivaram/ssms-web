import queryString from 'query-string';
import React, { useEffect } from 'react';
import { APP_NAME } from '../app-name';
import { useParams } from 'react-router-dom';
import ExportButton from '../common/ExportButton';
import IncompleteDataNotification from '../common/IncompleteDataNotification';
import QueryResultContainer from '../common/QueryResultContainer';
import QueryResultRunning from '../common/QueryResultRunning';
import ThemeToggle from '../common/ThemeToggle';
import { openStandaloneQuery } from '../stores/editor-actions';
import {
  useSessionIsRunning,
  useSessionQueryName,
  useSessionStatementIdBySequence,
  useStatementIncomplete,
  useStatementRowCount,
} from '../stores/editor-store';
import styles from './StandaloneQuery.module.css';

type Props = {
  queryId: string;
};

interface ParsedQueryString {
  sequence?: string;
  connectionClientId?: string;
}

function QueryTableOnly() {
  const { queryId } = useParams<Props>();
  const qs: ParsedQueryString = queryString.parse(window.location.search);
  const sequence = qs.sequence ? parseInt(qs.sequence) : undefined;

  const statementId = useSessionStatementIdBySequence(sequence);

  const isRunning = useSessionIsRunning();
  const rowCount = useStatementRowCount(statementId);
  const name = useSessionQueryName();
  const incomplete = useStatementIncomplete(statementId);

  useEffect(() => openStandaloneQuery(queryId), [queryId]);

  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  if (isRunning || rowCount === undefined) {
    return (
      <div className={styles.page}>
        <QueryResultRunning />
      </div>
    );
  }

  let title = name || '';
  if (sequence) {
    title += ` (statement #${sequence})`;
  }

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        {title && <h1 className={styles.title}>{title}</h1>}
        <div className={styles.actions}>
          {incomplete && <IncompleteDataNotification />}
          <ExportButton statementId={statementId} />
          <ThemeToggle />
        </div>
      </div>
      <div className={styles.panel}>
        <QueryResultContainer statementId={statementId} />
      </div>
    </div>
  );
}

export default QueryTableOnly;
