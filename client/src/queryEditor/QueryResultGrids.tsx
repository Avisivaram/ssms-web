import React from 'react';
import ErrorBlock from '../common/ErrorBlock';
import ExportButton from '../common/ExportButton';
import QueryResultDataTable from '../common/QueryResultDataTable';
import { StatementResult } from '../types';
import { api } from '../utilities/api';
import styles from './QueryEditorResultPane.module.css';

export interface ResultGrid {
  statementId: string;
  statementSequence: number;
  resultIndex: number;
  result: StatementResult;
}

function ResultGridCard({ grid, label }: { grid: ResultGrid; label: string }) {
  const { statementId, resultIndex, result } = grid;
  const { data, error } = api.useStatementResults(
    statementId,
    'finished',
    resultIndex
  );
  const count = result.rowCount;

  return (
    <section className={styles.resultCard} aria-label={label}>
      <div className={styles.gridHeader}>
        <strong>{label}</strong>
        <span>
          {count.toLocaleString()} {count === 1 ? 'row' : 'rows'}
          {result.incomplete ? ' · Incomplete' : ''}
        </span>
        <ExportButton statementId={statementId} resultSet={resultIndex} />
      </div>
      <div
        className={styles.gridBody}
        style={{ height: Math.min(250, 54 + count * 30) }}
      >
        {error ? (
          <ErrorBlock>Error getting query results</ErrorBlock>
        ) : data ? (
          <QueryResultDataTable columns={result.columns} rows={data} />
        ) : (
          <div role="status">Loading results…</div>
        )}
      </div>
    </section>
  );
}

export default function QueryResultGrids({
  grids,
  showStatement,
}: {
  grids: ResultGrid[];
  showStatement: boolean;
}) {
  return (
    <div className={styles.gridStack}>
      {grids.map((grid) => (
        <ResultGridCard
          key={`${grid.statementId}:${grid.resultIndex}`}
          grid={grid}
          label={
            (showStatement ? `Statement ${grid.statementSequence} · ` : '') +
            `Result ${grid.resultIndex + 1}`
          }
        />
      ))}
    </div>
  );
}
