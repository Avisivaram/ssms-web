import assert from 'assert';
import { v4 as uuidv4 } from 'uuid';
import TestUtils from '../utils.js';

describe('api/password-reset', function () {
  const utils = new TestUtils();

  async function setReset() {
    const user = await utils.models.users.findOneByEmail('admin@test.com');
    const update = {
      passwordResetId: uuidv4(),
    };
    await utils.models.users.update(user.id, update);
    return update.passwordResetId;
  }

  before(function () {
    return utils.init(true);
  });

  it('Allows resetting password', async function () {
    const passwordResetId = await setReset();
    await utils.post('admin', `/api/password-reset/${passwordResetId}`, {
      userId: 'ADMIN@TEST.COM',
      password: 'admin',
      passwordConfirmation: 'admin',
    });
  });

  it('Errors for wrong passwordResetId', async function () {
    await setReset();
    await utils.post(
      'admin',
      `/api/password-reset/${uuidv4()}`,
      {
        email: 'admin@test.com',
        password: 'admin',
        passwordConfirmation: 'admin',
      },
      400
    );
  });

  it('Errors for wrong User ID', async function () {
    const passwordResetId = await setReset();
    const body = await utils.post(
      'admin',
      `/api/password-reset/${passwordResetId}`,
      {
        userId: 'wrong-user',
        password: 'admin',
        passwordConfirmation: 'admin',
      },
      400
    );
    assert.equal(body.title, 'Incorrect User ID');
  });

  it('Errors for mismatched passwords', async function () {
    const passwordResetId = await setReset();
    const body = await utils.post(
      'admin',
      `/api/password-reset/${passwordResetId}`,
      {
        email: 'admin@test.com',
        password: 'admin2',
        passwordConfirmation: 'admin',
      },
      400
    );
    assert.equal(body.title, 'Passwords do not match');
  });
});

describe('directory-managed accounts', function () {
  const utils = new TestUtils({ userpassAuthDisabled: true });

  before(() => utils.init(true));

  it('allows provisioning without a password but blocks local password setup, changes and resets', async function () {
    const account = { userId: 'directory-user', role: 'editor' };
    await utils.post(
      'admin',
      '/api/users',
      { ...account, password: 'local-password' },
      403
    );
    const user = await utils.post('admin', '/api/users', account);
    assert.equal(user.email, account.userId);

    await utils.put(
      'admin',
      `/api/users/${utils.users.admin.id}`,
      { password: 'local-password' },
      403
    );
    const passwordResetId = uuidv4();
    await utils.put('admin', `/api/users/${user.id}`, { passwordResetId }, 403);
    // A reset link created before the authentication switch cannot be used.
    await utils.models.users.update(user.id, { passwordResetId });
    await utils.post(
      'admin',
      `/api/password-reset/${passwordResetId}`,
      {
        userId: account.userId,
        password: 'local-password',
        passwordConfirmation: 'local-password',
      },
      403
    );
  });
});
