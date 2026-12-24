'use strict';

// Word cloud "Search the web for related words" (SC-1150): the route's guards.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('stream');
const route = require('../../routes/wordCloudRelated');
const { ROUTE_MODULES } = require('../../routes/index');
const { LIMITS } = require('../../lib/rateLimiter');
const { groupForFeature } = require('../../lib/aiFeatureGroups');

const PATH = '/api/builder/word-cloud-related';
const ANSWER = { ok: true, text: '["junior tennis", "serve tips", "Tennis"]', searches: { ran: 2, billed: 2, queries: [], errors: [] } };

function call({ user = { id: 'u1' }, project = { id: 'p1' }, body = { words: ['tennis', 'coaching'], count: 5 }, generate, ip = `9.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, method = 'POST' } = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  req.socket = { remoteAddress: ip };
  req.method = method;
  req.url = PATH;
  req.authUser = user;
  req.projectContext = project ? { project, projects: [project] } : { project: null, projects: [] };
  const res = {
    statusCode: 0, body: '',
    writeHead(code) { this.statusCode = code; }, setHeader() {}, getHeader() {},
    end(chunk) { this.body += chunk || ''; },
  };
  const calls = [];
  const deps = { generate: async (args) => { calls.push(args); return generate ? generate(args) : ANSWER; } };
  return route.handle(req, res, PATH, method, deps).then((handled) => ({ handled, res, calls, json: res.body ? JSON.parse(res.body) : null }));
}

test('the route has its own module, tried before builder, with its own rate limit key and AI group', () => {
  const ids = ROUTE_MODULES.map((m) => m.manifest.id);
  assert.ok(ids.indexOf('word-cloud-related') >= 0 && ids.indexOf('word-cloud-related') < ids.indexOf('builder'));
  assert.ok(LIMITS['builder.wordCloudRelated'], 'add the key to lib/rateLimiter.js LIMITS');
  assert.ok(groupForFeature('word_cloud_related'), 'the feature name must be in lib/aiFeatureGroups.js');
});

test('a caller who is not signed in is refused and the AI is never called', async () => {
  const r = await call({ user: null });
  assert.equal(r.res.statusCode, 401);
  assert.equal(r.calls.length, 0);
});

test('a request with no active project is refused, so spend is never metered against nobody', async () => {
  const r = await call({ project: null });
  assert.equal(r.res.statusCode, 400);
  assert.equal(r.json.error.code, 'PROJECT_REQUIRED');
  assert.equal(r.calls.length, 0);
});

test('only POST, and no words means no search (and no bill)', async () => {
  assert.equal((await call({ method: 'GET' })).res.statusCode, 405);
  const none = await call({ body: { words: [] } });
  assert.equal(none.res.statusCode, 400);
  assert.equal(none.calls.length, 0);
});

test('the search goes through the AI door under the project, capped at 3 searches and 90 seconds', async () => {
  const r = await call();
  assert.equal(r.res.statusCode, 200);
  assert.deepEqual(r.json.data, { terms: ['junior tennis', 'serve tips'], searches: 2 }, 'a word already in the cloud is not offered');
  assert.equal(r.calls[0].feature, 'word_cloud_related');
  assert.equal(r.calls[0].scope.projectId, 'p1');
  assert.deepEqual(r.calls[0].webSearch, { maxUses: 3 });
  assert.equal(r.calls[0].timeoutMs, 90000);
  assert.deepEqual(JSON.parse(r.calls[0].messages), ['tennis', 'coaching']);
});

test('no search ran: the panel is told so and no word is suggested, whatever the model wrote', async () => {
  for (const searches of [{ ran: 0, billed: 0, queries: [], errors: [] }, undefined]) {
    const r = await call({ generate: () => ({ ok: true, text: '["made up"]', searches }) });
    assert.equal(r.res.statusCode, 502);
    assert.equal(r.json.error.code, 'SEARCH_NOT_RUN');
    assert.match(r.json.error.message, /web search did not work, so no words were suggested/);
    assert.equal(r.json.data, undefined);
  }
});

test('a door failure says so in plain words, with the status the door gives', async () => {
  const r = await call({ generate: () => ({ ok: false, code: 'no_answer', error: 'Anthropic did not answer: no answer within 90s' }) });
  assert.equal(r.res.statusCode, 504);
  assert.match(r.json.error.message, /took too long/);
  const bad = await call({ generate: () => ({ ok: true, text: 'nothing useful', searches: { ran: 1 } }) });
  assert.equal(bad.res.statusCode, 502);
});

test('the rate limit answers 429 once a client has spent its minute', async () => {
  const ip = '7.7.7.' + Math.floor(Math.random() * 200);
  let last;
  for (let i = 0; i < LIMITS['builder.wordCloudRelated'].max + 1; i += 1) last = await call({ ip });
  assert.equal(last.res.statusCode, 429);
  assert.equal(last.calls.length, 0);
});
