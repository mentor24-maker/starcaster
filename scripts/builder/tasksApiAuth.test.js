'use strict';

/**
 * SC-1019 — /api/tasks needs a sign-in.
 *
 * routes/index.js used to wave every /api/tasks request past the 401 check as
 * a "webhook route", and routes/tasks.js verifies no secret, so an anonymous
 * caller could write dev_tasks rows. Drives the real dispatcher on a system
 * host and counts every database call: an anonymous request must get 401
 * AUTH_REQUIRED and reach no database at all.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const SYSTEM_HOST = 'localhost:3001';
const PLATFORM_TOKEN = 'platform-session-token';

const dbCalls = [];

function loadDispatcher() {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async (...args) => { dbCalls.push(args); return { ok: true, status: 200, data: [] }; };

  const authStore = require(`${ROOT}lib/authStore`);
  authStore.getAuthSession = async (token) => (
    token === PLATFORM_TOKEN
      ? { user: { id: 'platform-user-1', email: 'staff@example.com', role: 'owner' }, activeProjectId: 'p-1' }
      : null
  );
  authStore.getUserFromSessionToken = async (token) => (
    token === PLATFORM_TOKEN ? { id: 'platform-user-1', email: 'staff@example.com' } : null
  );

  const projectsStore = require(`${ROOT}lib/projectsStore`);
  projectsStore.findProjectByDomain = async () => ({ ok: false, status: 404, error: 'not found' });
  projectsStore.resolveCurrentProject = async () => ({ ok: false, status: 404, error: 'none' });

  return require(require.resolve(`${ROOT}routes/index`));
}

const savedFetch = global.fetch;
test.before(() => { global.fetch = async () => { throw new Error('network disabled in test'); }; });
test.after(() => { global.fetch = savedFetch; });

async function call(dispatcher, { method, url, cookies = {} }) {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const req = Readable.from([Buffer.from('{"title":"x"}')]);
  Object.assign(req, {
    method,
    url,
    headers: { host: SYSTEM_HOST, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    socket: { remoteAddress: '127.0.0.1' },
    connection: { remoteAddress: '127.0.0.1' },
  });
  const out = { status: 0, body: '', headers: {} };
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader(k, v) { out.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return out.headers[String(k).toLowerCase()]; },
    removeHeader(k) { delete out.headers[String(k).toLowerCase()]; },
    writeHead(status, hdrs) { this.statusCode = status; Object.assign(out.headers, hdrs || {}); return this; },
    write(chunk) { out.body += String(chunk); return true; },
    end(chunk) { if (chunk) out.body += String(chunk); out.status = this.statusCode; this.headersSent = true; this.finished = true; },
  };
  try {
    await dispatcher.handleRequest(req, res);
  } catch (err) {
    return { status: 500, code: 'THREW', error: err };
  }
  let json = null;
  try { json = JSON.parse(out.body); } catch { /* not JSON */ }
  return { status: out.status, code: json?.error?.code || null, json };
}

const TASK_ROUTES = [
  { method: 'POST', url: '/api/tasks' },
  { method: 'PATCH', url: '/api/tasks/task-1' },
  { method: 'POST', url: '/api/tasks/task-1/thread' },
];

test('an anonymous /api/tasks request is refused with 401 AUTH_REQUIRED and touches no database', async () => {
  const d = loadDispatcher();
  for (const route of TASK_ROUTES) {
    dbCalls.length = 0;
    const r = await call(d, route);
    assert.equal(r.status, 401, `${route.method} ${route.url}: got ${r.status} ${r.code}`);
    assert.equal(r.code, 'AUTH_REQUIRED', `${route.method} ${route.url}`);
    const writes = dbCalls.filter((c) => /dev_tasks/.test(JSON.stringify(c)));
    assert.deepEqual(writes, [], `${route.method} ${route.url} reached dev_tasks`);
  }
});

test('a signed-in platform user is no longer refused by the sign-in check', async () => {
  const d = loadDispatcher();
  const r = await call(d, { method: 'POST', url: '/api/tasks', cookies: { app_session: PLATFORM_TOKEN } });
  assert.notEqual(r.code, 'AUTH_REQUIRED', `got ${r.status} ${r.code}`);
});
