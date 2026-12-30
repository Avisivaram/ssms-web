import React, { useState } from 'react';
import AppHeader from '../app-header/AppHeader';
import Button from '../common/Button';
import DeleteConfirmButton from '../common/DeleteConfirmButton';
import ErrorBlock from '../common/ErrorBlock';
import ListItem from '../common/ListItem';
import message from '../common/message';
import Modal from '../common/Modal';
import Text from '../common/Text';
import { permissionLabels } from '../connectionAccesses/databasePermissions';
import { User, UserGroup } from '../types';
import { api } from '../utilities/api';
import useAppContext from '../utilities/use-app-context';
import EditUserGroupForm from './EditUserGroupForm';
import AddUserGroupForm from './AddUserGroupForm';
import GroupDatabaseAccess from './GroupDatabaseAccess';
import GroupDefaultDatabase from './GroupDefaultDatabase';
import styles from './UserGroupsPage.module.css';

export default function UserGroupsPage() {
  const { data: users, error, mutate } = api.useUsers();
  const {
    data: groups,
    error: groupsError,
    mutate: refreshGroups,
  } = api.useUserGroups();
  const { config } = useAppContext();
  const showAccess = Boolean(config?.sqlServerDatabaseAccess);
  const [addingGroup, setAddingGroup] = useState(false);
  const [removingGroup, setRemovingGroup] = useState<string | null>(null);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [savingAccess, setSavingAccess] = useState(false);
  const {
    data: grants,
    error: grantError,
    mutate: refreshGrants,
  } = api.useConnectionAccesses(false, showAccess);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const memberships = new Map<string, User[]>();
  for (const user of users ?? []) {
    const group = user.groupName || '';
    const members = memberships.get(group);
    if (members) {
      members.push(user);
    } else {
      memberships.set(group, [user]);
    }
  }
  const groupNames = (groups ?? []).map(({ name }) => name);

  async function removeGroup(group: UserGroup) {
    setRemovingGroup(group.id);
    try {
      const response = await api.delete(`/api/user-groups/${group.id}`);
      if (response.error) {
        message.error(response.error);
      } else {
        await refreshGroups();
      }
    } finally {
      setRemovingGroup(null);
    }
  }

  return (
    <div className={styles.page}>
      <AppHeader />
      <main className={styles.content}>
        <div className={styles.pageHeading}>
          <h1>{showAccess ? 'User Groups & Access' : 'User Groups'}</h1>
          <Button variant="primary" onClick={() => setAddingGroup(true)}>
            Add group
          </Button>
        </div>
        {(error || groupsError) && (
          <ErrorBlock>Could not load user groups.</ErrorBlock>
        )}
        {(!users || !groups) && !error && !groupsError && (
          <p role="status">Loading user groups…</p>
        )}
        {grantError && <ErrorBlock>Could not load database access.</ErrorBlock>}
        {groups?.map((entry) => {
          const group = entry.name;
          const canManageDatabaseAccess =
            showAccess &&
            group &&
            group !== 'Administrators' &&
            group !== 'Unassigned';
          const members = memberships.get(group) ?? [];
          const groupGrants = (grants ?? []).filter(
            (grant) => grant.groupName === group
          );
          const removalSteps = [
            members.length ? 'move all members to another group' : '',
            groupGrants.length
              ? 'clear active grants in Manage database access and save'
              : '',
          ].filter(Boolean);
          const removalNoteId = `group-removal-${entry.id}`;
          return (
            <section key={entry.id} className={styles.group}>
              <div className={styles.groupHeading}>
                <h2>{group}</h2>
                <Text type="secondary">
                  {members.length} {members.length === 1 ? 'member' : 'members'}
                </Text>
                {entry.builtIn ? (
                  <Text type="secondary">
                    Default group · cannot be removed
                  </Text>
                ) : (
                  <DeleteConfirmButton
                    aria-label={`Remove group ${group}`}
                    aria-describedby={
                      removalSteps.length ? removalNoteId : undefined
                    }
                    confirmMessage={`Remove the ${group} group?`}
                    disabled={Boolean(
                      removalSteps.length ||
                        removingGroup ||
                        !users ||
                        (showAccess && !grants)
                    )}
                    onConfirm={() => removeGroup(entry)}
                  >
                    Remove group
                  </DeleteConfirmButton>
                )}
              </div>
              {!entry.builtIn && removalSteps.length > 0 && (
                <p className={styles.removalNote} id={removalNoteId}>
                  To remove this group, {removalSteps.join(' and ')}.
                </p>
              )}
              {members.map((user) => (
                <ListItem key={user.id} className={styles.member}>
                  <div className={styles.identity}>
                    <div>{user.email}</div>
                    <Text type="secondary">
                      {user.role}
                      {user.disabled ? ' · disabled' : ''}
                    </Text>
                  </div>
                  <Button
                    aria-label={`Change group for ${user.email}`}
                    onClick={() => setEditingUser(user)}
                  >
                    Change group
                  </Button>
                </ListItem>
              ))}
              {showAccess && group === 'Administrators' && (
                <div className={styles.accessSection}>
                  <div className={styles.accessHeading}>
                    <h3>Database access</h3>
                  </div>
                  <p>Full access to all databases. No grants required.</p>
                </div>
              )}
              {canManageDatabaseAccess && (
                <div className={styles.accessSection}>
                  <div className={styles.accessHeading}>
                    <h3>Database access</h3>
                    <Button
                      aria-label={`Manage database access for ${group}`}
                      disabled={!grants}
                      onClick={() => setEditingGroup(group)}
                    >
                      Manage database access
                    </Button>
                  </div>
                  {!grants && !grantError && (
                    <p role="status">Loading database access…</p>
                  )}
                  {grants && !groupGrants.length && <p>No database grants.</p>}
                  {grants && groupGrants.length > 0 && (
                    <GroupDefaultDatabase
                      group={group}
                      grants={groupGrants}
                      onSaved={() => refreshGrants()}
                    />
                  )}
                  {groupGrants.length > 0 && (
                    <ul className={styles.grantList}>
                      {groupGrants.map((grant) => (
                        <li key={grant.id}>
                          <span>{grant.databaseName}</span>
                          <Text type="secondary">
                            {grant.databasePermissions
                              ?.map(
                                (permission) => permissionLabels[permission]
                              )
                              .join(', ')}
                          </Text>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </main>
      <Modal
        title="Add user group"
        visible={addingGroup}
        width="460px"
        onClose={() => setAddingGroup(false)}
      >
        <AddUserGroupForm
          onSaved={() => {
            refreshGroups();
            setAddingGroup(false);
          }}
        />
      </Modal>
      <Modal
        title={`Change group for ${editingUser?.email ?? ''}`}
        visible={Boolean(editingUser)}
        width="500px"
        onClose={() => setEditingUser(null)}
      >
        {editingUser && (
          <EditUserGroupForm
            key={editingUser.id}
            user={editingUser}
            groups={groupNames}
            onSaved={() => {
              mutate();
              refreshGroups();
              setEditingUser(null);
            }}
          />
        )}
      </Modal>
      <Modal
        title={`Database access for ${editingGroup ?? ''}`}
        visible={editingGroup !== null}
        width="760px"
        onClose={savingAccess ? undefined : () => setEditingGroup(null)}
      >
        {editingGroup && (
          <GroupDatabaseAccess
            key={editingGroup}
            group={editingGroup}
            grants={(grants ?? []).filter(
              (grant) => grant.groupName === editingGroup
            )}
            onBusy={setSavingAccess}
            onSaved={() => refreshGrants()}
            onClose={() => setEditingGroup(null)}
          />
        )}
      </Modal>
    </div>
  );
}
