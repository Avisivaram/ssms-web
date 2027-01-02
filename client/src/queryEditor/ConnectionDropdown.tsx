import React, { useState, ChangeEvent } from 'react';
import Select from '../common/Select';
import ConnectionEditDrawer from '../connections/ConnectionEditDrawer';
import ConnectionListDrawer from '../connections/ConnectionListDrawer';
import {
  changeEditorDatabase,
  connectConnectionClient,
  selectConnectionId,
} from '../stores/editor-actions';
import { useEditorStore, useSessionConnectionId } from '../stores/editor-store';
import { Connection } from '../types';
import { api } from '../utilities/api';
import useAppContext from '../utilities/use-app-context';
import styles from './ConnectionDropdown.module.css';

function ConnectionDropdown() {
  const { config, currentUser } = useAppContext();
  const canManageConnections =
    currentUser?.role === 'admin' && !config?.sqlServerOnly;
  const databasePicker = config?.sqlServerOnly;
  const selectedConnectionId = useSessionConnectionId();
  const databasePickerBusy = useEditorStore((state) => {
    const session = state.getFocusedSession();
    return session.isRunning || session.isSwitchingDatabase;
  });
  const [showEdit, setShowEdit] = useState(false);
  const [showConnections, setShowConnections] = useState(false);

  let { data: connectionsData, mutate } = api.useConnections(true);
  const connections = connectionsData || [];

  const handleChange = (event: ChangeEvent<HTMLSelectElement>) => {
    if (event.target.value === 'new') {
      return setShowEdit(true);
    }
    if (event.target.value === 'manage') {
      return setShowConnections(true);
    }
    if (databasePicker) {
      void changeEditorDatabase(event.target.value);
      return;
    }
    selectConnectionId(event.target.value);
    connectConnectionClient();
  };

  const handleConnectionSaved = (connection: Connection) => {
    mutate();
    selectConnectionId(connection.id);
    setShowEdit(false);
    connectConnectionClient();
  };

  // Only show the connection menu if there's more than one option to select.
  if (
    !databasePicker &&
    currentUser?.role === 'editor' &&
    connections.length === 1
  ) {
    const name = connections.find((c) => c.id === selectedConnectionId)?.name;
    return (
      <div style={{ height: 32, lineHeight: '32px', padding: '0 8px' }}>
        {name || ''}
      </div>
    );
  }

  const style = !selectedConnectionId
    ? { color: 'var(--ink-muted)', width: 220 }
    : { width: 220 };

  const className = !selectedConnectionId ? styles.attention : undefined;

  return (
    <>
      <Select
        aria-label={databasePicker ? 'Database' : 'Connection'}
        style={style}
        className={className}
        value={selectedConnectionId || ''}
        onChange={handleChange}
        disabled={databasePicker && databasePickerBusy}
      >
        <option value="" hidden>
          {databasePicker
            ? connectionsData && !connections.length
              ? 'No database access'
              : 'Choose database'
            : '... choose connection'}
        </option>
        {connections.map((conn) => {
          return (
            <option key={conn.id} value={conn.id}>
              {conn.name}
            </option>
          );
        })}

        {canManageConnections && (
          <>
            <option value="new">... New connection</option>
            <option value="manage">... Manage connections</option>
          </>
        )}
      </Select>
      {canManageConnections && (
        <>
          <ConnectionEditDrawer
            visible={showEdit}
            placement="left"
            onClose={() => setShowEdit(false)}
            onConnectionSaved={handleConnectionSaved}
          />
          <ConnectionListDrawer
            visible={showConnections}
            onClose={() => setShowConnections(false)}
          />
        </>
      )}
    </>
  );
}

export default ConnectionDropdown;
