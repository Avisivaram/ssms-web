import React, { useEffect } from 'react';
import {
  BrowserRouter as Router,
  Redirect,
  Route,
  Switch,
} from 'react-router-dom';
import PasswordReset from './pages/PasswordReset';
import PasswordResetRequested from './pages/PasswordResetRequested';
import QueryChartOnly from './pages/QueryChartOnly';
import QueryEditorWrapper from './pages/QueryEditorWrapper';
import QueryTableOnly from './pages/QueryTableOnly';
import SignIn from './pages/SignIn';
import AuthLayout from './pages/AuthLayout';
import UserGroupsPage from './users/UserGroupsPage';
import { RegisterHistory } from './utilities/history';
import useAppContext from './utilities/use-app-context';
import { resetState } from './stores/editor-actions';
import { useEditorStore } from './stores/editor-store';

function Routes() {
  const { config, currentUser, browserTabState } = useAppContext();
  const userId = currentUser?.id;
  useEffect(() => {
    const { workspaceOwnerId } = useEditorStore.getState();
    if (workspaceOwnerId && workspaceOwnerId !== userId) {
      void resetState(browserTabState !== 'inactive');
    }
  }, [userId, browserTabState]);

  // If no config yet return null
  // Config is needed in order to mount app at proper basename
  if (!config) {
    return null;
  }

  if (browserTabState === 'inactive') {
    return (
      <AuthLayout title="Session moved to another tab">
        <p>Continue in the newer browser tab. You can close this tab.</p>
      </AuthLayout>
    );
  }

  // If not signed in only allow auth related routes
  if (!currentUser) {
    return (
      <Router basename={config.baseUrl}>
        <Switch>
          <Route exact path="/signin" children={<SignIn />} />
          {config.localAuthConfigured && (
            <Route exact path="/password-reset/:passwordResetId">
              <PasswordReset />
            </Route>
          )}
          {config.localAuthConfigured && (
            <Route exact path="/password-reset">
              <PasswordResetRequested />
            </Route>
          )}
          {/* If nothing matches redirect to signin */}
          <Route children={<Redirect to="/signin" />} />
        </Switch>
        <RegisterHistory />
      </Router>
    );
  }

  return (
    <Router basename={config.baseUrl}>
      <Switch>
        <Route
          exact
          path="/queries/:queryId"
          children={<QueryEditorWrapper />}
        />

        <Route
          exact
          path="/query-table/:queryId"
          children={<QueryTableOnly />}
        />

        <Route
          exact
          path="/query-chart/:queryId"
          children={<QueryChartOnly />}
        />

        <Route exact path="/user-groups">
          {currentUser.role === 'admin' && currentUser.id !== 'noauth' ? (
            <UserGroupsPage />
          ) : (
            <Redirect to="/queries/new" />
          )}
        </Route>

        {/* If nothing matches redirect to new query */}
        <Route children={<Redirect to="/queries/new" />} />
      </Switch>
      <RegisterHistory />
    </Router>
  );
}

export default Routes;
