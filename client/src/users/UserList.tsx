import React, { useEffect, useState } from 'react';
import Button from '../common/Button';
import DeleteConfirmButton from '../common/DeleteConfirmButton';
import ListItem from '../common/ListItem';
import message from '../common/message';
import Modal from '../common/Modal';
import Select from '../common/Select';
import Text from '../common/Text';
import { User } from '../types';
import { api } from '../utilities/api';
import useAppContext from '../utilities/use-app-context';
import EditUserForm from './EditUserForm';
import InviteUserForm from './InviteUserForm';

function UserList() {
  const { currentUser } = useAppContext();
  const [showAddUser, setShowAddUser] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [toggling, setToggling] = useState(false);
  const [groupFilter, setGroupFilter] = useState('');

  const { data: usersData, error, mutate } = api.useUsers();
  const { data: userGroups, mutate: refreshGroups } = api.useUserGroups();
  const users = usersData || [];
  const groups = (userGroups ?? []).map(({ name }) => name);
  const activeGroup = groups.includes(groupFilter) ? groupFilter : '';
  const visibleUsers = activeGroup
    ? users.filter((user) => user.groupName === activeGroup)
    : users;

  useEffect(() => {
    if (error) {
      message.error(error);
    }
  }, [error]);

  const handleDisableToggle = async (user: any) => {
    setToggling(true);
    const json = await api.put(`/api/users/${user.id}`, {
      disabled: !user.disabled,
    });
    setToggling(false);
    if (json.error) {
      return message.error('Disable toggle failed: ' + json.error);
    }
    const mutatedUsers = users.map((u: any) => {
      if (u.id === user.id) {
        return json.data;
      }
      return u;
    });
    mutate(mutatedUsers);
  };

  const handleDelete = async (user: User) => {
    const json = await api.deleteUser(user.id);
    if (json.error) {
      return message.error('Delete Failed: ' + json.error);
    }
    mutate(users.filter((u) => u.id !== user.id));
  };

  const handleOnInvited = () => {
    mutate();
    refreshGroups();
    setShowAddUser(false);
  };

  return (
    <>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <Select
          aria-label="Filter users by group"
          value={activeGroup}
          onChange={(event) => setGroupFilter(event.currentTarget.value)}
          style={{ width: 'auto' }}
        >
          <option value="">All groups</option>
          {groups.map((group) => (
            <option key={group} value={group}>
              {group}
            </option>
          ))}
        </Select>
        <Button
          style={{ width: 135 }}
          variant="primary"
          onClick={() => setShowAddUser(true)}
        >
          Add user
        </Button>
      </div>

      {visibleUsers.map((user) => {
        const actions = [
          <Button
            key="edit"
            style={{ marginLeft: 8 }}
            onClick={() => setEditUser(user)}
          >
            {currentUser?.id === user.id ? 'Edit group' : 'Edit'}
          </Button>,
        ];

        if (currentUser && currentUser.id !== user.id) {
          actions.push(
            <Button
              key="toggle-disable"
              style={{ marginLeft: 8 }}
              disabled={toggling}
              onClick={() => handleDisableToggle(user)}
            >
              {user.disabled ? 'Enable' : 'Disable'}
            </Button>
          );
          actions.push(
            <DeleteConfirmButton
              key="delete"
              confirmMessage={`Delete ${user.email}?`}
              onConfirm={() => handleDelete(user)}
              style={{ marginLeft: 8 }}
            >
              Delete
            </DeleteConfirmButton>
          );
        }

        return (
          <ListItem key={user.id}>
            <div style={{ flexGrow: 1, padding: 8 }}>
              {user.email}
              <br />
              <Text type="secondary">
                {user.role}
                {user.disabled && <em> · disabled</em>}
              </Text>
              <br />
              <Text type="secondary">Group: {user.groupName}</Text>
            </div>
            {actions}
          </ListItem>
        );
      })}

      <Modal
        title="Add user"
        visible={showAddUser}
        width={'500px'}
        onClose={() => setShowAddUser(false)}
      >
        <InviteUserForm groups={groups} onInvited={handleOnInvited} />
      </Modal>

      <Modal
        title={editUser?.email || ''}
        visible={Boolean(editUser)}
        width={'500px'}
        onClose={() => {
          mutate();
          setEditUser(null);
        }}
      >
        {editUser && (
          <EditUserForm
            key={editUser.id}
            userId={editUser.id}
            groups={groups}
            onGroupSaved={() => {
              mutate();
              refreshGroups();
              setEditUser(null);
            }}
          />
        )}
      </Modal>
    </>
  );
}

export default React.memo(UserList);
