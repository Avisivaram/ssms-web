import React from 'react';
import Button from '../common/Button';
import { cancelQuery } from '../stores/editor-actions';
import { useEditorStore } from '../stores/editor-store';

function ToolbarCancelButton() {
  const showCancel = useEditorStore((state) => {
    const { isRunning, canCancelQuery } = state.getFocusedSession();
    return isRunning && canCancelQuery;
  });
  const isCancelling = useEditorStore(
    (state) => state.getFocusedSession().isCancelling
  );
  if (!showCancel) {
    return null;
  }

  return (
    <Button onClick={cancelQuery} disabled={isCancelling}>
      {isCancelling ? 'Cancelling…' : 'Cancel'}
    </Button>
  );
}

export default React.memo(ToolbarCancelButton);
