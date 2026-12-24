'use strict';

// Word cloud "Suggest weights with AI" (SC-1148): the route's guards.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('stream');
const route = require('../../routes/wordCloudWeights');
const { ROUTE_MODULES } = require('../../routes/index');
const { LIMITS } = require('../../lib/rateLimiter');

const PATH = '/api/builder/word-cloud-weights';

function call({ user = { id: 'u1' }, project = { id: 'p1' }, body = { words: ['a', 'b'] }, generate, ip = '9.9.9.9' } = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  req.socket = { remoteAddress: ip };
  req.method = 'POST';
  req.url = PATH;
  req.authUser = user;
  req.projectContext = project ? { project, projects: [project] } : { project: null, projects: [] };
  const res = {
    statusCode: 0, body: '',
    writeHead(code) { this.statusCode = code; }, setHeader() {}, getHeader() {},
    end(chunk) { this.body += chunk || ''; },
  };
  const calls = [];
  const deps = { generate: async (args) => { calls.push(args); return generate ? generate(args) : { ok: true, json: { weights: [3, 11] } }; } };
  return route.handle(req, res, PATH, 'POST', deps).then((handled) => ({ handled, res, calls, json: res.body ? JSON.parse(res.body) : null }));
}

test('the route has its own module, tried before builder, with its own rate limit key', () => {
  const ids = ROUTE_MODULES.map((m) => m.manifest.id);
  assert.ok(ids.indexOf('word-cloud-weights') >= 0 && ids.indexOf('word-cloud-weights') < ids.indexOf('builder'));
  assert.ok(LIMITS['builder.wordCloudWeights'], 'add the key to lib/rateLimiter.js LIMITS');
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

test('the call goes through the AI door under the project, and weights are cut to 1..10', async () => {
  const r = await call();
  assert.equal(r.res.statusCode, 200);
  assert.deepEqual(r.json.data, { weights: [3, 10] });
  assert.equal(r.json.weights, undefined, 'no second legacy copy of the weights');
  assert.equal(r.calls[0].feature, 'word_cloud_weights');
  assert.equal(r.calls[0].scope.projectId, 'p1');
});

test('an answer that misses a word is refused whole', async () => {
  const r = await call({ generate: () => ({ ok: true, json: { weights: [4] } }) });
  assert.equal(r.res.statusCode, 502);
  assert.equal(r.json.data, undefined);
});

test('the rate limit answers 429 once a client has spent its minute', async () => {
  const ip = '7.7.7.' + Math.floor(Math.random() * 200);
  let last;
  for (let i = 0; i < LIMITS['builder.wordCloudWeights'].max + 1; i += 1) last = await call({ ip });
  assert.equal(last.res.statusCode, 429);
  assert.equal(last.calls.length, 0);
});
