import sortBy from 'lodash/sortBy';
import React, { ChangeEvent, useState } from 'react';
import useSWR from 'swr';
import Button from '../common/Button';
import HorizontalFormItem from '../common/HorizontalFormItem';
import Input from '../common/Input';
import message from '../common/message';
import Select from '../common/Select';
import { ConnectionAccess } from '../types';
import { api } from '../utilities/api';
import useAppContext from '../utilities/use-app-context';
import { permissionLabels } from './databasePermissions';

type Edits = {
  connectionId?: string;
  userId?: string;
  groupName?: string;
  duration?: string;
  databaseName?: string;
  databasePermissions?: string[];
};

interface UserSummary {
  id: string;
  name?: string;
  email?: string;
  ldapId?: string;
}

interface Props {
  onConnectionAccessSaved: (connectionAccess: ConnectionAccess) => void;
}

function ConnectionAccessForm({ onConnectionAccessSaved }: Props) {
  const { config } = useAppContext();
  const groupOnly = config?.sqlServerOnly;
  const databaseOnly = config?.sqlServerDatabaseAccess;
  const [connectionAccessEdits, setConnectionAccessEdits] = useState<Edits>({});
  const [creating, setCreating] = useState(false);

  let { data: apiConnections } = api.useConnections();
  const connections = databaseOnly
    ? (apiConnections ?? []).filter(
        ({ driver, supportsCancellation }) =>
          driver === 'sqlserver-windows' && supportsCancellation
      )
    : [
        {
          id: '__EVERY_CONNECTION__',
          name: 'Every Connection',
        },
      ].concat(apiConnections || []);

  let { data: apiUsers } = api.useUsers();
  const { data: userGroups } = api.useUserGroups(Boolean(groupOnly));
  const groups = (userGroups ?? []).map(({ name }) => name);

  const users: UserSummary[] = [
    {
      id: '__EVERYONE__',
      email: 'Everyone',
    },
  ];

  if (apiUsers) {
    apiUsers.forEach((user) => {
      users.push({
        id: user.id,
        email: user.email,
        name: user.name,
        ldapId: user.ldapId,
      });
    });
  }

  const setConnectionAccessValue = (key: keyof Edits, value: string) => {
    setConnectionAccessEdits((prev) => ({ ...prev, [key]: value }));
  };

  const createConnectionAccess = async (event: any) => {
    // prevent the browsers default handling of submit.
    // otherwise it will bake a get request to the url of the form with the fields as params.
    event.preventDefault();

    if (creating) {
      return;
    }

    setCreating(true);
    const payload = databaseOnly
      ? { connectionId, groupName, databaseName, databasePermissions }
      : connectionAccessEdits;
    const json = await api.post('/api/connection-accesses', payload);
    if (json.error) {
      setCreating(false);
      return message.error(json.error);
    }
    return onConnectionAccessSaved(json.data);
  };

  const {
    connectionId = databaseOnly && connections.length === 1
      ? connections[0].id
      : '',
    userId = '',
    groupName = '',
    duration = '',
    databaseName = '',
    databasePermissions = [],
  } = connectionAccessEdits;
  const { data: databaseResponse } = useSWR(
    databaseOnly && connectionId
      ? `/api/connection-accesses/databases/${encodeURIComponent(connectionId)}`
      : null,
    (url: string) => api.get<string[]>(url)
  );
  const databases = databaseResponse?.data ?? [];

  const connectionSelectOptions = [<option key="none" value="" />];

  if (!connections.length) {
    connectionSelectOptions.push(
      <option key="loading" value="">
        Loading...
      </option>
    );
  } else {
    sortBy(connections, ['name']).forEach((connection) =>
      connectionSelectOptions.push(
        <option key={connection.id} value={connection.id}>
          {connection.name}
        </option>
      )
    );
  }

  const userSelectOptions = [<option key="none" value="" />];

  if (!users.length) {
    userSelectOptions.push(
      <option key="loading" value="">
        Loading...
      </option>
    );
  } else {
    sortBy(users, ['email']).forEach((user) =>
      userSelectOptions.push(
        <option key={user.id} value={user.id}>
          {user.email || user.name || user.ldapId}
        </option>
      )
    );
  }

  return (
    <div style={{ height: '100%' }}>
      <form
        onSubmit={createConnectionAccess}
        autoComplete="off"
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
        }}
      >
        <HorizontalFormItem label="Connection">
          <Select
            aria-label="Connection"
            name="connectionId"
            value={connectionId}
            error={!connectionId}
            onChange={(event: ChangeEvent<HTMLSelectElement>) => {
              const selected = event.target.value;
              setConnectionAccessEdits((previous) => ({
                ...previous,
                connectionId: selected,
                databaseName: '',
              }));
            }}
          >
            {connectionSelectOptions}
          </Select>
        </HorizontalFormItem>
        {databaseOnly && (
          <HorizontalFormItem label="Database">
            <Select
              aria-label="Database"
              value={databaseName}
              disabled={!databases.length}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                setConnectionAccessValue('databaseName', event.target.value)
              }
            >
              <option value="">
                {connectionId && !databaseResponse
                  ? 'Loading…'
                  : 'Select a database'}
              </option>
              {databases.map((database) => (
                <option key={database}>{database}</option>
              ))}
            </Select>
            {databaseResponse?.error && (
              <p role="alert">{databaseResponse.error}</p>
            )}
            {databaseResponse?.data && !databases.length && (
              <p>No eligible databases.</p>
            )}
          </HorizontalFormItem>
        )}
        {groupOnly ? (
          <HorizontalFormItem label="User group">
            <Select
              aria-label="User group"
              name="groupName"
              value={groupName}
              error={!groupName}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                setConnectionAccessValue('groupName', event.target.value)
              }
            >
              <option value="" />
              {groups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </Select>
          </HorizontalFormItem>
        ) : (
          <HorizontalFormItem label="User">
            <Select
              name="userId"
              value={userId}
              error={!userId}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                setConnectionAccessValue('userId', event.target.value)
              }
            >
              {userSelectOptions}
            </Select>
          </HorizontalFormItem>
        )}
        {databaseOnly ? (
          <HorizontalFormItem label="Database permissions">
            <div
              role="group"
              aria-label="Database permissions"
              style={{ display: 'grid', gap: 8 }}
            >
              {Object.entries(permissionLabels).map(([permission, label]) => (
                <label key={permission}>
                  <input
                    type="checkbox"
                    checked={databasePermissions.includes(permission)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setConnectionAccessEdits((previous) => {
                        const selected = previous.databasePermissions ?? [];
                        return {
                          ...previous,
                          databasePermissions: checked
                            ? [...selected, permission]
                            : selected.filter((value) => value !== permission),
                        };
                      });
                    }}
                  />{' '}
                  {label}
                </label>
              ))}
              {databasePermissions.includes('ddladmin') && (
                <p>
                  DDL Admin can alter or drop objects. Grant it only to trusted
                  groups.
                </p>
              )}
            </div>
          </HorizontalFormItem>
        ) : (
          <HorizontalFormItem label="Duration in seconds (optional)">
            <Input
              name="duration"
              value={duration}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setConnectionAccessValue('duration', e.target.value)
              }
            />
          </HorizontalFormItem>
        )}
        <br />
        <div
          style={{
            borderTop: '1px solid #e8e8e8',
            paddingTop: '22px',
            textAlign: 'right',
          }}
        >
          <Button
            htmlType="submit"
            style={{ width: 120 }}
            variant="primary"
            disabled={
              creating ||
              !connectionId ||
              !(groupOnly ? groupName : userId) ||
              (databaseOnly &&
                (!databases.includes(databaseName) ||
                  !databasePermissions.length))
            }
          >
            {creating ? 'Creating...' : 'Create'}
          </Button>{' '}
        </div>
      </form>
    </div>
  );
}

export default ConnectionAccessForm;
