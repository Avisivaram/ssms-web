import ArrowRightIcon from 'mdi-react/ArrowRightIcon';
import EyeOffOutlineIcon from 'mdi-react/EyeOffOutlineIcon';
import EyeOutlineIcon from 'mdi-react/EyeOutlineIcon';
import GoogleIcon from 'mdi-react/GoogleIcon';
import React, { useEffect, useState } from 'react';
import Button from '../common/Button';
import ButtonLink from '../common/ButtonLink';
import Input from '../common/Input';
import Select from '../common/Select';
import { api } from '../utilities/api';
import { APP_NAME } from '../app-name';
import useAppContext from '../utilities/use-app-context';
import AuthLayout from './AuthLayout';
import styles from './AuthLayout.module.css';

function SignIn() {
  const [showPassword, setShowPassword] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState('');
  const { config } = useAppContext();

  useEffect(() => {
    document.title = `${APP_NAME} - Sign In`;
  }, []);

  const signIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSigningIn) return;

    const form = new FormData(event.currentTarget);
    setIsSigningIn(true);
    setError('');
    try {
      const response = await api.post('/api/signin', {
        userId: form.get('userId'),
        password: form.get('password'),
        authMethod:
          form.get('authMethod') ?? (config?.ldapConfigured ? 'ldap' : 'local'),
      });
      if (response.error) {
        setError(
          response.error === 'Network error'
            ? 'Could not reach the server. Try again.'
            : 'User ID or password incorrect.'
        );
        return;
      }
      await api.reloadAppInfo();
    } catch {
      setError('Could not sign in. Try again.');
    } finally {
      setIsSigningIn(false);
    }
  };

  if (!config) return null;

  const showCredentials = config.localAuthConfigured || config.ldapConfigured;
  const showProviders =
    config.googleAuthConfigured ||
    config.samlConfigured ||
    config.oidcConfigured;
  const PasswordIcon = showPassword ? EyeOffOutlineIcon : EyeOutlineIcon;

  return (
    <AuthLayout title="Sign in">
      {showCredentials && (
        <form className={styles.form} onSubmit={signIn}>
          {config.ldapConfigured && config.localAuthConfigured && (
            <label className={styles.field} htmlFor="signin-method">
              Sign-in method
              <Select id="signin-method" name="authMethod" defaultValue="ldap">
                <option value="ldap">Directory (LDAP)</option>
                <option value="local">Local account</option>
              </Select>
            </label>
          )}
          <label className={styles.field} htmlFor="signin-username">
            User ID
            <Input
              className={styles.input}
              id="signin-username"
              name="userId"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </label>
          <div className={styles.field}>
            <label htmlFor="signin-password">
              {config.ldapConfigured && !config.localAuthConfigured
                ? 'Directory password'
                : 'Password'}
            </label>
            <div className={styles.passwordField}>
              <Input
                className={styles.input}
                id="signin-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className={styles.passwordToggle}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                <PasswordIcon size={20} aria-hidden="true" />
              </button>
            </div>
          </div>
          {error && (
            <div className={styles.error} role="alert">
              {error}
            </div>
          )}
          <Button
            className={styles.submit}
            htmlType="submit"
            variant="primary"
            disabled={isSigningIn}
          >
            {isSigningIn ? 'Signing in…' : 'Sign in'}
            {!isSigningIn && <ArrowRightIcon size={19} aria-hidden="true" />}
          </Button>
        </form>
      )}

      {showProviders && (
        <div className={styles.providers}>
          {showCredentials && <div className={styles.divider}>or</div>}
          {config.googleAuthConfigured && (
            <ButtonLink
              className={styles.provider}
              href={config.baseUrl + '/auth/google'}
              icon={<GoogleIcon aria-hidden="true" />}
            >
              Sign in with Google
            </ButtonLink>
          )}
          {config.samlConfigured && (
            <ButtonLink
              className={styles.provider}
              href={config.baseUrl + '/auth/saml'}
            >
              <span
                dangerouslySetInnerHTML={{
                  __html: config.samlLinkHtml || '',
                }}
              />
            </ButtonLink>
          )}
          {config.oidcConfigured && (
            <ButtonLink
              className={styles.provider}
              href={config.baseUrl + '/auth/oidc'}
            >
              <span dangerouslySetInnerHTML={{ __html: config.oidcLinkHtml }} />
            </ButtonLink>
          )}
        </div>
      )}
      {!showCredentials && !showProviders && (
        <p>Sign-in is unavailable. Contact your administrator.</p>
      )}
    </AuthLayout>
  );
}

export default SignIn;
