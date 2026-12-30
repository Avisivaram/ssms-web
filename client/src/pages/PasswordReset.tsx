import React, { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import { Link, useHistory, useParams } from 'react-router-dom';
import Button from '../common/Button';
import Input from '../common/Input';
import message from '../common/message';
import { api } from '../utilities/api';
import { APP_NAME } from '../app-name';
import AuthLayout from './AuthLayout';
import styles from './AuthLayout.module.css';

interface Params {
  passwordResetId: string;
}

function PasswordReset() {
  const { passwordResetId } = useParams<Params>();
  const history = useHistory();
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');

  const resetPassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = { userId, password, passwordConfirmation };
    const json = await api.post(`/api/password-reset/${passwordResetId}`, body);

    if (json.error) {
      return message.error(json.error);
    }
    history.push('/');
  };

  useEffect(() => {
    document.title = `${APP_NAME} - Password Reset`;
  }, []);

  return (
    <AuthLayout title="Reset password">
      <form className={styles.form} onSubmit={resetPassword}>
        <label className={styles.field}>
          User ID
          <Input
            className={styles.input}
            name="userId"
            type="text"
            autoComplete="username"
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setUserId(e.target.value)
            }
            required
          />
        </label>
        <label className={styles.field}>
          Password
          <Input
            className={styles.input}
            name="password"
            type="password"
            autoComplete="new-password"
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setPassword(e.target.value)
            }
            required
          />
        </label>
        <label className={styles.field}>
          Confirm password
          <Input
            className={styles.input}
            name="passwordConfirmation"
            type="password"
            autoComplete="new-password"
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setPasswordConfirmation(e.target.value)
            }
            required
          />
        </label>
        <Button className={styles.submit} htmlType="submit" variant="primary">
          Reset password
        </Button>
      </form>
      <Link className={styles.signup} to="/signin">
        Back to sign in
      </Link>
    </AuthLayout>
  );
}

export default PasswordReset;
