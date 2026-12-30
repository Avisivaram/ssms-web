import React from 'react';
import ButtonLink from '../common/ButtonLink';
import { openNewQueryTab } from '../stores/editor-actions';
import {
  QUERY_TAB_LIMIT_MESSAGE,
  useQueryTabLimitReached,
} from '../stores/editor-store';

function ToolbarNewQueryButton() {
  const atLimit = useQueryTabLimitReached();
  return (
    <ButtonLink
      variant="ghost"
      to="/queries/new"
      title={atLimit ? QUERY_TAB_LIMIT_MESSAGE : undefined}
      onClick={(e) => {
        // If user is trying to open another tab, let the browser do that
        if (
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.shiftKey ||
          e.button ||
          e.defaultPrevented
        ) {
          return;
        }

        e.preventDefault();
        openNewQueryTab();
      }}
    >
      New
    </ButtonLink>
  );
}

export default React.memo(ToolbarNewQueryButton);
