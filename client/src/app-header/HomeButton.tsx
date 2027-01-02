import React from 'react';
import { useHistory } from 'react-router-dom';
import ButtonLink from '../common/ButtonLink';
import { useEditorStore } from '../stores/editor-store';

export default function HomeButton() {
  const history = useHistory();

  return (
    <ButtonLink
      variant="ghost"
      to="/queries/new"
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        ) {
          return;
        }
        event.preventDefault();
        const { focusedSessionId } = useEditorStore.getState();
        history.push('/queries/new', { queryTabId: focusedSessionId });
      }}
    >
      Home
    </ButtonLink>
  );
}
