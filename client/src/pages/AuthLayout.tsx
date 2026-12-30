import DatabaseOutlineIcon from 'mdi-react/DatabaseOutlineIcon';
import React, { ReactNode } from 'react';
import Logo from '../app-header/Logo';
import styles from './AuthLayout.module.css';

export default function AuthLayout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.brandPane}>
        <Logo />
        <div className={styles.illustration} aria-hidden="true">
          <div className={styles.backTable} />
          <div className={styles.frontTable}>
            <div className={styles.tableTitle} />
            <div className={styles.tableCells} />
          </div>
          <div className={styles.databaseBadge}>
            <DatabaseOutlineIcon size={44} />
          </div>
        </div>
        <div className={styles.workspace}>SQL Server workspace</div>
      </div>
      <div className={styles.formPane}>
        <section className={styles.card} aria-labelledby="auth-title">
          <h1 id="auth-title">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  );
}
