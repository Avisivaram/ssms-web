import React, { useState } from 'react';
import Button from '../common/Button';
import Input from '../common/Input';
import { api } from '../utilities/api';
import styles from './UserGroupsPage.module.css';

export default function AddUserGroupForm({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function addGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError('');
    const response = await api.post('/api/user-groups', { name: name.trim() });
    setSaving(false);
    if (response.error) {
      setError(response.error);
    } else {
      onSaved();
    }
  }

  return (
    <form onSubmit={addGroup}>
      <label className={styles.connectionField}>
        Group name
        <Input
          value={name}
          maxLength={80}
          required
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      {error && (
        <p className={styles.errors} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <Button
          variant="primary"
          htmlType="submit"
          disabled={saving || !name.trim()}
        >
          {saving ? 'Adding…' : 'Add group'}
        </Button>
      </div>
    </form>
  );
}
