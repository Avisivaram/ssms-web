import React, { FunctionComponent, ReactElement } from 'react';
import SplitPane from 'react-split-pane';
import { debouncedResizeChart } from '../common/tauChartRef';
import SchemaSidebar from '../schema/SchemaSidebar';
import {
  useSessionConnectionId,
  useSessionShowSchema,
} from '../stores/editor-store';

interface EditorPaneSchemaSidebarProps {
  queryId: string;
  children: ReactElement;
}

const EditorPaneSchemaSidebar = ({
  children,
  queryId,
}: EditorPaneSchemaSidebarProps) => {
  const showSchema = useSessionShowSchema();
  const connectionId = useSessionConnectionId();

  if (!showSchema) {
    return children;
  }

  return (
    // @ts-expect-error SplitPane types are off
    <SplitPane
      split="vertical"
      minSize={150}
      defaultSize={260}
      maxSize={-100}
      onChange={() => debouncedResizeChart(queryId)}
    >
      <SchemaSidebar key={connectionId} />
      {children}
    </SplitPane>
  );
};

export default EditorPaneSchemaSidebar;
