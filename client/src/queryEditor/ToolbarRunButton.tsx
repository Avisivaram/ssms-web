import { MenuItem } from '@reach/menu-button';
import React, { useState } from 'react';
import Button from '../common/Button';
import CsvDownloadDialog from '../common/CsvDownloadDialog';
import {
  applyProcedureChanges,
  runEditorQuery,
} from '../stores/editor-actions';
import {
  useEditorStore,
  useSessionIsRunning,
  useSessionUnsavedChanges,
} from '../stores/editor-store';
import useAppContext from '../utilities/use-app-context';

function ToolbarRunButton() {
  const isRunning = useSessionIsRunning();
  const isSwitchingDatabase = useEditorStore(
    (state) => state.getFocusedSession().isSwitchingDatabase
  );
  const unsavedChanges = useSessionUnsavedChanges();
  const { config } = useAppContext();
  const connectionId = useEditorStore(
    (state) => state.getFocusedSession().connectionId
  );
  const sessionId = useEditorStore((state) => state.focusedSessionId);
  const [download, setDownload] = useState<{
    rows: '1000' | 'all';
    sessionId: string;
  }>();
  const procedureEdit = useEditorStore(
    (state) => state.getFocusedSession().procedureEdit
  );
  const hasSql = useEditorStore((state) =>
    Boolean(state.getFocusedSession().queryText.trim())
  );
  const hasSelection = useEditorStore((state) =>
    Boolean(state.getFocusedSession().selectedText)
  );
  const hasSelectedSql = useEditorStore((state) =>
    Boolean(state.getFocusedSession().selectedText.trim())
  );

  if (procedureEdit) {
    return (
      <Button
        variant="primary"
        onClick={() => applyProcedureChanges()}
        disabled={
          isRunning || !procedureEdit.revision || !unsavedChanges || !hasSql
        }
        title="Apply the full stored procedure definition"
      >
        {isRunning ? 'Applying…' : 'Apply changes'}
      </Button>
    );
  }

  return (
    <>
      <Button
        variant="primary"
        onClick={() => runEditorQuery()}
        disabled={isRunning || isSwitchingDatabase || !connectionId || !hasSql}
        menuLabel="Run options"
        title={
          hasSelection ? 'Run only the highlighted SQL' : 'Run the full query'
        }
        menuItems={[
          <MenuItem key="run" onSelect={() => runEditorQuery('full')}>
            Run
          </MenuItem>,
          <MenuItem
            key="selection"
            disabled={!hasSelectedSql}
            onSelect={() => runEditorQuery('selection')}
          >
            Run selection
          </MenuItem>,
          <MenuItem
            key="1000"
            disabled={!config?.allowCsvDownload}
            onSelect={() => setDownload({ rows: '1000', sessionId })}
          >
            Run and download 1000
          </MenuItem>,
          <MenuItem
            key="all"
            disabled={!config?.allowCsvDownload}
            onSelect={() => setDownload({ rows: 'all', sessionId })}
          >
            Run and download all as CSV
          </MenuItem>,
          <MenuItem
            key="excel"
            disabled={!config?.allowCsvDownload}
            onSelect={() =>
              runEditorQuery('full', { rows: 'excel' }, sessionId)
            }
          >
            Run and download Excel
          </MenuItem>,
        ]}
      >
        {hasSelection ? 'Run selection' : 'Run'}
      </Button>
      {download?.sessionId === sessionId && (
        <CsvDownloadDialog
          run
          onClose={() => setDownload(undefined)}
          onConfirm={(options) => {
            setDownload(undefined);
            void runEditorQuery(
              'full',
              { rows: download.rows, options },
              download.sessionId
            );
          }}
        />
      )}
    </>
  );
}

export default React.memo(ToolbarRunButton);
