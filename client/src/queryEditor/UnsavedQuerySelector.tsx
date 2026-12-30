import React from 'react';
import Button from '../common/Button';
import Modal from '../common/Modal';
import SqlDiff from '../common/SqlDiff';
import { resolveRecoveredQuery } from '../stores/editor-actions';
import { useEditorStore, useSessionQueryText } from '../stores/editor-store';

function UnsavedQuerySelector() {
  const queryText = useSessionQueryText();
  const recoveredQueryText = useEditorStore(
    (state) => state.getFocusedSession().recoveredQueryText
  );
  if (recoveredQueryText === undefined) {
    return null;
  }

  const value = [queryText, recoveredQueryText];
  return (
    <Modal title="Found unsaved query" visible width="90vw">
      <div
        style={{ display: 'flex', margin: 8, justifyContent: 'space-around' }}
      >
        <Button onClick={() => resolveRecoveredQuery(false)}>Use saved</Button>
        <Button onClick={() => resolveRecoveredQuery(true)}>Use unsaved</Button>
      </div>
      <div style={{ width: '100%', height: '60vh' }}>
        <SqlDiff key={JSON.stringify(value)} value={value} />
      </div>
    </Modal>
  );
}

export default UnsavedQuerySelector;
