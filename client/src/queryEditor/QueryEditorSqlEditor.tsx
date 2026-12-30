import React, { useCallback } from 'react';
import SqlEditor from '../common/SqlEditor';
import {
  handleQuerySelectionChange,
  setQueryText,
} from '../stores/editor-actions';
import { useEditorStore, useSessionQueryText } from '../stores/editor-store';

function QueryEditorSqlEditor({ sessionId }: { sessionId: string }) {
  const onChange = useCallback(
    (value: string) => setQueryText(value, sessionId),
    [sessionId]
  );
  const onSelectionChange = useCallback(
    (value: string) => handleQuerySelectionChange(value, sessionId),
    [sessionId]
  );
  const value = useSessionQueryText();
  const applying = useEditorStore((state) => {
    const session = state.getSession(sessionId);
    return Boolean(session?.procedureEdit && session.isRunning);
  });

  return (
    <div style={{ height: '100%', width: '100%' }}>
      <SqlEditor
        value={value || ''}
        onChange={onChange}
        onSelectionChange={onSelectionChange}
        readOnly={applying}
      />
    </div>
  );
}

export default QueryEditorSqlEditor;
