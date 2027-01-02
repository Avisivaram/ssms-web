import ConnectedIcon from 'mdi-react/ServerNetworkIcon';
import DisconnectedIcon from 'mdi-react/ServerNetworkOffIcon';
import React, { useState } from 'react';
import IconButton from '../common/IconButton';
import message from '../common/message';
import {
  connectConnectionClient,
  disconnectConnectionClient,
} from '../stores/editor-actions';
import {
  useEditorStore,
  useSessionConnectionClient,
  useSessionConnectionId,
  useSessionIsRunning,
} from '../stores/editor-store';
import { api } from '../utilities/api';

function ToolbarConnectionClientButton() {
  const [fetching, setFetching] = useState(false);
  const connectionClient = useSessionConnectionClient();
  const selectedConnectionId = useSessionConnectionId();
  const isRunning = useSessionIsRunning();
  const isSwitchingDatabase = useEditorStore(
    (state) => state.getFocusedSession().isSwitchingDatabase
  );

  let { data: connectionsData } = api.useConnections(true);
  const connections = connectionsData || [];

  async function handleClick() {
    setFetching(true);
    if (connectionClient) {
      await disconnectConnectionClient();
    } else if ((await connectConnectionClient()) === false) {
      message.error('Could not open the database session.');
    }
    setFetching(false);
  }

  // If no connections or one isn't selected don't render anything
  if (!connections || connections.length === 0 || !selectedConnectionId) {
    return null;
  }

  const connection = connections.find(
    (connection) => connection.id === selectedConnectionId
  );

  const supportedAndEnabled =
    connection &&
    connection.supportsConnectionClient &&
    connection.multiStatementTransactionEnabled;

  if (!supportedAndEnabled) {
    return null;
  }

  return (
    <IconButton
      onClick={handleClick}
      disabled={fetching || isRunning || isSwitchingDatabase}
      tooltip={
        connectionClient
          ? 'Disconnect database session (clears temporary tables)'
          : 'Connect database session'
      }
      aria-label={
        connectionClient
          ? 'Disconnect database session'
          : 'Connect database session'
      }
    >
      {connectionClient ? <ConnectedIcon /> : <DisconnectedIcon />}
    </IconButton>
  );
}

export default ToolbarConnectionClientButton;
