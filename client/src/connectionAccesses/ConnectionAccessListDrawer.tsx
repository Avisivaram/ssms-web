import React from 'react';
import Drawer from '../common/Drawer';
import ConnectionAccessList from './ConnectionAccessList';
import useAppContext from '../utilities/use-app-context';

function ConnectionAccessListDrawer({ visible, onClose }: any) {
  const { config } = useAppContext();
  return (
    <Drawer
      title={
        config?.sqlServerDatabaseAccess
          ? 'Database Access'
          : 'Connection Accesses'
      }
      visible={visible}
      width={600}
      onClose={onClose}
      placement="left"
    >
      <ConnectionAccessList />
    </Drawer>
  );
}

export default ConnectionAccessListDrawer;
