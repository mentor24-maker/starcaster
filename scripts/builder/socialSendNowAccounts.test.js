'use strict';

/**
 * SC-1065 — "Send now" uses StarCaster's shared accounts only for a platform
 * owner or admin. Anyone else needs their project's own connection.
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { planCallerCredentials, platformAccountRefusal } = require('../../lib/scheduledPostCredentials.js');

const ENGAGE = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'engage.js'), 'utf8');

function deps({ isPlatformAdmin = false, source = 'environment' } = {}) {
  return {
    isPlatformAdmin,
    userId: 'u1',
    resolveCredentials: async () => ({ ok: true, status: 200, data: { source, values: {} } }),
    getProjectName: async () => 'Client Co',
  };
}

test('a plain user in a project with no X connection is refused, never given the shared keys', async () => {
  const plan = await planCallerCredentials({ channel: 'x', projectId: 'p1' }, deps());
  assert.equal(plan.ok, false);
  assert.equal(plan.status, 409);
  assert.match(plan.error, /Client Co has no X account connected/);
  assert.match(plan.error, /NOT sent from StarCaster's own account/);
  assert.doesNotMatch(plan.error, /scheduled/);
});

test('a plain user with their own connection sends from it', async () => {
  const plan = await planCallerCredentials({ channel: 'x', projectId: 'p1' }, deps({ source: 'connection' }));
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.credOpts, { projectId: 'p1', userId: 'u1' });
});

test('a platform owner or admin may still use the shared accounts', async () => {
  const plan = await planCallerCredentials({ channel: 'x', projectId: 'p1' }, deps({ isPlatformAdmin: true }));
  assert.equal(plan.ok, true);
});

test('Telegram, Facebook Personal and a post with no project are refused for a plain user', async () => {
  for (const post of [{ channel: 'telegram', projectId: 'p1' }, { channel: 'facebook_personal', projectId: 'p1' }, { channel: 'x', projectId: '' }]) {
    const plan = await planCallerCredentials(post, deps({ source: 'connection' }));
    assert.equal(plan.ok, false, post.channel);
    assert.equal(plan.status, 403);
  }
});

test('an owner may send Telegram', async () => {
  const plan = await planCallerCredentials({ channel: 'telegram', projectId: 'p1' }, deps({ isPlatformAdmin: true }));
  assert.equal(plan.ok, true);
});

test('the Send now route asks, and a Buffer channel must be in the project\'s own account', () => {
  assert.match(ENGAGE, /planCallerCredentials\(post,/);
  assert.match(ENGAGE, /verifyExplicit: true/);
  assert.match(ENGAGE, /not in this project's own Buffer account/);
  assert.match(ENGAGE, /buffer\/channels[\s\S]{0,400}isPlatformAdmin\(req\)/);
  assert.match(ENGAGE, /approveFacebookPersonalPost\(post, req\)/);
  assert.match(ENGAGE, /!isPlatformAdmin\(req\)[\s\S]{0,300}approveFacebookPersonalPost/);
});

test('a plain user cannot get round the rule by scheduling a platform-only post', () => {
  for (const channel of ['telegram', 'facebook_personal']) {
    const msg = platformAccountRefusal(channel, 'p1', false);
    assert.match(msg, /only a StarCaster owner or admin/, channel);
  }
  assert.match(platformAccountRefusal('x', '', false), /not in a project/);
  assert.equal(platformAccountRefusal('x', 'p1', false), null);
  assert.equal(platformAccountRefusal('telegram', 'p1', true), null);
  assert.equal(platformAccountRefusal('telegram', '', true), null);
});

test('post creation and cloning both ask platformAccountRefusal before saving', () => {
  assert.match(ENGAGE, /platformAccountRefusal\(channel, scope\?\.projectId, isPlatformAdmin\(req\)\)[\s\S]{0,3000}socialStore\.createPost/);
  assert.match(ENGAGE, /platformAccountRefusal\(source\.channel[\s\S]{0,1200}socialStore\.createPost/);
});
