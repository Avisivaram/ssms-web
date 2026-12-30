import React, { useState } from 'react';
import useSWR from 'swr';
import Button from '../common/Button';
import Modal from '../common/Modal';
import swrFetcher from '../utilities/swr-fetcher';
import styles from './AuditLogModal.module.css';

interface AuditEntry {
  id: string;
  action: string;
  actor?: string;
  userId?: string;
  connectionId?: string;
  databaseName?: string;
  objectName?: string;
  batchId?: string;
  requestedAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number | string;
  status: string;
  httpStatus?: number;
}

interface AuditDetail extends AuditEntry {
  sqlText?: string;
  statements: {
    sequence: number;
    statementText: string;
    status: string;
    startTime?: string;
    durationMs?: number;
    rowCount?: number;
  }[];
}

const actions: Record<string, string> = {
  run: 'Run',
  run_selection: 'Run selection',
  cancel_request: 'Cancel request',
  open_session: 'Open database session',
  import_preview: 'Preview import',
  import: 'Import data',
  alter_procedure: 'Apply procedure changes',
};

function time(value?: string) {
  return value ? new Date(value).toISOString() : '—';
}

function runtime(value?: number | string) {
  return value == null ? '—' : `${Number(value).toLocaleString()} ms`;
}

function AuditLogContent() {
  const [cursor, setCursor] = useState('');
  const [selected, setSelected] = useState<string>();
  const { data, error, mutate } = useSWR<{
    entries: AuditEntry[];
    hasMore: boolean;
  }>(`/api/audit-events${cursor}`, swrFetcher);
  const { data: detail, error: detailError } = useSWR<AuditDetail>(
    selected ? `/api/audit-events/${selected}` : null,
    swrFetcher
  );
  const last = data?.entries[data.entries.length - 1];

  function move(nextCursor: string) {
    setSelected(undefined);
    setCursor(nextCursor);
  }

  return (
    <div className={styles.content}>
      <div className={styles.actions}>
        <Button onClick={() => void mutate()}>Refresh</Button>
        {cursor && <Button onClick={() => move('')}>Newest</Button>}
        <Button
          disabled={!data?.hasMore}
          onClick={() =>
            last &&
            move(
              '?' +
                new URLSearchParams({
                  before: last.requestedAt,
                  beforeId: last.id,
                })
            )
          }
        >
          Older
        </Button>
      </div>
      {error && <p role="alert">{String(error)}</p>}
      {!data && !error && <p role="status">Loading audit events…</p>}
      {data?.entries.length === 0 && <p>No audit events on this page.</p>}
      {!!data?.entries.length && (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>
                <th>Action</th>
                <th>User ID</th>
                <th>Target</th>
                <th>Requested (UTC)</th>
                <th>Started (UTC)</th>
                <th>Runtime</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <Button
                      variant="ghost"
                      aria-pressed={selected === entry.id}
                      onClick={() => setSelected(entry.id)}
                    >
                      {actions[entry.action] ?? entry.action}
                    </Button>
                  </td>
                  <td>{entry.actor || entry.userId || 'Unauthenticated'}</td>
                  <td>
                    {[
                      entry.databaseName || entry.connectionId,
                      entry.objectName,
                    ]
                      .filter(Boolean)
                      .join(' / ') || '—'}
                  </td>
                  <td>{time(entry.requestedAt)}</td>
                  <td>{time(entry.startedAt)}</td>
                  <td>{runtime(entry.durationMs)}</td>
                  <td>
                    {entry.status === 'pending'
                      ? 'Outcome pending'
                      : entry.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detailError && <p role="alert">{String(detailError)}</p>}
      {selected && !detail && !detailError && (
        <p role="status">Loading event…</p>
      )}
      {detail && (
        <section aria-label="Audit event details">
          <h3>{actions[detail.action] ?? detail.action}</h3>
          <p>
            Ended (UTC): {time(detail.finishedAt)}
            {detail.httpStatus && ` · HTTP ${detail.httpStatus}`}
            {detail.batchId && ` · Batch ${detail.batchId}`}
          </p>
          {detail.sqlText && (
            <pre aria-label="Submitted SQL">{detail.sqlText}</pre>
          )}
          {detail.statements.map((statement) => (
            <details key={statement.sequence}>
              <summary>
                Statement {statement.sequence} · {statement.status} · Started
                (UTC): {time(statement.startTime)} · Runtime:{' '}
                {runtime(statement.durationMs)}
                {statement.rowCount != null && ` · ${statement.rowCount} rows`}
              </summary>
              <pre>{statement.statementText}</pre>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}

export default function AuditLogModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  return (
    <Modal title="Audit log" width="94%" visible={visible} onClose={onClose}>
      {visible && <AuditLogContent />}
    </Modal>
  );
}
