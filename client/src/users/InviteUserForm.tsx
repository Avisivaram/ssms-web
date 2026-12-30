import React, { ChangeEvent, FormEvent, useState } from 'react';
import Button from '../common/Button';
import FormExplain from '../common/FormExplain';
import Input from '../common/Input';
import message from '../common/message';
import Select from '../common/Select';
import Spacer from '../common/Spacer';
import { api } from '../utilities/api';
import useAppContext from '../utilities/use-app-context';
import UserGroupInput from './UserGroupInput';

interface Props {
  groups: string[];
  onInvited: () => void;
}

function InviteUserForm({ groups, onInvited }: Props) {
  const { config } = useAppContext();
  const [userId, setUserId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [isInviting, setIsInviting] = useState<boolean>(false);
  const [syncAuthRole, setSyncAuthRole] = useState<boolean>(false);

  const onInviteClick = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const user = {
      userId,
      role,
      groupName: groupName.trim() || undefined,
      syncAuthRole,
    };
    setIsInviting(true);
    const json = await api.post('/api/users', user);
    setIsInviting(false);
    if (json.error) {
      message.error('Add user failed: ' + json.error);
      return false;
    }
    setUserId(null);
    setRole(null);
    setGroupName('');
    onInvited();
  };

  return (
    <div>
      <form onSubmit={onInviteClick}>
        <label>
          User ID
          <Input
            name="userId"
            type="text"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={userId || ''}
            error={!userId}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setUserId(e.target.value)
            }
          />
        </label>
        <Spacer size={2} />

        <label>
          Role
          <Select
            name="role"
            required
            value={role || ''}
            onChange={(event: ChangeEvent<HTMLSelectElement>) =>
              setRole(event.target.value)
            }
            error={!role}
          >
            <option value="" />
            <option value="editor">Editor</option>
            <option value="admin">Admin</option>
          </Select>
          <FormExplain>
            Admins can manage database connections and users
          </FormExplain>
        </label>

        <Spacer size={2} />
        <UserGroupInput
          groups={groups}
          value={groupName}
          onChange={setGroupName}
          placeholder={role === 'admin' ? 'Administrators' : undefined}
        />
        <FormExplain>
          Choose a group or enter a new name. Leave blank to use the default
          group.
        </FormExplain>

        {config?.ldapConfigured && config?.ldapRolesConfigured && (
          <>
            <Spacer size={2} />
            <input
              type="checkbox"
              checked={syncAuthRole}
              id="syncAuthRole"
              name="syncAuthRole"
              onChange={(e) => setSyncAuthRole(e.target.checked)}
            />
            <label htmlFor="syncAuthRole" style={{ marginLeft: 8 }}>
              Sync role with LDAP auth
            </label>
            <FormExplain>
              If LDAP Role filters are enabled, role assignment will be kept in
              sync as users log in if checked. Users created by LDAP
              auto-sign-up will have this turned on by default.
            </FormExplain>
          </>
        )}

        <Spacer size={3} />
        <div>
          <Button
            htmlType="submit"
            className="w-100"
            variant="primary"
            disabled={isInviting}
          >
            Add user
          </Button>
        </div>
      </form>
    </div>
  );
}

export default InviteUserForm;
