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

// ---- Route-level tests: these call the real handlers with stubbed stores. ----

const { Readable } = require('stream');
const ROOT = path.join(__dirname, '..', '..');
const socialStore = require(path.join(ROOT, 'lib', 'promoteSocialStore.js'));
const connectionCredentials = require(path.join(ROOT, 'lib', 'connections', 'resolveCredentials.js'));
const projectsStore = require(path.join(ROOT, 'lib', 'projectsStore.js'));
const xClient = require(path.join(ROOT, 'lib', 'xClient.js'));
const telegramClient = require(path.join(ROOT, 'lib', 'telegramClient.js'));

const rec = { created: [], updated: [], sent: [] };
let storedPost = null;
socialStore.createPost = async (post) => { const row = { id: 'new1', projectId: 'p1', ...post }; rec.created.push(row); return row; };
socialStore.getPost = async () => storedPost;
socialStore.updatePost = async (id, patch) => { rec.updated.push(patch); return { ...(storedPost || {}), ...patch, id }; };
// SC-1066: the sender claims a post before sending; here the claim always wins.
socialStore.claimPost = async (id, _from, patch) => { rec.updated.push(patch); return { ...(storedPost || {}), ...patch, id }; };
connectionCredentials.resolveCredentials = async () => ({ ok: true, status: 200, data: { source: 'environment', values: {} } });
projectsStore.getPublicProjectById = async () => ({ ok: true, data: { name: 'Client Co' } });
for (const fn of ['postTweet', 'publishPost', 'postStatus', 'createTweet', 'sendTweet']) {
  if (typeof xClient[fn] === 'function') xClient[fn] = async () => { rec.sent.push('x'); return { ok: true, status: 200, data: {} }; };
}
if (typeof telegramClient.sendMessage === 'function') telegramClient.sendMessage = async () => { rec.sent.push('telegram'); return { ok: true, status: 200, data: {} }; };

const { handle, publishStoredPost } = require(path.join(ROOT, 'routes', 'engage.js'));

function fakeRes() {
  const res = { statusCode: 0, body: null, headers: {}, setHeader() {}, writeHead(code) { this.statusCode = code; }, end(b) { try { this.body = JSON.parse(b || 'null'); } catch { this.body = b; } } };
  return res;
}
function fakeReq(role, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
  req.headers = { 'content-type': 'application/json' };
  req.method = 'POST';
  req.authUser = { id: 'u1', role };
  req.projectContext = { project: { id: 'p1' }, projects: [{ id: 'p1' }] };
  return req;
}
async function call(role, pathname, body) {
  rec.created.length = 0; rec.updated.length = 0; rec.sent.length = 0;
  const res = fakeRes();
  await handle(fakeReq(role, body), res, pathname, 'POST');
  return res;
}
const FUTURE = new Date(Date.now() + 3600e3).toISOString();

test('route: a plain user cannot create a scheduled Telegram post; an owner can', async () => {
  const body = { text: 'hello', channel: 'telegram', scheduledFor: FUTURE };
  const refused = await call('user', '/api/promote/social/posts', body);
  assert.equal(refused.statusCode, 403);
  assert.equal(rec.created.length, 0, 'nothing may be saved');
  const allowed = await call('owner', '/api/promote/social/posts', body);
  assert.equal(allowed.statusCode, 201);
  assert.equal(rec.created.length, 1);
});

test('route: a plain user cannot clone a Telegram post; an owner can', async () => {
  storedPost = { id: 'old', channel: 'telegram', text: 'hi', projectId: 'p1', scheduledFor: FUTURE };
  const refused = await call('user', '/api/promote/social/posts/old/clone', {});
  assert.equal(refused.statusCode, 403);
  assert.equal(rec.created.length, 0);
  const allowed = await call('owner', '/api/promote/social/posts/old/clone', {});
  assert.equal(allowed.statusCode, 201);
  assert.equal(rec.created.length, 1);
});

