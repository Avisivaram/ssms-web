import assert from 'assert';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import TestUtil from '../utils.js';

describe('api/signin', function () {
  describe('local auth', async function () {
    it('allows new user sign in', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });

      await utils.init();

      const agent = request.agent(utils.app);
      await agent
        .post('/api/signin')
        .send({
          password: 'admin',
          email: 'admin@test.com',
        })
        .expect(200);

      // agent should have session cookie to allow further action
      const r2 = await agent.get('/api/app');
      assert.equal(r2.body.currentUser.email, 'admin@test.com');
    });

    it('unauthorized for bad signin', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });

      await utils.init();

      await request(utils.app)
        .post('/api/signin')
        .send({
          email: 'admin@test.com',
          password: 'wrong-password',
        })
        .expect(401);
    });

    it('keeps only the latest browser session without affecting stateless auth', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });
      await utils.init();

      const first = request.agent(utils.app);
      const second = request.agent(utils.app);
      const credentials = { userId: 'admin@test.com', password: 'admin' };
      await first.post('/api/signin').send(credentials).expect(200);
      await second
        .post('/api/signin')
        .send({ ...credentials, password: 'wrong' })
        .expect(401);
      await first.get('/api/users').expect(200);
      await second.post('/api/signin').send(credentials).expect(200);
      await first.get('/api/users').expect(401);
      await first.get('/api/signout').expect(200);

      const app = await second.get('/api/app').expect(200);
      const detail = await second
        .get(`/api/users/${app.body.currentUser.id}`)
        .expect(200);
      assert.equal(detail.body.activeBrowserSession, undefined);
      await request(utils.app)
        .get('/api/users')
        .auth(credentials.userId, credentials.password)
        .expect(200);
      await second.get('/api/users').expect(200);

      await second.get('/api/signout').expect(200);
      await second.get('/api/users').expect(401);
      await first.post('/api/signin').send(credentials).expect(200);
      await first.get('/api/users').expect(200);
    });

    it('supports case insensitive login', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });

      await utils.init();

      // Add user via API using admin
      await request(utils.app)
        .post('/api/users')
        .auth('admin@test.com', 'admin')
        .send({
          userId: 'UserCase',
          password: 'password',
          role: 'editor',
        })
        .expect(200);

      await request(utils.app)
        .post('/api/signin')
        .send({
          password: 'password',
          userId: 'USERCASE',
        })
        .expect(200);
    });

    it('resumes a private workspace after sign-in and rejects stale writes', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });
      await utils.init();
      const first = request.agent(utils.app);
      const next = request.agent(utils.app);
      const credentials = { userId: 'admin@test.com', password: 'admin' };
      const url = '/api/editor-workspace';
      await first.post('/api/signin').send(credentials).expect(200);
      const app = await first.get('/api/app').expect(200);
      const ownerId = app.body.currentUser.id;
      const workspace = {
        activeTabId: 'second-tab',
        tabs: [
          {
            id: 'first-tab',
            connectionId: 'first',
            name: '',
            draft: 'SELECT 1',
            showSchema: true,
          },
          {
            id: 'second-tab',
            connectionId: 'second',
            name: '',
            draft: 'SELECT 2',
            showSchema: false,
          },
        ],
      };
      await first
        .put(url)
        .send({ ownerId: 'different-user', revision: 0, workspace })
        .expect(403);
      await first
        .put(url)
        .send({ ownerId, revision: 0, workspace })
        .expect(200, { revision: 1 });
      await first
        .put(url)
        .send({ ownerId, revision: 0, workspace })
        .expect(409);
      await first.get('/api/signout').expect(200);
      await next.post('/api/signin').send(credentials).expect(200);
      await next
        .get(url)
        .expect(200, { enabled: true, revision: 1, workspace });
      await first.get(url).expect(401);
      const user = await next.get(`/api/users/${ownerId}`).expect(200);
      assert.equal(user.body.editorWorkspace, undefined);
    });

    it('transfers a shared login to the newest browser tab without letting the previous tab sign it out', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });
      await utils.init();
      const agent = request.agent(utils.app);
      const first = randomUUID();
      const second = randomUUID();
      const tabHeader = 'X-SSMS-Browser-Tab';
      await agent
        .post('/api/signin')
        .set(tabHeader, first)
        .send({ userId: 'admin@test.com', password: 'admin' })
        .expect(200);
      await agent.get('/api/users').set(tabHeader, first).expect(200);
      await agent.get('/api/users').expect(409);
      const status = await agent
        .get('/api/app')
        .set(tabHeader, second)
        .expect(200);
      assert.equal(status.body.browserTabState, 'inactive');
      assert.equal(status.body.currentUser, undefined);
      await agent.post('/api/browser-tab').set(tabHeader, second).expect(200);
      await agent.get('/api/users').set(tabHeader, first).expect(409);
      await agent
        .get('/api/editor-workspace')
        .set(tabHeader, first)
        .expect(409);
      await agent.get('/api/signout').set(tabHeader, first).expect(409);
      await agent.get('/api/users').set(tabHeader, second).expect(200);
      await agent
        .get(`/statement-results/missing.csv?_browserTab=${first}`)
        .expect(409);
      await agent
        .get(`/statement-results/missing.csv?_browserTab=${second}`)
        .expect(404);
      await agent.get('/api/signout').set(tabHeader, second).expect(200);
      await agent.get('/api/users').set(tabHeader, second).expect(401);
    });

    it('allows emails containing +', async function () {
      const utils = new TestUtil({
        authProxyEnabled: false,
        admin: 'admin@test.com',
        adminPassword: 'admin',
      });

      await utils.init();

      // Add user via API using admin
      await request(utils.app)
        .post('/api/users')
        .auth('admin@test.com', 'admin')
        .send({
          email: 'user+foobar@test.com',
          password: 'password',
          role: 'editor',
        })
        .expect(200);

      await request(utils.app)
        .post('/api/signin')
        .send({
          password: 'password',
          email: 'user+foobar@test.com',
        })
        .expect(200);
    });
  });

  it('disabled user cannot log in', async function () {
    const utils = new TestUtil({
      authProxyEnabled: false,
      admin: 'admin@test.com',
      adminPassword: 'admin',
    });

    await utils.init();

    // Add user via API using admin
    await request(utils.app)
      .post('/api/users')
      .auth('admin@test.com', 'admin')
      .send({
        email: 'user@test.com',
        password: 'password',
        role: 'editor',
      })
      .expect(200);

    // User can sign in
    await request(utils.app)
      .post('/api/signin')
      .send({
        email: 'user@test.com',
        password: 'password',
      })
      .expect(200);

    // Disabled user can't sign in
    const user = await utils.models.users.findOneByEmail('user@test.com');
    await request(utils.app)
      .put(`/api/users/${user.id}`)
      .auth('admin@test.com', 'admin')
      .send({ disabled: true })
      .expect(200);

    await request(utils.app)
      .post('/api/signin')
      .send({
        email: 'user@test.com',
        password: 'password',
      })
      .expect(401);
  });

  describe('auth proxy', function () {
    it('logs in with session', async function () {
      const utils = new TestUtil({
        authProxyEnabled: true,
        authProxyAutoSignUp: true,
        authProxyDefaultRole: 'admin',
        authProxyHeaders: 'email:X-WEBAUTH-EMAIL',
      });
      await utils.init();

      const agent = request.agent(utils.app);

      // This signin call authenticates, auto-creates the user and creates a session
      await agent
        .post('/api/signin')
        .set('X-WEBAUTH-EMAIL', 'test@sqlpad.com')
        .expect(200);

      // agent should have session cookie to allow further action
      const r2 = await agent.get('/api/app');
      assert.equal(r2.body.currentUser.email, 'test@sqlpad.com');
    });
  });
});
