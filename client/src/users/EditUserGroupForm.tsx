import React, { useState } from 'react';
import Button from '../common/Button';
import FormExplain from '../common/FormExplain';
import message from '../common/message';
import Spacer from '../common/Spacer';
import { User } from '../types';
import { api } from '../utilities/api';
import UserGroupInput from './UserGroupInput';

interface Props {
  user: User;
  groups: string[];
  onSaved: () => void;
}

export default function EditUserGroupForm({ user, groups, onSaved }: Props) {
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const value = draft ?? user.groupName ?? '';
  const groupName = value.trim();

  const saveGroup = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!groupName || groupName === user.groupName || saving) {
      return;
    }
    setSaving(true);
    const response = await api.put(`/api/users/${user.id}`, { groupName });
    setSaving(false);
    if (response.error) {
      return message.error('Group update failed: ' + response.error);
    }
    onSaved();
  };

  return (
    <form onSubmit={saveGroup}>
      <UserGroupInput
        groups={groups}
        value={value}
        onChange={setDraft}
        required
      />
      <FormExplain>
        Choose an existing group or type a name to create one.
      </FormExplain>
      <Spacer size={2} />
      <Button
        htmlType="submit"
        variant="primary"
        disabled={saving || !groupName || groupName === user.groupName}
      >
        Save group
      </Button>
    </form>
  );
}
