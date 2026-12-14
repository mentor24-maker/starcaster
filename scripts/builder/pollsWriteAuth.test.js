'use strict';

/**
 * SC-1021 — polls are one shared bank; only StarCaster admins may change it.
 *
 * Drives routes/polls.js with the store stubbed and counts store calls: a
 * refused write must reach the store not at all.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const calls = [];

function loadRoute() {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/polls') || key.includes('/lib/pollsStore')) delete require.cache[key];
  }
  const store = require(`${ROOT}lib/pollsStore`);
  for (const name of ['listPolls', 'listWyrQuestionPolls', 'createPoll', 'updatePoll', 'deletePoll', 'importPollRows']) {
    store[name] = async (...args) => { calls.push(name); return name.startsWith('list') ? [] : { ok: true, ...(args[0] || {}) }; };
  }
  return require(`${ROOT}routes/polls`);
}

async function call(route, { method, url, user, body = {} }) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url, headers: { 'content-type': 'application/json' }, authUser: user });
  const out = { status: 0, body: '' };
  const res = {
    statusCode: 200,
    setHeader() {}, getHeader() {}, removeHeader() {},
    writeHead(status) { this.statusCode = status; return this; },
    write(c) { out.body += String(c); return true; },
    end(c) { if (c) out.body += String(c); out.status = this.statusCode; },
  };
  await route.handle(req, res, url, method);
  let json = null;
  try { json = JSON.parse(out.body); } catch { /* not JSON */ }
  return { status: out.status, code: json?.error?.code || null };
}

const WRITES = [
  { method: 'POST', url: '/api/polls', body: { question: 'q' } },
  { method: 'PATCH', url: '/api/polls/p1', body: { question: 'q' } },
  { method: 'DELETE', url: '/api/polls/p1' },
  { method: 'POST', url: '/api/polls/import', body: { rows: [{ question: 'q' }] } },
  { method: 'POST', url: '/api/polls/import/advanced', body: { rows: [{ a: 1 }] } },
];

const CLIENT_ADMIN = { id: 'a1', role: 'admin', isProjectAdmin: true };
const CLIENT_MEMBER = { id: 'u2', role: 'member' };
const STAFF = { id: 'u1', role: 'owner' };

test('a client admin, a plain member and an anonymous caller cannot write polls', async () => {
  const route = loadRoute();
  for (const user of [CLIENT_ADMIN, CLIENT_MEMBER, undefined]) {
    for (const w of WRITES) {
      calls.length = 0;
      const r = await call(route, { ...w, user });
      assert.equal(r.status, 403, `${w.method} ${w.url} as ${JSON.stringify(user)}: ${r.status}`);
      assert.equal(r.code, 'FORBIDDEN');
      assert.deepEqual(calls, [], `${w.method} ${w.url} reached the store`);
    }
  }
});

test('a StarCaster owner or admin can still write polls', async () => {
  const route = loadRoute();
  for (const user of [STAFF, { id: 'u3', role: 'Admin' }]) {
    calls.length = 0;
    const r = await call(route, { method: 'DELETE', url: '/api/polls/p1', user });
    assert.equal(r.status, 200);
    assert.deepEqual(calls, ['deletePoll']);
    const c = await call(route, { method: 'POST', url: '/api/polls', user, body: { question: 'q' } });
    assert.equal(c.status, 201);
  }
});

test('reads stay open to anyone', async () => {
  const route = loadRoute();
  for (const url of ['/api/polls', '/api/polls/wyr-questions']) {
    const r = await call(route, { method: 'GET', url, user: CLIENT_MEMBER });
    assert.equal(r.status, 200, url);
  }
});
