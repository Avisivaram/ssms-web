import DatabaseOutlineIcon from 'mdi-react/DatabaseOutlineIcon';
import React from 'react';
import { APP_NAME } from '../app-name';
import styles from './Logo.module.css';

function Logo() {
  return (
    <div className={styles.logo}>
      <span className={styles.mark} aria-hidden="true">
        <DatabaseOutlineIcon size={23} />
      </span>
      {APP_NAME}
    </div>
  );
}

export default Logo;
