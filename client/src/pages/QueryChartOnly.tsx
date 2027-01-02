import React, { useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import ExportButton from '../common/ExportButton';
import IncompleteDataNotification from '../common/IncompleteDataNotification';
import QueryResultRunning from '../common/QueryResultRunning';
import SqlpadTauChart from '../common/SqlpadTauChart';
import ThemeToggle from '../common/ThemeToggle';
import { exportPng } from '../common/tauChartRef';
import { openStandaloneQuery } from '../stores/editor-actions';
import {
  useLastStatementId,
  useSessionChartFields,
  useSessionChartType,
  useSessionIsRunning,
  useSessionQueryError,
  useSessionQueryName,
  useStatementColumns,
  useStatementIncomplete,
  useStatementRowCount,
  useStatementStatus,
} from '../stores/editor-store';
import { api } from '../utilities/api';
import { APP_NAME } from '../app-name';
import styles from './StandaloneQuery.module.css';

type Props = {
  queryId: string;
};

function QueryChartOnly() {
  const { queryId } = useParams<Props>();
  const isRunning = useSessionIsRunning();
  const statementId = useLastStatementId();
  const queryError = useSessionQueryError();
  const rowCount = useStatementRowCount(statementId);
  const name = useSessionQueryName();
  const incomplete = useStatementIncomplete(statementId);
  const chartFields = useSessionChartFields();
  const chartType = useSessionChartType();
  const columns = useStatementColumns(statementId);
  const status = useStatementStatus(statementId);
  const { data: rows } = api.useStatementResults(statementId, status);

  useEffect(() => openStandaloneQuery(queryId), [queryId]);

  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  const chart = useMemo(() => {
    return {
      chartType,
      fields: chartFields,
    };
  }, [chartType, chartFields]);

  if (isRunning || rowCount === undefined) {
    return (
      <div className={styles.page}>
        <QueryResultRunning />
      </div>
    );
  }

  const onSaveImageClick = () => {
    exportPng(queryId, name || '');
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        {name && <h1 className={styles.title}>{name}</h1>}
        <div className={styles.actions}>
          {incomplete && <IncompleteDataNotification />}
          <ExportButton
            statementId={statementId}
            onSaveImageClick={onSaveImageClick}
          />
          <ThemeToggle />
        </div>
      </div>
      <div className={styles.panel}>
        <SqlpadTauChart
          queryId={queryId}
          chartConfiguration={chart}
          columns={columns}
          rows={rows}
          queryError={queryError}
          isRunning={isRunning}
        />
      </div>
    </div>
  );
}

export default QueryChartOnly;
