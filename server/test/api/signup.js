import request from 'supertest';
import TestUtils from '../utils.js';

describe('api/signup', function () {
  it('forbids self-service sign-up even for a pre-created account in an allowed domain', async function () {
    const utils = new TestUtils({ allowedDomains: 'test.com' });
    await utils.init(true);
    await utils.post('admin', '/api/users', {
      userId: 'invited@test.com',
      role: 'editor',
    });

    for (const email of ['invited@test.com', 'new@test.com']) {
      await request(utils.app)
        .post('/api/signup')
        .send({
          email,
          password: 'test-password',
          passwordConfirmation: 'test-password',
        })
        .expect(403);
    }
  });
});
