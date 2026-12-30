import passport from 'passport';
import { randomUUID } from 'node:crypto';
import authProxy from './auth-proxy.js';
import basic from './basic.js';
import disableAuth from './disable-auth.js';
import google from './google.js';
import jwtServiceToken from './jwt-service-token.js';
import ldap from './ldap.js';
import local from './local.js';
import oidc from './oidc.js';
import saml from './saml.js';
import { readBrowserTabId } from '../middleware/browser-tab.js';

// The serializeUser/deserializeUser functions apply regardless of the strategy used.
// The per-login key is independent of the signed session cookie.
passport.serializeUser(function (user, done) {
  done(null, { id: user.id, key: randomUUID() });
});

// deserializeUser takes the id from the session and turns it into a user object.
// This user object will decorate req.user
// Note: while passport docs only reference this function taking 2 arguments,
// it can take 3, one of which being the req object
// https://github.com/jaredhanson/passport/issues/743
// https://github.com/passport/www.passportjs.org/pull/83/files
passport.deserializeUser(async function (req, sessionUser, done) {
  const { models } = req;
  try {
    const { id, key } = sessionUser;
    if (typeof id !== 'string' || typeof key !== 'string' || !key) {
      return done(null, false);
    }
    const user = await models.users.findOneById(id, key);
    if (user && !user.disabled) {
      const { activeBrowserTab, ...currentUser } = user;
      req.activeBrowserTab = activeBrowserTab ?? null;
      return done(null, currentUser);
    }
    done(null, false);
  } catch (error) {
    done(error);
  }
});

// Passport regenerates and saves the browser session before login completes.
// Publish its key only after that save succeeds, so a failed login cannot
// invalidate a previously working session. Stateless strategies skip this.
export function enforceSingleBrowserSession(req, res, next) {
  const login = req.logIn;
  req.login = req.logIn = function (user, options, callback) {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (options?.session === false || typeof callback !== 'function') {
      return login.call(this, user, options, callback);
    }
    return login.call(this, user, options, (error) => {
      if (error) return callback(error);
      const { id, key } = req.session.passport.user;
      req.models.users
        .activateBrowserSession(id, key, readBrowserTabId(req))
        .then(
          () => callback(),
          () => {
            req.user = null;
            req.session.destroy(() =>
              callback(new Error('Could not activate the browser session.'))
            );
          }
        );
    });
  };
  next();
}

/**
 * Register auth strategies (if configured)
 * @param {object} config
 * @param {object} models
 */
async function authStrategies(config, models) {
  authProxy(config);
  basic(config);
  await disableAuth(config, models);
  google(config);
  jwtServiceToken(config);
  await ldap(config);
  local(config);
  await oidc(config);
  saml(config);
}

export default authStrategies;
