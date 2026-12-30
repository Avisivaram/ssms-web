import React from 'react';
import Button from '../common/Button';
import Modal from '../common/Modal';
import { closeQueryTab } from '../stores/editor-actions';
import { useEditorStore } from '../stores/editor-store';

export interface Props {
  visible: boolean;
  queryId: string;
}

function NotFoundModal({ visible, queryId }: Props) {
  const sessionId = useEditorStore((state) => state.focusedSessionId);
  const close = () => closeQueryTab(sessionId);
  return (
    <Modal
      title="Query not found"
      width={'400px'}
      visible={visible}
      onClose={close}
    >
      <p>
        Query ID <code>{queryId}</code> not found. It may have been deleted or
        you may not have access.
      </p>
      <Button
        style={{ width: '100%', justifyContent: 'center' }}
        variant="primary"
        onClick={close}
      >
        Close query tab
      </Button>
    </Modal>
  );
}

export default React.memo(NotFoundModal);
