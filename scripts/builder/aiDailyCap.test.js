'use strict';

/**
 * Spending limits on the AI and video routes (SC-1068):
 *  - the per-project daily cap refuses the call after the cap, once per day on the bus;
 *  - the door returns that refusal and asks no provider;
 *  - the Messaging suggestion routes have their own per-caller limit;
 *  - video generation is for platform owners/admins and has a maximum length.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

let videoJobs = 0;
stub('lib/observeStore.js', { logUsage: async () => {} });
stub('lib/vendor/fal.js', { generateVideo: async () => { videoJobs++; return { jobId: 'job1' }; }, getLROStatus: async () => ({}), cancelLRO: async () => {} });
stub('lib/assetsStore.js', {
  listAssets: async () => ({ ok: true, data: [] }), createAsset: async () => ({ ok: false, error: 'stub' }),
  updateAsset: async () => ({ ok: true }), deleteAsset: async () => ({ ok: true }), getAssetById: async () => ({ ok: false, status: 404 }),
  rowToAsset: (r) => r,
});

const { createDailyCap, capFromEnv, DEFAULT_CAP, RECHECK_MS, UNREAD_RETRY_MS } = require('../../lib/aiDailyCap');
const { generate } = require('../../lib/aiClient');

const NOW = Date.parse('2026-12-16T15:00:00.000Z');
const SCOPE = { projectId: 'proj_a' };

function counter({ count = 0, env = {}, posts = [], now = { t: NOW }, reads = [] } = {}) {
  return createDailyCap({
    countToday: async (projectId, since, stopAt) => { reads.push({ projectId, since, stopAt }); return { ok: true, count }; },
    postBus: async (text) => { posts.push(text); },
    now: () => now.t,
    env,
    warn: () => {},
  });
}

test('the call after the cap is refused, naming the cap', async () => {
  const cap = counter({ count: 2, env: { AI_DAILY_CALLS_PER_PROJECT: '3' } });
  assert.equal((await cap.check(SCOPE, 'x')).allowed, true); // 3rd call
  const refused = await cap.check(SCOPE, 'x');              // 4th
  assert.equal(refused.allowed, false);
  assert.match(refused.error, /daily limit of 3 AI requests/);
});

test('the count is read from the start of the UTC day, and no further than the cap', async () => {
  const reads = [];
  const cap = counter({ reads, env: { AI_DAILY_CALLS_PER_PROJECT: '10' } });
  await cap.check(SCOPE, 'x');
  assert.deepEqual(reads, [{ projectId: 'proj_a', since: '2026-12-16T00:00:00.000Z', stopAt: 11 }]);
});

test('the bus hears once per project per day, and a new day starts clean', async () => {
  const posts = []; const now = { t: NOW };
  const cap = counter({ count: 5, posts, now, env: { AI_DAILY_CALLS_PER_PROJECT: '5' } });
  await cap.check(SCOPE, 'a'); await cap.check(SCOPE, 'b'); await cap.check(SCOPE, 'c');
  assert.equal(posts.length, 1);
  assert.match(posts[0], /proj_a/);
  now.t += 24 * 60 * 60 * 1000 + RECHECK_MS;
  assert.equal((await cap.check(SCOPE, 'd')).allowed, false); // the stub still counts 5 for "today"
  assert.equal(posts.length, 2);
});

test('calls with no project, a cap of 0 or off, are not limited', async () => {
  const cap = counter({ count: 9999, env: { AI_DAILY_CALLS_PER_PROJECT: '5' } });
  assert.equal((await cap.check({}, 'x')).allowed, true);
  assert.equal((await cap.check(null, 'x')).allowed, true);
  for (const off of ['0', 'off']) {
    assert.equal((await counter({ count: 9999, env: { AI_DAILY_CALLS_PER_PROJECT: off } }).check(SCOPE, 'x')).allowed, true);
  }
  assert.equal(capFromEnv({}), DEFAULT_CAP);
  assert.equal(capFromEnv({ AI_DAILY_CALLS_PER_PROJECT: 'banana' }), DEFAULT_CAP);
});

test('a count that cannot be read lets the call through (and does not block all work)', async () => {
  const cap = createDailyCap({ countToday: async () => ({ ok: false, error: 'down' }), now: () => NOW, env: {}, warn: () => {} });
  const r = await cap.check(SCOPE, 'x');
  assert.equal(r.allowed, true);
  assert.equal(r.unread, true);
});

test('an unreadable count still refuses once this copy knows it is at the cap, and retries after a short back-off', async () => {
  const now = { t: NOW }; let reads = 0; let ok = true;
  const cap = createDailyCap({
    countToday: async () => { reads++; return ok ? { ok: true, count: 1 } : { ok: false, error: 'down' }; },
    now: () => now.t, env: { AI_DAILY_CALLS_PER_PROJECT: '2' }, warn: () => {},
  });
  assert.equal((await cap.check(SCOPE, 'x')).allowed, true); // base 1, local 1
  now.t += RECHECK_MS; ok = false;
  assert.equal((await cap.check(SCOPE, 'x')).allowed, false); // unreadable, but 1+1 >= 2
  const before = reads;
  for (let i = 0; i < 5; i++) await cap.check(SCOPE, 'x');
  assert.equal(reads, before, 'no new count query on every call during the back-off');
  now.t += UNREAD_RETRY_MS; ok = true;
  await cap.check(SCOPE, 'x');
  assert.equal(reads, before + 1);
});

test('a burst arriving during the once-a-minute read cannot all get through at cap - 1', async () => {
  let burstReads = 0;
  let release; const gate = new Promise((r) => { release = r; });
  const cap = createDailyCap({
    countToday: async () => { burstReads++; await gate; return { ok: true, count: 4 }; },
    now: () => NOW, env: { AI_DAILY_CALLS_PER_PROJECT: '5' }, warn: () => {},
  });
  const calls = Array.from({ length: 6 }, () => cap.check(SCOPE, 'x'));
  release();
  const results = await Promise.all(calls);
  assert.equal(results.filter((r) => r.allowed).length, 1);
  assert.equal(burstReads, 1, 'the burst shares one read');
});

test('the door refuses a capped project without asking any provider', async () => {
  let asked = 0;
  const out = await generate(
    { feature: 'messaging_content_suggestions', messages: 'hi', scope: SCOPE },
    {
      dailyCap: async () => ({ allowed: false, error: 'This project has reached its daily limit of 5 AI requests.' }),
      fetchImpl: async () => { asked++; throw new Error('should not be asked'); },
      order: async () => ({ providers: [], ignored: [] }),
    }
  );
  assert.equal(out.ok, false);
  assert.equal(out.code, 'daily_cap');
  assert.equal(out.status, 429);
  assert.match(out.error, /daily limit of 5/);
  assert.equal(asked, 0);
});

// ── Routes ────────────────────────────────────────────────────────────────

function fakeRes() {
  return { statusCode: 200, body: '', headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b || ''; } };
}
function fakeReq(user, body, ip = '10.0.0.1') {
  return { method: 'POST', url: '/', headers: { host: 'x' }, socket: { remoteAddress: ip }, authUser: user, body, projectContext: { project: { id: 'proj_a' }, projects: [{ id: 'proj_a' }] } };
}
const assets = require('../../routes/assets');

test('video generation: a plain account is refused and no job is started', async () => {
  videoJobs = 0;
  const res = fakeRes();
  await assets.handle(fakeReq({ id: 'u1', role: 'user' }, { prompt: 'a cat', duration: 4 }), res, '/api/assets/generate', 'POST');
  assert.equal(res.statusCode, 403);
  assert.equal(videoJobs, 0);
});

test('video generation: a site admin session is refused even with the admin role', async () => {
  videoJobs = 0;
  const res = fakeRes();
  await assets.handle(fakeReq({ id: 'u1', role: 'admin', isProjectAdmin: true }, { prompt: 'a cat' }), res, '/api/assets/generate', 'POST');
  assert.equal(res.statusCode, 403);
  assert.equal(videoJobs, 0);
});

test('video generation: a duration above the maximum is refused before any job starts', async () => {
  videoJobs = 0;
  const res = fakeRes();
  await assets.handle(fakeReq({ id: 'u1', role: 'owner' }, { prompt: 'a cat', duration: 25 }), res, '/api/assets/generate', 'POST');
  assert.equal(res.statusCode, 400);
  assert.match(res.body, /DURATION_TOO_LONG/);
  assert.equal(videoJobs, 0);
});

test('video generation: an admin within the maximum starts one job', async () => {
  videoJobs = 0;
  const res = fakeRes();
  await assets.handle(fakeReq({ id: 'u1', role: 'admin' }, { prompt: 'a cat', duration: 24 }, '10.0.0.77'), res, '/api/assets/generate', 'POST');
  assert.equal(videoJobs, 1);
});

test('the messaging suggestion routes stop a caller who loops them', async () => {
  const messaging = require('../../routes/messaging');
  let last;
  for (let i = 0; i < 12; i++) {
    last = fakeRes();
    await messaging.handle(fakeReq({ id: 'u9', role: 'user' }, {}, '10.9.9.9'), last, '/api/messaging/content-suggestions', 'POST');
  }
  assert.equal(last.statusCode, 429);
});

// ── Review round 1 (SC-1068) ──────────────────────────────────────────────

test('the daily-cap refusal answers 429, not 500', () => {
  const { doorFailureStatus } = require('../../lib/aiDoorStatus');
  assert.equal(doorFailureStatus({ ok: false, code: 'daily_cap', status: 429 }), 429);
});

test('a team-chat notice that comes back { ok:false } is retried on the next refusal', async () => {
  const posts = [];
  const results = [{ ok: false, why: 'tracker down' }, { ok: true, why: '' }];
  const cap = createDailyCap({
    countToday: async () => ({ ok: true, count: 5 }),
    postBus: async (t) => { posts.push(t); return results.shift(); },
    now: () => NOW, env: { AI_DAILY_CALLS_PER_PROJECT: '5' }, warn: () => {},
  });
  await cap.check(SCOPE, 'a');
  await cap.check(SCOPE, 'a');
  await cap.check(SCOPE, 'a');
  assert.equal(posts.length, 2); // second try after the first one failed, then not again
});

test('video generation: a duration below 1 is refused', async () => {
  videoJobs = 0;
  const res = fakeRes();
  await assets.handle(fakeReq({ id: 'u1', role: 'owner' }, { prompt: 'a cat', duration: -5 }, '10.0.0.88'), res, '/api/assets/generate', 'POST');
  assert.equal(res.statusCode, 400);
  assert.equal(videoJobs, 0);
});
