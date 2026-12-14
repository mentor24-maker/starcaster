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

test('the list: two abilities, each with a plain sentence', () => {
  assert.deepEqual(door.ABILITIES.map((a) => a.id), ['projects.read', 'project.domain.set']);
  assert.ok(door.ABILITIES.every((a) => a.says.length > 10));
  assert.equal(door.allowedAbilities({}).size, 0);
  assert.deepEqual([...door.allowedAbilities({ PHOEBE_DOOR_ALLOWED: ' projects.read , ' })], ['projects.read']);
});

test('the exemption in routes/index.js covers the /api/phoebe/ prefix and nothing wider', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../routes/index.js'), 'utf8');
  assert.match(src, /const isPhoebeDoor = String\(pathname \|\| ''\)\.startsWith\('\/api\/phoebe\/'\);/);
  assert.equal((src.match(/&& !isPhoebeDoor/g) || []).length, 2);
});
