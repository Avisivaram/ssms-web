import React from 'react';
import { Link } from 'react-router-dom';
import { APP_NAME } from '../app-name';
import AuthLayout from './AuthLayout';
import styles from './AuthLayout.module.css';

const PasswordResetRequested = () => {
  document.title = `${APP_NAME} - Password Reset`;
  return (
    <AuthLayout title="Password reset requested">
      <p>Check your email for reset instructions.</p>
      <Link className={styles.signup} to="/signin">
        Back to sign in
      </Link>
    </AuthLayout>
  );
};

export default PasswordResetRequested;
