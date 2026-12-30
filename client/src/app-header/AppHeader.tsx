import React from 'react';
import AppHeaderAdminSection from './AppHeaderAdminSection';
import AppMenu from './AppMenu';
import HistoryButton from './HistoryButton';
import Logo from './Logo';
import QueryListButton from './QueryListButton';
import ToolbarNewQueryButton from './ToolbarNewQueryButton';
import AppHeaderSpacer from './AppHeaderSpacer';
import AppHeaderUser from './AppHeaderUser';
import styles from './AppHeader.module.css';

function Appheader() {
  return (
    <header className={styles.header}>
      <Logo />
      <nav className={styles.navigation} aria-label="Workspace">
        <QueryListButton />
        <ToolbarNewQueryButton />
        <HistoryButton />
        <AppHeaderAdminSection />
      </nav>
      <AppHeaderSpacer grow />
      <AppHeaderUser />
      <AppMenu />
    </header>
  );
}

export default React.memo(Appheader);
