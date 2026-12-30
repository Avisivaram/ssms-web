import React from 'react';

export default function Sidebar({ children }: React.HTMLProps<HTMLDivElement>) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        padding: '8px',
        background: 'var(--surface-muted)',
        overflowY: 'auto',
        overflowX: 'hidden',
      }}
    >
      {children}
    </div>
  );
}
