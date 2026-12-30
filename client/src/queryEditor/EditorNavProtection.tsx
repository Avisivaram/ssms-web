import React, { useEffect } from 'react';
import { Prompt } from 'react-router-dom';
import { useEditorStore, useMouseOverResultPane } from '../stores/editor-store';

// Guard against accidental navigation away from query results
//
// At this time the only scenario protected against is when the user is scrolling back over query results
// Scrolling too far can trigger the back navigation, which is often undesired
// To protect against this, we track when the mouse is over query results.
// If nav occurs we assume its probably from side scroll
function EditorNavProtection() {
  const mouseOverResultPane = useMouseOverResultPane();
  const hasUnsavedQueries = useEditorStore((state) =>
    Object.values(state.editorSessions).some(
      (session) => session.unsavedChanges
    )
  );

  useEffect(() => {
    if (!hasUnsavedQueries) {
      return;
    }
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnsavedQueries]);

  return (
    <Prompt
      when={mouseOverResultPane}
      message={(_, action) =>
        action !== 'POP' || 'Are you sure you want to leave?'
      }
    />
  );
}

export default EditorNavProtection;
