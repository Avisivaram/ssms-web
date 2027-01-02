import React from 'react';
import ThemeToggle from '../common/ThemeToggle';
import AppHeaderAdminSection from './AppHeaderAdminSection';
import AppMenu from './AppMenu';
import HistoryButton from './HistoryButton';
import Logo from './Logo';
import QueryListButton from './QueryListButton';
import HomeButton from './HomeButton';
import AppHeaderSpacer from './AppHeaderSpacer';
import AppHeaderUser from './AppHeaderUser';
import styles from './AppHeader.module.css';

function Appheader() {
  return (
    <header className={styles.header}>
      <Logo />
      <nav className={styles.navigation} aria-label="Workspace">
        <HomeButton />
        <QueryListButton />
        <HistoryButton />
        <AppHeaderAdminSection />
      </nav>
      <AppHeaderSpacer grow />
      <AppHeaderUser />
      <ThemeToggle onBrand />
      <AppMenu />
    </header>
  );
}

export default React.memo(Appheader);