test('route: Send now on X with no project connection is refused for a plain user and sends nothing', async () => {
  const post = { id: 'p9', channel: 'x', text: 'hi', projectId: 'p1' };
  const req = { authUser: { id: 'u1', role: 'user' }, projectContext: { project: { id: 'p1' } } };
  const res = await publishStoredPost(post, req);
  assert.equal(res.ok, false);
  assert.equal(res.status, 409);
  assert.match(res.error, /NOT sent from StarCaster's own account/);
  assert.deepEqual(rec.sent, []);
});

test('route: the publish route and create-with-publishNow both refuse a plain user on X', async () => {
  storedPost = { id: 'p9', channel: 'x', text: 'hi', projectId: 'p1', status: 'scheduled' };
  const viaPublish = await call('user', '/api/promote/social/posts/p9/publish', {});
  assert.equal(viaPublish.body?.ok, false);
  assert.ok(viaPublish.statusCode >= 400, `status ${viaPublish.statusCode}`);
  assert.deepEqual(rec.sent, []);
  const viaCreate = await call('user', '/api/promote/social/posts', { text: 'hi', channel: 'x', publishNow: true });
  assert.equal(viaCreate.body?.ok, false);
  assert.ok(viaCreate.statusCode >= 400, `status ${viaCreate.statusCode}`);
  assert.deepEqual(rec.sent, []);
});


// ---- Buffer channel ownership (SC-1065) ----
const bufferClient = require(path.join(ROOT, 'lib', 'bufferClient.js'));
const queued = [];
bufferClient.getBufferCredentials = () => ({ token: 'agency', defaultChannelId: '' });
bufferClient.resolveBufferCredentials = async () => ({ token: 'project', defaultChannelId: '' });
bufferClient.listChannels = async (_o, creds) => ({
  ok: true, status: 200,
  data: { channels: creds?.token === 'project' ? [{ id: 'own1' }] : [{ id: 'agency1' }, { id: 'own1' }] },
});
bufferClient.createQueuedPost = async (text, opts) => { queued.push(opts.channelId); return { ok: true, status: 200, data: {} }; };

function bufferPost(channelId) {
  return { id: 'b1', channel: 'buffer', text: 'hi', projectId: 'p1', diagnostics: { bufferTarget: { channelId } } };
}
function reqFor(role) {
  return { authUser: { id: 'u1', role }, projectContext: { project: { id: 'p1' } } };
}

test('route: a Buffer channel outside the project is refused for a plain user, accepted for an owner', async () => {
  connectionCredentials.resolveCredentials = async () => ({ ok: true, status: 200, data: { source: 'connection', values: {} } });
  queued.length = 0;
  const refused = await publishStoredPost(bufferPost('agency1'), reqFor('user'));
  assert.equal(refused.ok, false);
  assert.deepEqual(queued, []);
  const own = await publishStoredPost(bufferPost('own1'), reqFor('user'));
  assert.equal(own.ok, true);
  assert.deepEqual(queued, ['own1']);
  queued.length = 0;
  const owner = await publishStoredPost(bufferPost('agency1'), reqFor('owner'));
  assert.equal(owner.ok, true);
  assert.deepEqual(queued, ['agency1']);
});

test('route: the Buffer channel list shows a plain user only their project channels, an owner all', async () => {
  connectionCredentials.resolveCredentials = async () => ({ ok: true, status: 200, data: { source: 'connection', values: {} } });
  const ids = async (role) => {
    const req = fakeReq(role, {}); req.method = 'GET';
    const res = fakeRes();
    await handle(req, res, '/api/promote/social/buffer/channels', 'GET');
    return (res.body?.data?.channels || []).map((c) => c.id);
  };
  assert.deepEqual(await ids('user'), ['own1']);
  assert.deepEqual(await ids('owner'), ['agency1', 'own1']);
});

test('route: Publish due leaves an owner-scheduled Telegram post alone for a plain user', async () => {
  socialStore.listDuePosts = async () => [{ id: 'd1', channel: 'telegram', text: 'x', projectId: 'p1' }];
  socialStore.listPosts = async () => [];
  const res = await call('user', '/api/promote/social/posts/publish-due', {});
  assert.equal(res.statusCode, 200);
  assert.deepEqual(rec.sent, []);
  assert.deepEqual(rec.updated, [], 'the post must not be marked failed');
});
