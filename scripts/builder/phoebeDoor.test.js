'use strict';

/**
 * SC-1007: Phoebe's door. What must not go wrong: the door opening without its
 * key, an ability running before Dane turned it on, a write skipping
 * StarCaster's own save, an unlisted path getting answered, the key leaking,
 * and a call leaving no record.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const route = require('../../routes/phoebeDoor');
const door = require('../../lib/phoebeDoor');

function fakeRes() {
  const r = { statusCode: 0, body: null, headers: {} };
  Object.defineProperty(r, 'status', { get: () => r.statusCode });
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = (b) => { try { r.body = JSON.parse(b); } catch { r.body = b; } };
  return r;
}
let ip = 0;
function fakeReq(auth, method = 'GET', body) {
  ip += 1; // a fresh address per call so the rate limiter never interferes
  return {
    method, headers: { host: 'localhost', ...(auth ? { authorization: auth } : {}) },
    socket: { remoteAddress: `10.9.${Math.floor(ip / 250)}.${ip % 250}` },
    ...(body !== undefined ? { body } : {}),
  };
}

const ENV = ['PHOEBE_DOOR_TOKEN', 'PHOEBE_DOOR_USER_ID', 'PHOEBE_DOOR_ALLOWED'];
function withDoor(env, fn) {
  return async () => {
    const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
    const realDeps = { ...route.deps };
    const logged = [];
    const calls = [];
    ENV.forEach((k) => delete process.env[k]);
    Object.assign(process.env, env);
    route.deps.logActivity = async (e) => { logged.push(e); };
    route.deps.projects = () => ({
      normalizeDomain: require('../../lib/projectsStore').normalizeDomain,
      listProjectsForUser: async (u) => {
        calls.push(['list', u]);
        return { ok: true, data: [
          { id: 'p1', name: 'Strands Movie', domain: '', slug: 'secret-extra', membership: {} },
          { id: 'p2', name: 'Other', domain: 'other.com' },
        ] };
      },
      updateProjectForUser: async (id, patch, u, options = {}) => {
        calls.push(['update', id, patch, u]);
        if (patch.domain === 'boom.com') return { ok: false, status: 500, error: 'PostgREST: relation "app_projects" secret detail' };
        if (patch.domain === 'bad domain') return { ok: false, status: 400, error: 'domain must be a valid hostname (e.g. example.com)' };
        if (patch.domain === 'other.com') return { ok: false, status: 409, error: options.nameDomainHolder ? 'other.com already belongs to the project Other' : 'Domain is already mapped to another project' };
        return { ok: true, data: { id, name: 'Strands Movie', domain: patch.domain, slug: 'x' } };
      },
    });
    try { await fn({ logged, calls }); } finally {
      ENV.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
      Object.assign(route.deps, realDeps);
    }
  };
}
async function call(auth, method, pathname, body) {
  const res = fakeRes();
  const handled = await route.handle(fakeReq(auth, method, body), res, pathname, method);
  return { handled, res };
}
const ALL = { PHOEBE_DOOR_TOKEN: 'k-secret', PHOEBE_DOOR_USER_ID: 'u1', PHOEBE_DOOR_ALLOWED: 'projects.read,project.domain.set' };

test('ignores every path outside /api/phoebe/', withDoor(ALL, async () => {
  assert.equal((await call('Bearer k-secret', 'GET', '/api/projects')).handled, false);
  assert.equal((await call('Bearer k-secret', 'GET', '/api/phoebex/projects')).handled, false);
}));

test('token unset: every call is 503 and says why', withDoor({ PHOEBE_DOOR_USER_ID: 'u1', PHOEBE_DOOR_ALLOWED: 'projects.read' }, async ({ logged }) => {
  const { res } = await call('Bearer anything', 'GET', '/api/phoebe/projects');
  assert.equal(res.status, 503);
  assert.match(res.body.error.message, /PHOEBE_DOOR_TOKEN is not set/);
  assert.equal(logged.length, 1);
}));

test('wrong or missing key: 401, and the key is in no answer or record', withDoor(ALL, async ({ logged }) => {
  for (const auth of [undefined, 'Bearer nope', 'Bearer k-secre', 'Basic k-secret']) {
    const { res } = await call(auth, 'GET', '/api/phoebe/projects');
    assert.equal(res.status, 401);
    assert.doesNotMatch(JSON.stringify(res.body), /k-secret/);
  }
  assert.doesNotMatch(JSON.stringify(logged), /k-secret/);
  assert.equal(logged.length, 4);
}));

test('no user to act as: 503', withDoor({ ...ALL, PHOEBE_DOOR_USER_ID: '' }, async () => {
  const { res } = await call('Bearer k-secret', 'GET', '/api/phoebe/projects');
  assert.equal(res.status, 503);
  assert.match(res.body.error.message, /PHOEBE_DOOR_USER_ID/);
}));

test('right key, nothing turned on: both abilities are 403 naming the ability, and nothing ran', withDoor({ ...ALL, PHOEBE_DOOR_ALLOWED: '' }, async ({ calls, logged }) => {
  let { res } = await call('Bearer k-secret', 'GET', '/api/phoebe/projects');
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /projects\.read/);
  ({ res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain: 'strandsmovie.com' }));
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /project\.domain\.set/);
  assert.deepEqual(calls, []);
  assert.equal(logged.length, 2);
}));

test('turning on one ability does not turn on the other', withDoor({ ...ALL, PHOEBE_DOOR_ALLOWED: 'projects.read' }, async ({ calls }) => {
  assert.equal((await call('Bearer k-secret', 'GET', '/api/phoebe/projects')).res.status, 200);
  const { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain: 'a.com' });
  assert.equal(res.status, 403);
  assert.deepEqual(calls.map((c) => c[0]), ['list']);
}));

test('projects.read answers id, name and domain and nothing more, for the named user', withDoor(ALL, async ({ calls, logged }) => {
  const { res } = await call('Bearer k-secret', 'GET', '/api/phoebe/projects');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, [
    { id: 'p1', name: 'Strands Movie', domain: '' },
    { id: 'p2', name: 'Other', domain: 'other.com' },
  ]);
  assert.deepEqual(calls, [['list', 'u1']]);
  assert.equal(logged[0].actor, 'phoebe');
}));

test('project.domain.set goes through the store and answers the read-back', withDoor(ALL, async ({ calls, logged }) => {
  const { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain: 'strandsmovie.com' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { id: 'p1', name: 'Strands Movie', domain: 'strandsmovie.com' });
  assert.deepEqual(calls, [['update', 'p1', { domain: 'strandsmovie.com' }, 'u1']]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].actor, 'phoebe');
  assert.equal(logged[0].entityId, 'p1');
}));

test('a bad hostname is 400, a domain another project holds is 409 naming it, both recorded', withDoor(ALL, async ({ logged }) => {
  let { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain: 'bad domain' });
  assert.equal(res.status, 400);
  ({ res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain: 'other.com' }));
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /project Other/);
  assert.equal(logged.length, 2);
  assert.ok(logged.every((e) => e.actor === 'phoebe' && e.meta.outcome === 'refused'));
}));

test('an empty or blank domain is refused: setting never clears', withDoor(ALL, async ({ calls, logged }) => {
  for (const domain of ['', '   ', 'https://', 'www.', '/x', ':443', 'https://www./x']) {
    const { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain });
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /cannot clear/);
  }
  assert.deepEqual(calls, []);
  assert.equal(logged.length, 7);
}));

test('a database failure never reaches Phoebe as raw text', withDoor(ALL, async () => {
  const { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', { domain: 'boom.com' });
  assert.equal(res.status, 500);
  assert.doesNotMatch(JSON.stringify(res.body), /PostgREST|secret detail/);
}));

test('a store 400 with raw database text never reaches Phoebe, and the list read says nothing raw', withDoor(ALL, async () => {
  const r = route.deps.projects();
  route.deps.projects = () => ({ ...r, listProjectsForUser: async () => ({ ok: false, status: 400, error: 'column app_projects.secret does not exist' }) });
  const { res } = await call('Bearer k-secret', 'GET', '/api/phoebe/projects');
  assert.equal(res.status, 400);
  assert.doesNotMatch(JSON.stringify(res.body), /secret|column/);
}));

test('calls refused before the key is proven are recorded as unknown, not Phoebe', withDoor(ALL, async ({ logged }) => {
  await call('Bearer nope', 'GET', '/api/phoebe/projects');
  await call(undefined, 'GET', '/api/phoebe/projects');
  assert.ok(logged.length === 2 && logged.every((e) => e.actor === 'unknown'));
}));

test("the door's rate-limit key exists, so the limiter does not wave it through as unknown", () => {
  const src = fs.readFileSync(path.join(__dirname, '../../lib/rateLimiter.js'), 'utf8');
  assert.match(src, /'phoebeDoor':\s*\{/);
});

test('the shared store does NOT name the project holding a domain unless asked (cross-client leak)', async () => {
  for (const key of Object.keys(require.cache)) if (key.includes('/lib/')) delete require.cache[key];
  const supabase = require('../../lib/supabase');
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ table, query }) => {
    if (/memberships/i.test(table)) return { ok: true, status: 200, data: [{ project_id: 'mine', user_id: 'u9', role: 'owner', status: 'active' }] };
    if (/select=\*&id=eq\.mine/.test(query)) return { ok: true, status: 200, data: [{ id: 'mine', name: 'Mine', slug: 'mine' }] };
    if (/select=id,name&domain=eq/.test(query)) return { ok: true, status: 200, data: [{ id: 'theirs', name: 'Marinoff' }] };
    return { ok: true, status: 200, data: [] };
  };
  const store = require('../../lib/projectsStore');
  const plain = await store.updateProjectForUser('mine', { domain: 'brandonmarinoff.com' }, 'u9');
  assert.equal(plain.status, 409);
  assert.doesNotMatch(plain.error, /Marinoff/);
  const asked = await store.updateProjectForUser('mine', { domain: 'brandonmarinoff.com' }, 'u9', { nameDomainHolder: true });
  assert.match(asked.error, /project Marinoff/);
  for (const key of Object.keys(require.cache)) if (key.includes('/lib/')) delete require.cache[key];
});

test('a missing domain in the body is 400 and nothing is saved', withDoor(ALL, async ({ calls }) => {
  const { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/domain', {});
  assert.equal(res.status, 400);
  assert.deepEqual(calls, []);
}));

test('a path or method not on the list is 404, recorded, even with everything on', withDoor(ALL, async ({ logged, calls }) => {
  for (const [m, p] of [['GET', '/api/phoebe/secrets'], ['DELETE', '/api/phoebe/projects'], ['GET', '/api/phoebe/projects/p1/domain'], ['POST', '/api/phoebe/projects/p1']]) {
    const { res } = await call('Bearer k-secret', m, p);
    assert.equal(res.status, 404, `${m} ${p}`);
  }
  assert.deepEqual(calls, []);
  assert.equal(logged.length, 4);
}));

test('the list: ten abilities, each with a plain sentence', () => {
  assert.deepEqual(door.ABILITIES.map((a) => a.id), ['projects.read', 'project.domain.set', 'project.channels.read', 'project.posts.read', 'project.campaigns.read', 'project.post.add', 'project.campaign.create', 'project.campaign.posts.add', 'project.campaign.schedule', 'project.activity.add']);
  assert.ok(door.ABILITIES.every((a) => a.says.length > 10));
  assert.equal(door.allowedAbilities({}).size, 0);
  assert.deepEqual([...door.allowedAbilities({ PHOEBE_DOOR_ALLOWED: ' projects.read , ' })], ['projects.read']);
});

test('the exemption in routes/index.js covers the /api/phoebe/ prefix and nothing wider', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../routes/index.js'), 'utf8');
  assert.match(src, /const isPhoebeDoor = String\(pathname \|\| ''\)\.startsWith\('\/api\/phoebe\/'\);/);
  assert.equal((src.match(/&& !isPhoebeDoor/g) || []).length, 2);
});

// ---- SC-1008: the three reads ------------------------------------------------
const READS_ON = { ...ALL, PHOEBE_DOOR_ALLOWED: 'project.channels.read,project.posts.read,project.campaigns.read' };
const FUTURE = new Date(Date.now() + 86400000).toISOString();
const LATER = new Date(Date.now() + 2 * 86400000).toISOString();
function withReads(env, over, fn) {
  return withDoor(env, async (ctx) => {
    const saved = { ...route.deps };
    route.deps.connections = () => ({ listConnections: async () => ({ ok: true, status: 200, data: [
      { provider: 'x', accountLabel: '@dane', status: 'expired', expiresAt: 'e', lastVerifiedAt: 'v', lastError: 'old', hasAccessToken: true, accountId: 'secret-id', scopes: ['a'], keyVersion: 'k1' },
    ] }) });
    route.deps.facebook = () => ({
      getFacebookPage: async () => ({ pageId: 'pg', pageName: 'Page', accessToken: 'TOKEN-XYZ', hasAccessToken: true, connectedAt: 'c' }),
      publicFacebookPageSummary: require('../../lib/projectSocialCredentialsStore').publicFacebookPageSummary,
    });
    route.deps.posts = () => ({ listPostsResult: async () => ({ ok: true, status: 200, data: [
      { id: 's1', channel: 'x', campaignId: 'c1', text: 'hi', status: 'scheduled', scheduledFor: LATER, publishedAt: '', error: '', diagnostics: { t: 1 }, ownerUserId: 'u1' },
      { id: 's2', channel: 'x', campaignId: 'c1', text: 'soon', status: 'scheduled', scheduledFor: FUTURE, publishedAt: '', error: '' },
      { id: 's3', channel: 'x', campaignId: 'c1', text: 'bad', status: 'failed', scheduledFor: '', publishedAt: '', error: '401' },
      { id: 's4', channel: 'x', campaignId: 'c1', text: 'ok', status: 'published', scheduledFor: '', publishedAt: 'p', error: '' },
    ] }) });
    route.deps.campaigns = () => ({
      rowToCampaign: require('../../lib/store').rowToCampaign,
      listCampaigns: async () => ({ ok: true, status: 200, data: [{ id: 'c1', name: 'Launch', status: 'pending', created_at: 'cr', content: 'BODY' }] }),
    });
    Object.assign(route.deps, over);
    try { await fn(ctx); } finally { Object.assign(route.deps, saved); }
  });
}
const P = '/api/phoebe/projects/p1';

test('the three reads are 403 naming the ability while off, and read nothing', withReads({ ...ALL, PHOEBE_DOOR_ALLOWED: 'projects.read' }, {}, async ({ logged }) => {
  for (const [p, id] of [['channels', 'project.channels.read'], ['posts', 'project.posts.read'], ['campaigns', 'project.campaigns.read']]) {
    const { res } = await call('Bearer k-secret', 'GET', `${P}/${p}`);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error.message, new RegExp(id.replace(/\./g, '\\.')));
  }
  assert.equal(logged.length, 3);
}));

test('a project that is not his is 404 and reads nothing', withReads(READS_ON, { posts: () => { throw new Error('must not read'); } }, async ({ logged }) => {
  const { res } = await call('Bearer k-secret', 'GET', '/api/phoebe/projects/other-guys/posts');
  assert.equal(res.statusCode, 404);
  assert.match(res.body.error.message, /no such project for Phoebe/);
  assert.equal(logged.at(-1).meta.outcome, 'refused');
}));

test('channels: safe fields only, never a token', withReads(READS_ON, {}, async ({ logged }) => {
  const { res } = await call('Bearer k-secret', 'GET', `${P}/channels`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.connections[0], { provider: 'x', accountLabel: '@dane', status: 'expired', expiresAt: 'e', lastVerifiedAt: 'v', lastError: 'old' });
  assert.equal(res.body.data.facebookPage.connected, true);
  const text = JSON.stringify(res.body);
  assert.doesNotMatch(text, /TOKEN-XYZ|secret-id|k1|hasAccessToken|accessToken/);
  assert.equal(logged.at(-1).actor, 'phoebe');
}));

test('posts: each post with its error, nothing extra', withReads(READS_ON, {}, async () => {
  const { res } = await call('Bearer k-secret', 'GET', `${P}/posts`);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.length, 4);
  assert.equal(res.body.data[2].error, '401');
  assert.doesNotMatch(JSON.stringify(res.body), /diagnostics|ownerUserId/);
}));

test('a failed posts read is an error, never an empty list', withReads(READS_ON, { posts: () => ({ listPostsResult: async () => ({ ok: false, status: 500, error: 'PostgREST secret detail' }) }) }, async ({ logged }) => {
  for (const p of ['posts', 'campaigns']) {
    const { res } = await call('Bearer k-secret', 'GET', `${P}/${p}`);
    assert.equal(res.statusCode, 500, p);
    assert.equal(res.body.ok, false);
    assert.doesNotMatch(JSON.stringify(res.body), /PostgREST|secret detail/);
    assert.match(res.body.error.message, /could not be read/);
  }
  assert.equal(logged.at(-1).meta.outcome, 'refused');
}));

test('a failed channels read is an error, not an empty list', withReads(READS_ON, { connections: () => ({ listConnections: async () => ({ ok: false, status: 500, error: 'raw' }) }) }, async () => {
  const { res } = await call('Bearer k-secret', 'GET', `${P}/channels`);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.ok, false);
}));

test('campaigns: counts and the soonest scheduled post; empty when nothing scheduled', withReads(READS_ON, {}, async () => {
  const { res } = await call('Bearer k-secret', 'GET', `${P}/campaigns`);
  assert.equal(res.statusCode, 200);
  const c = res.body.data[0];
  assert.deepEqual([c.scheduled, c.sent, c.failed, c.nextFires], [2, 1, 1, FUTURE]);
  assert.doesNotMatch(JSON.stringify(res.body), /BODY/);
}));

test('campaigns with nothing scheduled have an empty nextFires', withReads(READS_ON, { posts: () => ({ listPostsResult: async () => ({ ok: true, status: 200, data: [] }) }) }, async () => {
  const { res } = await call('Bearer k-secret', 'GET', `${P}/campaigns`);
  assert.equal(res.body.data[0].nextFires, '');
}));

// ---- SC-1009: add a post as a draft -------------------------------------------
const ADD_ON = { ...ALL, PHOEBE_DOOR_ALLOWED: 'project.post.add' };
function withAdd(env, create, fn) {
  return withDoor(env, async (ctx) => {
    const saved = { ...route.deps };
    ctx.created = [];
    route.deps.posts = () => ({ createPostResult: async (input, scope) => {
      ctx.created.push([input, scope]);
      return create(input, scope);
    } });
    try { await fn(ctx); } finally { Object.assign(route.deps, saved); }
  });
}
const savedOk = async (input) => ({ ok: true, status: 201, data: { id: 'spost_1', ...input, imageUrl: '', imageAlt: '', createdAt: 'now', ownerUserId: 'u1', diagnostics: { secret: 1 } } });
const add = (body) => call('Bearer k-secret', 'POST', `${P}/posts`, body);

test('post.add is 403 naming itself while off, and saves nothing', withAdd({ ...ALL, PHOEBE_DOOR_ALLOWED: 'project.posts.read' }, savedOk, async ({ created }) => {
  const { res } = await add({ channel: 'x', text: 'hi' });
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /project\.post\.add/);
  assert.deepEqual(created, []);
}));

test('post.add on a project that is not his is 404 and saves nothing', withAdd(ADD_ON, savedOk, async ({ created }) => {
  const { res } = await call('Bearer k-secret', 'POST', '/api/phoebe/projects/p9/posts', { channel: 'x', text: 'hi' });
  assert.equal(res.status, 404);
  assert.deepEqual(created, []);
}));

test('post.add saves a DRAFT in his project, answers it read back, records it as phoebe', withAdd(ADD_ON, savedOk, async ({ created, logged }) => {
  const { res } = await add({ channel: 'X', text: '  Test draft  ' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, 'draft');
  assert.equal(res.body.data.text, 'Test draft');
  assert.equal(res.body.data.channel, 'x');
  assert.doesNotMatch(JSON.stringify(res.body), /diagnostics|ownerUserId/);
  assert.equal(created[0][0].status, 'draft');
  assert.deepEqual(created[0][1], { projectId: 'p1', userId: 'u1' });
  assert.equal(logged.at(-1).actor, 'phoebe');
  assert.equal(logged.at(-1).meta.outcome, 'allowed');
}));

test('post.add: an empty or too-long post gets the screen\'s own message', withAdd(ADD_ON, savedOk, async ({ created }) => {
  let { res } = await add({ channel: 'x', text: '   ' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.message, 'Post text is required');
  ({ res } = await add({ channel: 'x', text: 'a'.repeat(281) }));
  assert.equal(res.status, 400);
  assert.equal(res.body.error.message, 'X posts must be 280 characters or fewer');
  assert.deepEqual(created, []);
}));

test('post.add: no channel, or a channel StarCaster cannot send, is refused naming what it can send, nothing saved', withAdd(ADD_ON, savedOk, async ({ created }) => {
  for (const body of [{ text: 'hi' }, { channel: 'facebook_personal', text: 'hi' }, { channel: 'pinterest', text: 'hi' }]) {
    const { res } = await add(body);
    assert.equal(res.status, 400);
    assert.match(res.body.error.message, /can send X, Facebook, Instagram, Threads, Bluesky, Telegram and Buffer and can save LinkedIn and YouTube as drafts to post by hand\./);
  }
  assert.match((await add({ text: 'hi' })).res.body.error.message, /^Say which channel/);
  assert.match((await add({ channel: 'pinterest', text: 'hi' })).res.body.error.message, /^StarCaster cannot send PINTEREST posts; /);
  assert.deepEqual(created, []);
}));

test('post.add: a LinkedIn post is saved as a DRAFT with its own length limit', withAdd(ADD_ON, savedOk, async ({ created }) => {
  const { res } = await add({ channel: 'LinkedIn', text: 'Launch day' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.channel, 'linkedin');
  assert.equal(res.body.data.status, 'draft');
  assert.equal(created[0][0].status, 'draft');
  const long = await add({ channel: 'linkedin', text: 'a'.repeat(3001) });
  assert.equal(long.res.status, 400);
  assert.match(long.res.body.error.message, /3000 characters/);
  assert.equal(created.length, 1);
}));

const VIDEOS = [
  { id: 11, asset_name: 'Launch Reel', asset_type: 'Video', location: 'https://cdn.example/launch.mp4' },
  { id: 12, asset_name: 'Teaser', asset_type: 'Video', location: 'https://cdn.example/teaser.mp4' },
  { id: 13, asset_name: 'Teaser', asset_type: 'Video', location: 'https://cdn.example/teaser2.mp4' },
  { id: 14, asset_name: 'Logo', asset_type: 'Image', location: 'https://cdn.example/logo.png' },
];
function withVideos(rows, fn) {
  return withAdd(ADD_ON, savedOk, async (ctx) => {
    const saved = route.deps.assets;
    route.deps.assets = () => ({ ...require('../../lib/assetsStore'), listAssets: async () => (rows ? { ok: true, data: rows } : { ok: false, status: 500, error: 'raw' }) });
    try { await fn(ctx); } finally { route.deps.assets = saved; }
  });
}

test('post.add: a YouTube post names a video the project holds (by name or id) and is a DRAFT', withVideos(VIDEOS, async ({ created }) => {
  let r = await add({ channel: 'youtube', text: 'Watch', video: 'launch reel' });
  assert.equal(r.res.status, 201);
  assert.equal(created[0][0].status, 'draft');
  assert.equal(created[0][0].imageUrl, 'https://cdn.example/launch.mp4');
  assert.equal(created[0][0].imageAlt, 'Launch Reel');
  r = await add({ channel: 'youtube', text: 'Watch', video: '12' });
  assert.equal(r.res.status, 201);
  assert.equal(created[1][0].imageUrl, 'https://cdn.example/teaser.mp4');
}));

test('post.add: a YouTube post with no video, an unknown one, an image, or an ambiguous name saves nothing', withVideos(VIDEOS, async ({ created }) => {
  assert.equal((await add({ channel: 'youtube', text: 'Watch' })).res.body.error.code, 'VIDEO_REQUIRED');
  assert.equal((await add({ channel: 'youtube', text: 'Watch', video: 'nope' })).res.body.error.code, 'NO_SUCH_VIDEO');
  assert.equal((await add({ channel: 'youtube', text: 'Watch', video: 'Logo' })).res.body.error.code, 'NO_SUCH_VIDEO');
  const amb = await add({ channel: 'youtube', text: 'Watch', video: 'teaser' });
  assert.equal(amb.res.status, 409);
  assert.match(amb.res.body.error.message, /12, 13/);
  assert.deepEqual(created, []);
}));

test('post.add: videos that cannot be read is an error, not "no such video"', withVideos(null, async ({ created }) => {
  const { res } = await add({ channel: 'youtube', text: 'Watch', video: '11' });
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, 'VIDEOS_UNREADABLE');
  assert.deepEqual(created, []);
}));

test('post.add: a database refusal is an error, never a post, and leaks nothing', withAdd(ADD_ON, async () => ({ ok: false, status: 409, error: 'PostgREST duplicate key secret detail' }), async ({ logged }) => {
  const { res } = await add({ channel: 'x', text: 'hi' });
  assert.equal(res.status, 502);
  assert.equal(res.body.ok, false);
  assert.equal(res.body.data, undefined);
  assert.doesNotMatch(JSON.stringify(res.body), /PostgREST|secret detail/);
  assert.equal(logged.at(-1).meta.outcome, 'refused');
}));

test('the screen and the door share one set of post rules; a draft is not sent', () => {
  const engage = fs.readFileSync(path.join(__dirname, '../../routes/engage.js'), 'utf8');
  assert.match(engage, /require\('..\/lib\/socialPostRules'\)/);
  assert.doesNotMatch(engage, /const maxLengths = \{/);
  const store = fs.readFileSync(path.join(__dirname, '../../lib/promoteSocialStore.js'), 'utf8');
  assert.match(store, /async function listDuePosts[\s\S]*?'scheduled'/);
});

// ---- SC-1010: create a campaign, put draft posts in it ---------------------------
const CAMP_ON = { ...ALL, PHOEBE_DOOR_ALLOWED: 'project.campaign.create,project.campaign.posts.add' };
function withCamp(env, over, fn) {
  return withDoor(env, async (ctx) => {
    const saved = { ...route.deps };
    ctx.made = []; ctx.moved = [];
    const posts = {
      p_draft: { id: 'p_draft', channel: 'x', status: 'draft', campaignId: '' },
      p_draft2: { id: 'p_draft2', channel: 'x', status: 'draft', campaignId: '' },
      p_sched: { id: 'p_sched', channel: 'x', status: 'scheduled', campaignId: '' },
    };
    route.deps.campaigns = () => ({
      rowToCampaign: require('../../lib/store').rowToCampaign,
      createCampaign: async (c, scope) => { ctx.made.push([c, scope]); return { ok: true, status: 201, data: [{ id: c.id, name: c.name, subject: c.subject, content: c.content, status: c.status, segment_id: c.segmentId, created_at: 'cr' }] }; },
      listCampaigns: async () => ({ ok: true, status: 200, data: [{ id: 'c1', name: 'Launch' }] }),
    });
    route.deps.posts = () => ({
      getPost: async (id) => posts[id] || null,
      updatePost: async (id, patch, scope) => { ctx.moved.push([id, patch, scope]); return { ...posts[id], ...patch }; },
    });
    Object.assign(route.deps, over);
    try { await fn(ctx); } finally { Object.assign(route.deps, saved); }
  });
}
const mk = (body) => call('Bearer k-secret', 'POST', `${P}/campaigns`, body);
const put = (body, id = 'c1') => call('Bearer k-secret', 'POST', `${P}/campaigns/${id}/posts`, body);

test('campaign abilities are 403 naming themselves while off, and change nothing', withCamp({ ...ALL, PHOEBE_DOOR_ALLOWED: 'project.post.add' }, {}, async ({ made, moved }) => {
  let { res } = await mk({ name: 'x' });
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /project\.campaign\.create/);
  ({ res } = await put({ postIds: ['p_draft'] }));
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /project\.campaign\.posts\.add/);
  assert.deepEqual([made, moved], [[], []]);
}));

test('campaign.create makes a DRAFT with no segment, answers it, records phoebe', withCamp(CAMP_ON, {}, async ({ made, logged }) => {
  const { res } = await mk({ name: '  Solutions article ', description: 'Dane of Earth' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.name, 'Solutions article');
  assert.equal(res.body.data.status, 'draft');
  assert.equal(made[0][0].segmentId, null);
  assert.equal(made[0][0].subject, 'Solutions article');
  assert.equal(JSON.parse(made[0][0].content).builder, 'campaign-v1');
  assert.deepEqual(made[0][1], { projectId: 'p1', userId: 'u1' });
  assert.equal(logged.at(-1).actor, 'phoebe');
}));

test('campaign.create with no name is 400 with the screen\'s own message', withCamp(CAMP_ON, {}, async ({ made }) => {
  const { validate } = require('../../lib/validate');
  const { CAMPAIGN_CREATE_SCHEMA } = require('../../lib/campaignRules');
  const screen = validate(CAMPAIGN_CREATE_SCHEMA, { name: '', subject: '', content: '{}' }).errors[0];
  const { res } = await mk({ description: 'x' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.message, screen);
  assert.deepEqual(made, []);
}));

test('campaign.create: a database refusal is 502 and leaks nothing', withCamp(CAMP_ON, { campaigns: () => ({ rowToCampaign: () => ({}), createCampaign: async () => ({ ok: false, status: 409, error: 'PostgREST secret detail' }) }) }, async () => {
  const { res } = await mk({ name: 'x' });
  assert.equal(res.status, 502);
  assert.doesNotMatch(JSON.stringify(res.body), /PostgREST|secret detail/);
}));

test('posts.add puts draft posts in the campaign and reads each back', withCamp(CAMP_ON, {}, async ({ moved, logged }) => {
  const { res } = await put({ postIds: ['p_draft', 'p_draft2'] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.map((p) => [p.id, p.campaignId]), [['p_draft', 'c1'], ['p_draft2', 'c1']]);
  assert.deepEqual(moved.map((m) => m[1]), [{ campaignId: 'c1' }, { campaignId: 'c1' }]);
  assert.equal(logged.at(-1).meta.outcome, 'allowed');
}));

test('posts.add refuses a scheduled post by id and changes NOTHING', withCamp(CAMP_ON, {}, async ({ moved }) => {
  const { res } = await put({ postIds: ['p_draft', 'p_sched'] });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /p_sched is scheduled/);
  assert.deepEqual(moved, []);
}));

test('posts.add refuses a post from another project (not found in scope) by id', withCamp(CAMP_ON, {}, async ({ moved }) => {
  const { res } = await put({ postIds: ['p_other'] });
  assert.equal(res.status, 404);
  assert.match(res.body.error.message, /p_other is not in this project/);
  assert.deepEqual(moved, []);
}));

test('posts.add: a campaign not in this project is 404; a bad body is 400', withCamp(CAMP_ON, {}, async ({ moved }) => {
  assert.equal((await put({ postIds: ['p_draft'] }, 'c9')).res.status, 404);
  assert.equal((await put({})).res.status, 400);
  assert.equal((await put({ postIds: ['p_draft', 'p_draft'] })).res.status, 400);
  assert.deepEqual(moved, []);
}));

test('posts.add: an unconfirmed read-back is an error, not success', withCamp(CAMP_ON, { posts: () => ({ getPost: async () => ({ id: 'p_draft', status: 'draft' }), updatePost: async () => ({ id: 'p_draft', status: 'draft', campaignId: '' }) }) }, async () => {
  const { res } = await put({ postIds: ['p_draft'] });
  assert.equal(res.status, 502);
}));

test('the screen and the door share one campaign schema', () => {
  const contacts = fs.readFileSync(path.join(__dirname, '../../routes/contacts.js'), 'utf8');
  assert.match(contacts, /require\('..\/lib\/campaignRules'\)/);
  assert.doesNotMatch(contacts, /const CAMPAIGN_CREATE_SCHEMA = \{/);
});

// ---- SC-1012: give a campaign's posts their times --------------------------------
const SCHED_ON = { ...ALL, PHOEBE_DOOR_ALLOWED: 'project.campaign.schedule' };
function withSched(env, over, fn) {
  return withDoor(env, async (ctx) => {
    const saved = { ...route.deps };
    ctx.moved = [];
    const base = route.deps.projects();
    route.deps.projects = () => ({ ...base, listProjectsForUser: async () => (ctx.failSecond && (ctx.reads = (ctx.reads || 0) + 1) > 1 ? ctx.listResult : null) || ctx.listResult2 || { ok: true, data: [{ id: 'p1', name: 'Strands Movie', timezone: ctx.tz === undefined ? 'America/Denver' : ctx.tz }] } });
    const posts = {
      p_a: { id: 'p_a', channel: 'x', status: 'draft', campaignId: 'c1', scheduledFor: '' },
      p_b: { id: 'p_b', channel: 'x', status: 'draft', campaignId: 'c1', scheduledFor: '' },
      p_sched: { id: 'p_sched', channel: 'x', status: 'scheduled', campaignId: 'c1', scheduledFor: '2099-01-01T16:00:00.000Z' },
      p_sent: { id: 'p_sent', channel: 'x', status: 'published', campaignId: 'c1', scheduledFor: '' },
      p_out: { id: 'p_out', channel: 'x', status: 'draft', campaignId: 'c2', scheduledFor: '' },
    };
    route.deps.campaigns = () => ({ listCampaigns: async () => ({ ok: true, status: 200, data: [{ id: 'c1' }, { id: 'c2' }] }) });
    route.deps.posts = () => ({
      getPost: async (id) => posts[id] || null,
      updatePost: async (id, patch, scope) => { ctx.moved.push([id, patch, scope]); return { ...posts[id], ...patch }; },
    });
    Object.assign(route.deps, over);
    try { await fn(ctx); } finally { Object.assign(route.deps, saved); }
  });
}
const sched = (body, id = 'c1') => call('Bearer k-secret', 'POST', `${P}/campaigns/${id}/schedule`, body);

test('campaign.schedule is 403 naming itself while off, and changes nothing', withSched({ ...ALL, PHOEBE_DOOR_ALLOWED: 'project.campaign.posts.add' }, {}, async ({ moved }) => {
  const { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }] });
  assert.equal(res.status, 403);
  assert.match(res.body.error.message, /project\.campaign\.schedule/);
  assert.deepEqual(moved, []);
}));

test('a 9:00 AM Mountain time is stored as 16:00 UTC and answered both ways', withSched(SCHED_ON, {}, async ({ moved, logged }) => {
  const { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id: 'p_b', at: '2099-12-22T09:00' }] });
  assert.equal(res.status, 200);
  assert.deepEqual(moved.map((m) => m[1]), [
    { status: 'scheduled', scheduledFor: '2099-12-21T16:00:00.000Z', error: '' },
    { status: 'scheduled', scheduledFor: '2099-12-22T16:00:00.000Z', error: '' },
  ]);
  assert.deepEqual(res.body.data[0], { id: 'p_a', channel: 'x', status: 'scheduled', scheduledFor: '2099-12-21T16:00:00.000Z', at: '2099-12-21 09:00', timezone: 'America/Denver' });
  assert.equal(logged.at(-1).actor, 'phoebe');
  assert.equal(logged.at(-1).meta.outcome, 'allowed');
}));

test('a past time or a daylight-saving-gap time is refused by post id, and NOTHING changes', withSched(SCHED_ON, {}, async ({ moved }) => {
  let { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id: 'p_b', at: '2020-01-01 09:00' }] });
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /Post p_b.*in the past/);
  ({ res } = await sched({ posts: [{ id: 'p_a', at: '2099-03-08 02:30' }] }));
  assert.equal(res.status, 400);
  assert.match(res.body.error.message, /Post p_a.*does not exist/);
  ({ res } = await sched({ posts: [{ id: 'p_a', at: 'tomorrow morning' }] }));
  assert.equal(res.status, 400);
  assert.deepEqual(moved, []);
}));

test('a LinkedIn or YouTube post takes no time: refused by id, and NOTHING changes (even for the others)', withSched(SCHED_ON, {
  posts: () => ({
    getPost: async (id) => ({ p_a: { id: 'p_a', channel: 'x', status: 'draft', campaignId: 'c1' }, p_li: { id: 'p_li', channel: 'linkedin', status: 'draft', campaignId: 'c1' }, p_yt: { id: 'p_yt', channel: 'youtube', status: 'draft', campaignId: 'c1' } })[id] || null,
    updatePost: async () => { throw new Error('must not be called'); },
  }),
}, async ({ moved }) => {
  for (const id of ['p_li', 'p_yt']) {
    const { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id, at: '2099-12-21 09:00' }] });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'CHANNEL_DRAFT_ONLY');
    assert.match(res.body.error.message, new RegExp(`Post ${id} `));
  }
  assert.deepEqual(moved, []);
}));

test('at: null takes a scheduled post back to a draft with no time', withSched(SCHED_ON, {}, async ({ moved }) => {
  const { res } = await sched({ posts: [{ id: 'p_sched', at: null }] });
  assert.equal(res.status, 200);
  assert.deepEqual(moved[0][1], { status: 'draft', scheduledFor: '', error: '' });
  assert.equal(res.body.data[0].status, 'draft');
  assert.equal(res.body.data[0].scheduledFor, '');
}));

test('a post outside the campaign, in another project, or already sent is refused and nothing changes', withSched(SCHED_ON, {}, async ({ moved }) => {
  let { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id: 'p_out', at: '2099-12-21 09:00' }] });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /p_out is not in this campaign/);
  ({ res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id: 'p_sent', at: '2099-12-21 09:00' }] }));
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /p_sent is published/);
  ({ res } = await sched({ posts: [{ id: 'p_zzz', at: '2099-12-21 09:00' }] }));
  assert.equal(res.status, 404);
  assert.deepEqual(moved, []);
}));

test('schedule: bad body, repeated post and unknown campaign are refused', withSched(SCHED_ON, {}, async ({ moved }) => {
  assert.equal((await sched({})).res.status, 400);
  assert.equal((await sched({ posts: [{ at: '2099-12-21 09:00' }] })).res.status, 400);
  assert.equal((await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id: 'p_a', at: '2099-12-22 09:00' }] })).res.status, 400);
  assert.equal((await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }] }, 'c9')).res.status, 404);
  assert.deepEqual(moved, []);
}));

test('schedule: an unconfirmed read-back is an error, not success', withSched(SCHED_ON, { posts: () => ({ getPost: async () => ({ id: 'p_a', status: 'draft', campaignId: 'c1' }), updatePost: async () => ({ id: 'p_a', status: 'draft', campaignId: 'c1', scheduledFor: '' }) }) }, async () => {
  const { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }] });
  assert.equal(res.status, 502);
}));

test('schedule: a timezone that cannot be read refuses and changes nothing', withSched(SCHED_ON, {}, async (ctx) => {
  const body = { posts: [{ id: 'p_a', at: '2099-12-21 09:00' }] };
  ctx.failSecond = true; ctx.listResult = { ok: false, status: 500, error: 'db down' };
  assert.equal((await sched(body)).res.status, 502);
  ctx.failSecond = false; ctx.listResult = null; ctx.tz = '';
  const blank = await sched(body);
  assert.equal(blank.res.status, 502);
  assert.match(blank.res.body.error.message, /timezone could not be read/);
  ctx.tz = 'Mars/Olympus';
  const bad = await sched(body);
  assert.equal(bad.res.status, 502);
  assert.match(bad.res.body.error.message, /Mars\/Olympus/);
  assert.deepEqual(ctx.moved, []);
}));

test('schedule: a rescheduled post has its old error cleared', withSched(SCHED_ON, {}, async ({ moved }) => {
  await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }] });
  assert.equal(moved[0][1].error, '');
}));

// ---- SC-1061: a refused save throws; the door still names what already changed ----
function refusingSecond(posts) {
  let n = 0;
  return () => ({
    getPost: async (id) => posts[id] || null,
    updatePost: async (id, patch) => {
      n += 1;
      if (n === 2) { const e = new Error('The post was not saved'); e.name = 'StoreWriteError'; throw e; }
      return { ...posts[id], ...patch };
    },
  });
}

test('posts.add: a refused write on the second of three answers 502, names the first, and leaves an audit line', withCamp(CAMP_ON, {
  posts: refusingSecond({
    a: { id: 'a', channel: 'x', status: 'draft', campaignId: '' },
    b: { id: 'b', channel: 'x', status: 'draft', campaignId: '' },
    c: { id: 'c', channel: 'x', status: 'draft', campaignId: '' },
  }),
}, async ({ logged }) => {
  const { res } = await put({ postIds: ['a', 'b', 'c'] });
  assert.equal(res.status, 502);
  assert.match(res.body.error.message, /Post b could not be put in the campaign \(already moved: a\)/);
  assert.ok(logged.length > 0, 'the refusal left no audit line');
}));

test('campaign.schedule: a refused write on the second post answers 502 and names the first', withSched(SCHED_ON, {
  posts: refusingSecond({
    p_a: { id: 'p_a', channel: 'x', status: 'draft', campaignId: 'c1', scheduledFor: '' },
    p_b: { id: 'p_b', channel: 'x', status: 'draft', campaignId: 'c1', scheduledFor: '' },
  }),
}, async ({ logged }) => {
  const { res } = await sched({ posts: [{ id: 'p_a', at: '2099-12-21 09:00' }, { id: 'p_b', at: '2099-12-21 10:00' }] });
  assert.equal(res.status, 502);
  assert.match(res.body.error.message, /Post p_b could not be scheduled \(already changed: p_a\)/);
  assert.ok(logged.length > 0, 'the refusal left no audit line');
}));

// ── SC-1135: project.activity.add ───────────────────────────────────────────
// The REAL activity store runs against a fake database built from the setup
// SQL, so the assertions read the tables, not the handler's answer.

const ACT_ON = { ...ALL, PHOEBE_DOOR_ALLOWED: 'project.activity.add' };

function withActivity(env, fn) {
  return withDoor(env, async (ctx) => {
    const { parseSchemaText, createFakeDb } = require('./sqlSchemaFake.js');
    const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'SQL', 'activity_items_setup.sql'), 'utf8');
    const db = createFakeDb(parseSchemaText(sql));
    const paths = ['../../lib/supabase.js', '../../lib/projectScope.js', '../../lib/activityItemsStore.js'].map((p) => require.resolve(p));
    const saved = paths.map((p) => require.cache[p]);
    require.cache[paths[0]] = {
      id: paths[0], filename: paths[0], loaded: true,
      exports: {
        isConfigured: () => true,
        tableConfig: () => ({ activityItems: 'activity_items', activityTags: 'activity_tags', activityItemTags: 'activity_item_tags' }),
        sbQuery: db.sbQuery,
      },
    };
    delete require.cache[paths[1]];
    delete require.cache[paths[2]];
    const store = require('../../lib/activityItemsStore.js');
    route.deps.activity = () => store;
    try {
      await fn({ ...ctx, items: () => db.data.get('activity_items'), tags: () => db.data.get('activity_tags'), pairs: () => db.data.get('activity_item_tags') });
    } finally {
      paths.forEach((p, i) => { if (saved[i]) require.cache[p] = saved[i]; else delete require.cache[p]; });
    }
  });
}
const addActivity = (body) => call('Bearer k-secret', 'POST', '/api/phoebe/projects/p1/activity', body);
const THREE = () => ({ items: [
  { kind: 'video', url: 'https://youtube.com/watch?v=1', title: 'One', source: 'youtube', channelName: 'Chan', tags: ['Prospects'] },
  { kind: 'site', url: 'https://example.com/two', title: 'Two', source: 'chrome:a' },
  { kind: 'bookmark', url: 'https://example.com/three', title: 'Three', source: 'bookmarks', tags: ['prospects', 'Later'] },
] });

test('activity.add is 403 naming itself while off, and writes nothing', withActivity({ ...ALL, PHOEBE_DOOR_ALLOWED: 'projects.read' }, async ({ items }) => {
  const { res } = await addActivity(THREE());
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error.message, /project\.activity\.add/);
  assert.equal(items().length, 0);
}));

test('activity.add: three items land as three rows; the same batch again leaves three', withActivity(ACT_ON, async ({ items, tags, pairs, logged }) => {
  const first = await addActivity(THREE());
  assert.equal(first.res.statusCode, 200, JSON.stringify(first.res.body));
  assert.equal(first.res.body.data.added, 3);
  assert.equal(items().length, 3);
  assert.ok(items().every((r) => r.project_id === 'p1' && r.owner_user_id === 'u1'));
  assert.deepEqual(tags().map((t) => t.tag).sort(), ['Later', 'Prospects']);
  assert.equal(pairs().length, 3);
  const again = await addActivity(THREE());
  assert.equal(again.res.statusCode, 200);
  assert.equal(again.res.body.data.added, 0);
  assert.equal(again.res.body.data.updated + again.res.body.data.unchanged, 3);
  assert.equal(items().length, 3);
  assert.equal(pairs().length, 3);
  assert.equal(logged.at(-1).actor, 'phoebe');
}));

test('activity.add: a batch over the limit is refused naming the limit, and writes nothing', withActivity(ACT_ON, async ({ items }) => {
  const store = route.deps.activity();
  const big = { items: Array.from({ length: store.MAX_BATCH + 1 }, (_, i) => ({ kind: 'site', url: `https://example.com/${i}` })) };
  const { res } = await addActivity(big);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error.message, new RegExp(`at most ${store.MAX_BATCH}`));
  assert.equal(items().length, 0);
}));

test('activity.add: an item with no URL is refused by name; the rest still land', withActivity(ACT_ON, async ({ items }) => {
  const body = THREE();
  body.items[1] = { kind: 'site', title: 'No address' };
  const { res } = await addActivity(body);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.added, 2);
  assert.equal(res.body.data.refused.length, 1);
  assert.equal(res.body.data.refused[0].index, 1);
  assert.match(res.body.data.refused[0].reason, /no URL/);
  assert.equal(items().length, 2);
}));

test('activity.add: a bad tag name or no items is 400 and writes nothing', withActivity(ACT_ON, async ({ items, tags }) => {
  const bad = THREE();
  bad.items[0].tags = ['x'.repeat(200)];
  assert.equal((await addActivity(bad)).res.statusCode, 400);
  assert.equal((await addActivity({ items: [] })).res.statusCode, 400);
  assert.equal((await addActivity({})).res.statusCode, 400);
  assert.equal(items().length, 0);
  assert.equal(tags().length, 0);
}));

test('activity.add: tags never land on an item the store refused', withActivity(ACT_ON, async ({ items, pairs }) => {
  const first = await addActivity({ items: [{ kind: 'site', url: 'https://example.com/a' }] });
  assert.equal(first.res.statusCode, 200);
  const { res } = await addActivity({ items: [{ kind: 'tweet', url: 'https://example.com/a', tags: ['Prospects'] }] });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.refused.length, 1);
  assert.equal(res.body.data.tagsAdded, 0);
  assert.equal(pairs().length, 0);
  assert.equal(items().length, 1);
}));

test('activity.add: a uuid-shaped tag name or too many distinct tags is 400 and writes nothing', withActivity(ACT_ON, async ({ items, tags }) => {
  const uuid = await addActivity({ items: [{ kind: 'site', url: 'https://example.com/a', tags: ['3f2b8c1e-1a2b-4c3d-8e4f-123456789abc'] }] });
  assert.equal(uuid.res.statusCode, 400);
  assert.equal(uuid.res.body.error.code, 'TAGS_INVALID');
  const many = { items: [{ kind: 'site', url: 'https://example.com/a', tags: Array.from({ length: route.deps.activity().MAX_TAG_REFS + 1 }, (_, i) => `t${i}`) }] };
  const res = (await addActivity(many)).res;
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, 'TOO_MANY_TAGS');
  assert.equal(items().length, 0);
  assert.equal(tags().length, 0);
}));

test('activity.add: a part-saved batch says so, and raw database text never reaches Phoebe', withActivity(ACT_ON, async () => {
  const real = route.deps.activity();
  const fail = (result) => { route.deps.activity = () => ({ ...real, addItems: async () => result }); };
  try {
    fail({ ok: false, status: 502, error: 'timeout (100 of 150 items had been added before it stopped; sending the same batch again is safe.)' });
    let { res } = await addActivity(THREE());
    assert.equal(res.statusCode, 502);
    assert.match(res.body.error.message, /100 of 150 items had been added/);
    assert.match(res.body.error.message, /safe/);
    fail({ ok: false, status: 400, error: 'new row violates check constraint "activity_items_kind_check"' });
    ({ res } = await addActivity(THREE()));
    assert.equal(res.statusCode, 502);
    assert.doesNotMatch(res.body.error.message, /constraint/);
    fail({ ok: false, status: 400, error: 'Add at most 200 items at a time; this was 201.' });
    ({ res } = await addActivity(THREE()));
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error.message, /at most 200/);
  } finally { route.deps.activity = () => real; }
}));
