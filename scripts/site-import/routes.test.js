'use strict';

/**
 * routes/siteImport.js unit tests — the store is faked via require-cache
 * injection; requests/responses are minimal Node-shaped stubs. Pins the
 * auth/scoping behavior (project-scoped reads, 401 without a session) and
 * the cancel semantics the worker relies on (checkpoints.cancelRequested).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const storePath = require.resolve('../../lib/siteImportStore.js');
const routePath = require.resolve('../../routes/siteImport.js');

const JOB = {
  id: 'simp_1',
  projectId: 'proj_1',
  sourceUrl: 'https://x.test/',
  status: 'queued',
  checkpoints: { capture: { at: 'now' } },
  coverage: {},
  cost: {},
  error: '',
  finishedAt: null,
};

function loadRoute(overrides = {}) {
  const calls = [];
  let row = { checkpoints: { ...JOB.checkpoints, assets: { at: 'later' } } };
  const fakeStore = {
    createJob: async (input) => { calls.push(['createJob', input]); return { ok: true, status: 201, data: { ...JOB, ...input } }; },
    listJobs: async (projectId) => { calls.push(['listJobs', projectId]); return { ok: true, status: 200, data: [JOB] }; },
    getJob: async (id, projectId) => { calls.push(['getJob', id, projectId]); return { ok: true, status: 200, data: { ...JOB } }; },
    listAssets: async (jobId) => { calls.push(['listAssets', jobId]); return { ok: true, status: 200, data: [] }; },
    // The row as it is NOW. The worker has saved a stage since the request's
    // getJob copy (JOB) was read, so `assets` exists here and not in JOB.
    // updateJob replaces `checkpoints` whole, like the real store.
    updateJob: async (id, patch) => {
      calls.push(['updateJob', id, patch]);
      row = { ...row, ...patch };
      return { ok: true, status: 200, data: { ...JOB, ...row } };
    },
    mergeCheckpoints: async (id, change) => {
      const checkpoints = { ...row.checkpoints, ...(change(row.checkpoints) || {}) };
      calls.push(['updateJob', id, { checkpoints }]);
      row = { ...row, checkpoints };
      return { ok: true, status: 200, data: { ...JOB, ...row } };
    },
    ...overrides,
  };
  const original = require.cache[storePath];
  require.cache[storePath] = { id: storePath, filename: storePath, loaded: true, exports: fakeStore };
  delete require.cache[routePath];
  const route = require(routePath);
  if (original) require.cache[storePath] = original;
  else delete require.cache[storePath];
  delete require.cache[routePath];
  return { route, calls, current: () => row };
}

function makeReq({ authed = true, projectId = 'proj_1', body } = {}) {
  return {
    method: 'GET',
    url: '/',
    headers: { host: 'test.local' },
    socket: { remoteAddress: '127.0.0.1' },
    authUser: authed ? { id: 'user_1', role: 'owner' } : null,
    projectContext: projectId ? { project: { id: projectId }, projects: [{ id: projectId }] } : undefined,
    _parsedJsonBody: body ?? {},
  };
}

function makeRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[k] = v; },
    end(chunk) { this.body = String(chunk || ''); },
  };
  res.json = () => JSON.parse(res.body || '{}');
  return res;
}

test('401 without a session', async () => {
  const { route } = loadRoute();
  const res = makeRes();
  const handled = await route.handle(makeReq({ authed: false }), res, '/api/site-import/jobs', 'GET');
  assert.equal(handled, true);
  assert.equal(res.statusCode, 401);
});

test('POST /jobs requires an active project', async () => {
  const { route } = loadRoute();
  const res = makeRes();
  await route.handle(makeReq({ projectId: '' , body: { sourceUrl: 'https://a.test/' } }), res, '/api/site-import/jobs', 'POST');
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'PROJECT_REQUIRED');
});

test('POST /jobs rejects junk URLs, normalizes bare domains', async () => {
  const { route, calls } = loadRoute();
  const bad = makeRes();
  await route.handle(makeReq({ body: { sourceUrl: 'not a url at all' } }), bad, '/api/site-import/jobs', 'POST');
  assert.equal(bad.statusCode, 400);

  const good = makeRes();
  await route.handle(makeReq({ body: { sourceUrl: 'clientsite.com' } }), good, '/api/site-import/jobs', 'POST');
  assert.equal(good.statusCode, 201);
  const created = calls.find(([name]) => name === 'createJob');
  assert.equal(created[1].sourceUrl, 'https://clientsite.com/');
  assert.equal(created[1].projectId, 'proj_1');
});

test('job reads are project-scoped', async () => {
  const { route, calls } = loadRoute();
  const res = makeRes();
  await route.handle(makeReq(), res, '/api/site-import/jobs/simp_1', 'GET');
  assert.equal(res.statusCode, 200);
  const read = calls.find(([name]) => name === 'getJob');
  assert.deepEqual(read, ['getJob', 'simp_1', 'proj_1']);
});

test('cancel keeps a checkpoint the worker saved after the request read the job', async () => {
  const { route, current } = loadRoute();
  const res = makeRes();
  await route.handle(makeReq(), res, '/api/site-import/jobs/simp_1/cancel', 'POST');
  assert.equal(res.statusCode, 200);
  assert.equal(current().checkpoints.cancelRequested, true);
  // `capture` was there when the request read the job; `assets` was saved
  // since. Both must survive — writing back the request's own copy drops `assets`.
  assert.deepEqual(current().checkpoints.capture, { at: 'now' });
  assert.deepEqual(current().checkpoints.assets, { at: 'later' });
});

test('cancel on a finished job is a 409', async () => {
  const { route } = loadRoute({
    getJob: async () => ({ ok: true, status: 200, data: { ...JOB, status: 'complete', finishedAt: 'then' } }),
  });
  const res = makeRes();
  await route.handle(makeReq(), res, '/api/site-import/jobs/simp_1/cancel', 'POST');
  assert.equal(res.statusCode, 409);
});

test('unknown subpath 404s; foreign prefix is not handled', async () => {
  const { route } = loadRoute();
  const res = makeRes();
  await route.handle(makeReq(), res, '/api/site-import/nope', 'GET');
  assert.equal(res.statusCode, 404);
  const untouched = await route.handle(makeReq(), makeRes(), '/api/other', 'GET');
  assert.equal(untouched, false);
});

// --- Same site already in this project (task 86bcynqrt) -------------------

const WAVE_DONE = {
  ...JOB, id: 'simp_wave', sourceUrl: 'https://www.wavecenter.com/', status: 'complete',
  checkpoints: {}, createdAt: '2026-10-13T12:00:00Z', finishedAt: '2026-11-05T00:51:00Z',
};

function postJob(listed, body) {
  const { route, calls } = loadRoute({
    listJobs: async (projectId) => { calls.push(['listJobs', projectId]); return { ok: true, status: 200, data: listed }; },
  });
  const res = makeRes();
  return route.handle(makeReq({ body }), res, '/api/site-import/jobs', 'POST').then(() => ({ res, calls }));
}

test('POST /jobs: a site still waiting is refused with DUPLICATE_ACTIVE and no row is created', async () => {
  const waiting = { ...WAVE_DONE, status: 'queued', finishedAt: null, createdAt: '2026-11-02T12:00:00Z' };
  const { res, calls } = await postJob([waiting], { sourceUrl: 'wavecenter.com', confirmReimport: true });
  assert.equal(res.statusCode, 409);
  const err = res.json().error;
  assert.equal(err.code, 'DUPLICATE_ACTIVE');
  assert.match(err.message, /www\.wavecenter\.com is already being imported for this project \(waiting since Nov 2, 2026\)\. Nothing new was started\./);
  assert.equal(err.details[0].jobId, 'simp_wave');
  assert.equal(calls.some(([n]) => n === 'createJob'), false);
});

test('POST /jobs: a finished site is refused with DUPLICATE_COMPLETE unless confirmed', async () => {
  const { res, calls } = await postJob([WAVE_DONE], { sourceUrl: 'https://wavecenter.com' });
  assert.equal(res.statusCode, 409);
  const err = res.json().error;
  assert.equal(err.code, 'DUPLICATE_COMPLETE');
  assert.match(err.message, /www\.wavecenter\.com was already imported for this project on Nov 4, 2026\. Import it again\? Building from the new copy updates the pages that import made\. Sections you have edited are kept\./);
  assert.equal(calls.some(([n]) => n === 'createJob'), false);
});

test('POST /jobs: a confirmed re-import is created and records reimportOf', async () => {
  const { res, calls } = await postJob([WAVE_DONE], { sourceUrl: 'https://wavecenter.com', confirmReimport: true });
  assert.equal(res.statusCode, 201);
  const created = calls.find(([n]) => n === 'createJob');
  assert.deepEqual(created[1].checkpoints, { reimportOf: 'simp_wave' });
});

test('POST /jobs: an earlier failed or cancelled import does not block', async () => {
  const failed = { ...WAVE_DONE, status: 'failed' };
  const cancelling = { ...WAVE_DONE, id: 'simp_c', status: 'queued', finishedAt: null, checkpoints: { cancelRequested: true } };
  const { res, calls } = await postJob([failed, cancelling], { sourceUrl: 'wavecenter.com' });
  assert.equal(res.statusCode, 201);
  assert.equal(calls.find(([n]) => n === 'createJob')[1].checkpoints, undefined);
});

test('POST /jobs: the same site in another path is not a duplicate', async () => {
  const { res } = await postJob([WAVE_DONE], { sourceUrl: 'https://wavecenter.com/blog' });
  assert.equal(res.statusCode, 201);
});

test('POST /jobs: if the project\'s imports cannot be read, nothing is created', async () => {
  const { route, calls } = loadRoute({
    listJobs: async () => ({ ok: false, status: 503, error: 'down' }),
  });
  const res = makeRes();
  await route.handle(makeReq({ body: { sourceUrl: 'wavecenter.com' } }), res, '/api/site-import/jobs', 'POST');
  assert.equal(res.statusCode, 503);
  assert.equal(calls.some(([n]) => n === 'createJob'), false);
});

// ---- POST /jobs/:id/build (task 86bcz9wcx) --------------------------------

const CAPTURED_JOB = {
  ...JOB,
  status: 'complete',
  checkpoints: { normalize: { at: '2026-11-05T10:00:00.000Z', blobPath: 'https://blob/ir.json' } },
};

async function postBuild(job, body) {
  const { route, calls } = loadRoute({ getJob: async () => ({ ok: true, status: 200, data: structuredClone(job) }) });
  const res = makeRes();
  await route.handle(makeReq({ body }), res, '/api/site-import/jobs/simp_1/build', 'POST');
  return { res, calls };
}

test('POST /build: a preview is queued on the job for the worker, nothing else written', async () => {
  const { res, calls } = await postBuild(CAPTURED_JOB, { mode: 'preview' });
  assert.equal(res.statusCode, 202);
  const update = calls.find(([n]) => n === 'updateJob');
  assert.equal(update[2].checkpoints.build.status, 'queued');
  assert.equal(update[2].checkpoints.build.mode, 'preview');
  assert.equal(update[2].checkpoints.normalize.blobPath, 'https://blob/ir.json', 'other checkpoints kept');
  assert.deepEqual(Object.keys(update[2]), ['checkpoints']);
});

test('POST /build: build without a preview is refused and writes nothing', async () => {
  const { res, calls } = await postBuild(CAPTURED_JOB, { mode: 'apply' });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'PREVIEW_REQUIRED');
  assert.equal(calls.some(([n]) => n === 'updateJob'), false);
});

test('POST /build: build after a matching preview is queued with the theme choice', async () => {
  const { buildFingerprint } = require('../../lib/siteImportBuild.js');
  const job = {
    ...CAPTURED_JOB,
    checkpoints: { ...CAPTURED_JOB.checkpoints, buildPreview: { at: 'x', fingerprint: buildFingerprint(CAPTURED_JOB) } },
  };
  const { res, calls } = await postBuild(job, { mode: 'apply', noTheme: true });
  assert.equal(res.statusCode, 202);
  const build = calls.find(([n]) => n === 'updateJob')[2].checkpoints.build;
  assert.equal(build.mode, 'apply');
  assert.equal(build.noTheme, true);
});

test('POST /build: a job that has not finished copying is refused', async () => {
  const { res } = await postBuild({ ...JOB }, { mode: 'preview' });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, 'NOT_CAPTURED');
});
