import React from 'react';
import { useEditorStore } from '../stores/editor-store';
import ConnectionDropDown from './ConnectionDropdown';
import ToolbarConnectionClientButton from './ToolbarConnectionClientButton';
import ToolbarHistoryButton from './ToolbarHistoryButton';
import ToolbarQueryName from './ToolbarQueryName';
import ToolbarRunButton from './ToolbarRunButton';
import ToolbarCancelButton from './ToolbarCancelButton';
import ToolbarToggleSchemaButton from './ToolbarToggleSchemaButton';
import styles from './Toolbar.module.css';

function Toolbar() {
  const procedureDatabase = useEditorStore(
    (state) => state.getFocusedSession().procedureEdit?.database
  );
  return (
    <div className={styles.toolbar}>
      <div className={styles.controls}>
        <ToolbarToggleSchemaButton />
        {procedureDatabase ? (
          <span title="Target database">{procedureDatabase}</span>
        ) : (
          <>
            <ConnectionDropDown />
            <ToolbarConnectionClientButton />
          </>
        )}
      </div>
      <div className={styles.title}>
        <ToolbarQueryName />
      </div>
      <div className={styles.controls}>
        <div className={styles.run}>
          <ToolbarRunButton />
        </div>
        <ToolbarCancelButton />
        {!procedureDatabase && <ToolbarHistoryButton />}
      </div>
    </div>
  );
}

export default React.memo(Toolbar);
