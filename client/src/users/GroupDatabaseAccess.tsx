import React, { useState } from 'react';
import useSWR from 'swr';
import Button from '../common/Button';
import Select from '../common/Select';
import { permissionLabels } from '../connectionAccesses/databasePermissions';
import { ConnectionAccess } from '../types';
import { api } from '../utilities/api';
import styles from './UserGroupsPage.module.css';

interface Props {
  group: string;
  grants: ConnectionAccess[];
  onSaved: () => Promise<unknown>;
  onClose: () => void;
}

function PermissionTable({
  connectionId,
  group,
  grants,
  onSaved,
  onClose,
  onBusy,
}: Props & { connectionId: string; onBusy: (busy: boolean) => void }) {
  const [edits, setEdits] = useState(new Map<string, string[]>());
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const { data, error } = useSWR(
    `/api/connection-accesses/databases/${encodeURIComponent(connectionId)}`,
    (url: string) => api.get<string[]>(url)
  );
  const active = new Map(
    grants.flatMap((grant) =>
      grant.databaseName &&
      grant.connectionId === connectionId &&
      new Date(grant.expiryDate).getTime() > Date.now()
        ? [[grant.databaseName, grant] as const]
        : []
    )
  );
  const eligible = new Set(data?.data ?? []);
  const databases = [...new Set([...eligible, ...active.keys()])].sort((a, b) =>
    a.localeCompare(b)
  );
  const permissions = Object.entries(permissionLabels);

  function change(database: string, permission: string, checked: boolean) {
    const existing = active.get(database)?.databasePermissions ?? [];
    const selected = edits.get(database) ?? existing;
    const next = checked
      ? [...selected, permission]
      : selected.filter((value) => value !== permission);
    const updatedEdits = new Map(edits);
    if (
      next.length === existing.length &&
      next.every((value) => existing.includes(value))
    ) {
      updatedEdits.delete(database);
    } else {
      updatedEdits.set(database, next);
    }
    setEdits(updatedEdits);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edits.size || saving) return;
    setSaving(true);
    onBusy(true);
    setErrors([]);
    const failed = new Map(edits);
    const problems: string[] = [];
    // Each database is an independent SQL transaction. Keep successful rows
    // saved, and let the admin retry only the rows that failed.
    for (const [databaseName, databasePermissions] of edits) {
      const grant = active.get(databaseName);
      try {
        let response;
        if (!grant) {
          response = await api.post('/api/connection-accesses', {
            connectionId,
            databaseName,
            databasePermissions,
            groupName: group,
          });
        } else if (databasePermissions.length) {
          response = await api.put(`/api/connection-accesses/${grant.id}`, {
            databasePermissions,
          });
        } else {
          response = await api.put(
            `/api/connection-accesses/${grant.id}/expire`,
            {}
          );
        }
        if (response.error) {
          problems.push(`${databaseName}: ${response.error}`);
        } else {
          failed.delete(databaseName);
        }
      } catch {
        problems.push(`${databaseName}: Could not save permissions.`);
      }
    }
    try {
      await onSaved();
    } catch {
      problems.push(
        'Could not refresh the grant list. Reopen this editor before making more changes.'
      );
    }
    setSaving(false);
    onBusy(false);
    setEdits(failed);
    setErrors(problems);
    if (!problems.length) onClose();
  }

  return (
    <form onSubmit={save}>
      {!data && !error && <p role="status">Loading databases…</p>}
      {(data?.error || error) && (
        <p role="alert">Could not load eligible databases.</p>
      )}
      {data?.data && !databases.length && <p>No eligible databases.</p>}
      {databases.length > 0 && (
        <>
          <p className={styles.hint}>
            Select permissions for each database. Clear all permissions in a row
            to revoke access.
          </p>
          <div className={styles.tableScroll}>
            <table className={styles.permissionsTable}>
              <thead>
                <tr>
                  <th scope="col">Database</th>
                  {permissions.map(([permission, label]) => (
                    <th key={permission} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {databases.map((database) => {
                  const selected =
                    edits.get(database) ??
                    active.get(database)?.databasePermissions ??
                    [];
                  const canEdit = eligible.has(database);
                  return (
                    <tr key={database}>
                      <th scope="row">
                        {database}
                        {!canEdit && (
                          <small>Not eligible for new permissions</small>
                        )}
                        {!canEdit && active.has(database) && (
                          <button
                            className={styles.clear}
                            type="button"
                            disabled={saving || !selected.length}
                            onClick={() =>
                              setEdits(new Map(edits).set(database, []))
                            }
                          >
                            Clear permissions
                          </button>
                        )}
                      </th>
                      {permissions.map(([permission, label]) => (
                        <td key={permission}>
                          <input
                            type="checkbox"
                            aria-label={`${label} for ${database}`}
                            checked={selected.includes(permission)}
                            disabled={saving || !canEdit}
                            onChange={(event) =>
                              change(
                                database,
                                permission,
                                event.currentTarget.checked
                              )
                            }
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {Array.from(edits.values()).some((selected) =>
            selected.includes('ddladmin')
          ) && (
            <p className={styles.hint}>
              DDL Admin can alter or drop database objects.
            </p>
          )}
        </>
      )}
      {errors.length > 0 && (
        <ul className={styles.errors} role="alert">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      <div className={styles.actions}>
        <Button disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          htmlType="submit"
          disabled={saving || !edits.size}
        >
          {saving ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

export default function GroupDatabaseAccess(
  props: Props & { onBusy: (busy: boolean) => void }
) {
  const { data, error } = api.useConnections();
  const connections = (data ?? []).filter(
    (connection) =>
      connection.driver === 'sqlserver-windows' &&
      connection.supportsCancellation
  );
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const connectionId = selected || connections[0]?.id;
  if (error) return <p role="alert">Could not load SQL Server connections.</p>;
  if (!data) return <p role="status">Loading SQL Server connections…</p>;
  if (!connectionId)
    return <p>No supported Windows-authenticated SQL Server connection.</p>;

  return (
    <>
      {connections.length > 1 && (
        <label className={styles.connectionField}>
          Connection
          <Select
            value={connectionId}
            disabled={busy}
            onChange={(event: React.ChangeEvent<HTMLSelectElement>) =>
              setSelected(event.currentTarget.value)
            }
          >
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      <PermissionTable
        key={connectionId}
        {...props}
        connectionId={connectionId}
        onBusy={(saving) => {
          setBusy(saving);
          props.onBusy(saving);
        }}
      />
    </>
  );
}
