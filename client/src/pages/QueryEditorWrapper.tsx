import React, { useEffect } from 'react';
import QueryEditor from '../queryEditor/QueryEditor';
import { initEditor } from '../stores/editor-actions';
import { useEditorStore } from '../stores/editor-store';
import { api } from '../utilities/api';
import useAppContext from '../utilities/use-app-context';

const QueryEditorWrapper = () => {
  const { config, currentUser } = useAppContext();
  const userId = currentUser?.id;
  const initialized = useEditorStore(
    (state) => state.initialized && state.workspaceOwnerId === userId
  );

  let { data: connections } = api.useConnections(true);

  useEffect(() => {
    if (config && userId && !initialized) {
      initEditor(config, userId);
    }
  }, [config, userId, initialized]);

  useEffect(() => {
    if (!initialized || !connections) return;
    const groupDefaultConnectionId = connections.find(
      (connection) => connection.isGroupDefault
    )?.id;
    // Use updated defaults for future tabs without changing an open editor.
    useEditorStore.setState({ groupDefaultConnectionId });
  }, [connections, initialized]);

  if (!initialized) {
    return null;
  }

  return <QueryEditor />;
};

export default QueryEditorWrapper;
