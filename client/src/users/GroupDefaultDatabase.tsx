import React, { useState } from 'react';
import Select from '../common/Select';
import { ConnectionAccess } from '../types';
import { api } from '../utilities/api';
import styles from './UserGroupsPage.module.css';

interface Props {
  group: string;
  grants: ConnectionAccess[];
  onSaved: () => Promise<unknown>;
}

export default function GroupDefaultDatabase({
  group,
  grants,
  onSaved,
}: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const available = grants.filter(
    (grant) =>
      grant.databaseName && new Date(grant.expiryDate).getTime() > Date.now()
  );
  const defaultId = available.find((grant) => grant.isGroupDefault)?.id;

  async function selectDefault(event: React.ChangeEvent<HTMLSelectElement>) {
    const value = event.currentTarget.value;
    setSaving(true);
    setError('');
    try {
      const result = await api.put(
        '/api/connection-accesses/default-database',
        {
          groupName: group,
          grantId: value ? Number(value) : null,
        }
      );
      if (result.error) {
        setError(result.error);
      } else {
        await onSaved();
      }
    } catch {
      setError('Could not refresh the default database. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.defaultField}>
      <label>
        Default database
        <Select
          aria-label={`Default database for ${group}`}
          value={defaultId ?? ''}
          disabled={saving || available.length === 0}
          onChange={selectDefault}
        >
          <option value="">
            {available.length ? 'No default' : 'No database grants'}
          </option>
          {available.map((grant) => (
            <option key={grant.id} value={grant.id}>
              {grant.databaseName}
              {available.some(
                (other) =>
                  other.id !== grant.id &&
                  other.databaseName === grant.databaseName
              )
                ? ` — ${grant.connectionName}`
                : ''}
            </option>
          ))}
        </Select>
      </label>
      {saving && <span role="status">Saving default…</span>}
      {error && (
        <p className={styles.errors} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
