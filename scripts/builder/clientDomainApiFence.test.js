'use strict';

/**
 * SC-943 — admin API routes must not answer on a client's own web address.
 *
 * Two layers. The first drives the real dispatcher (routes/index.js
 * handleRequest) with the session stores stubbed, so "fenced" and "reaches
 * its handler" are what a browser would actually get — including with a
 * VALID StarCaster sign-in, which is the case the fence exists for. The
 * second pins the allowlist function on its own.
 *
 * "Reaches its handler" is asserted as "was not answered by the fence": the
 * handlers behind it read a fake, empty database here, so what they answer
 * (200, 401, 404) is their own business and not this ticket's.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const fencePath = require.resolve(`${ROOT}lib/clientDomainApiFence`);
const routesPath = require.resolve(`${ROOT}routes/index`);

const CLIENT_HOST = 'client-example.com';
const PLATFORM_TOKEN = 'platform-session-token';
const ADMIN_TOKEN = 'project-admin-session-token';
const FENCE_CODE = 'CLIENT_DOMAIN_API_FENCED';

function loadDispatcher() {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async () => ({ ok: true, status: 200, data: [] });

  const authStore = require(`${ROOT}lib/authStore`);
  authStore.getAuthSession = async (token) => (
    token === PLATFORM_TOKEN
      ? { user: { id: 'platform-user-1', email: 'staff@example.com', role: 'owner' }, activeProjectId: 'p-1' }
      : null
  );
  authStore.getUserFromSessionToken = async (token) => (
    token === PLATFORM_TOKEN ? { id: 'platform-user-1', email: 'staff@example.com' } : null
  );

  const adminStore = require(`${ROOT}lib/projectAdminStore`);
  adminStore.getAdminSession = async (token) => (
    token === ADMIN_TOKEN
      ? { adminUserId: 'admin-1', adminUser: { email: 'client@example.com', role: 'admin' }, projectId: 'p-1' }
      : null
  );

  const projectsStore = require(`${ROOT}lib/projectsStore`);
  projectsStore.findProjectByDomain = async () => ({ ok: false, status: 404, error: 'not found' });
  projectsStore.resolveCurrentProject = async () => ({ ok: false, status: 404, error: 'none' });

  return require(routesPath);
}

const savedFetch = global.fetch;
test.before(() => {
  // No test reaches a real network: anything a handler fetches fails fast.
  global.fetch = async () => { throw new Error('network disabled in test'); };
});
test.after(() => { global.fetch = savedFetch; });

async function call(dispatcher, { method = 'GET', url, host = CLIENT_HOST, cookies = {}, headers = {} }) {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  // A real stream, so a handler that reads the body gets an empty JSON one.
  const req = Readable.from(method === 'GET' ? [] : [Buffer.from('{}')]);
  Object.assign(req, {
    method,
    url,
    headers: { host, ...(cookie ? { cookie } : {}), ...headers },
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
    // A handler that blew up on the fake database still got past the fence.
    return { status: 500, code: 'THREW', error: err };
  }
  let json = null;
  try { json = JSON.parse(out.body); } catch { /* not JSON */ }
  return { status: out.status, code: json?.error?.code || null, json };
}

function isFenced(r) {
  return r.status === 403 && r.code === FENCE_CODE;
}

const ADMIN_ROUTES = [
  { method: 'GET', url: '/api/settings' },
  { method: 'GET', url: '/api/projects' },
  { method: 'GET', url: '/api/observe/ai-spend' },
  { method: 'POST', url: '/api/builder/pages' },
];

test('a client domain refuses admin routes with the fence, with and without a StarCaster sign-in', async () => {
  const d = loadDispatcher();
  for (const route of ADMIN_ROUTES) {
    for (const cookies of [{}, { app_session: PLATFORM_TOKEN }]) {
      const r = await call(d, { ...route, cookies });
      assert.ok(isFenced(r), `${route.method} ${route.url} ${cookies.app_session ? 'with' : 'without'} app_session: got ${r.status} ${r.code}`);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.error.message, 'This address only serves the public site.');
    }
  }
});

test('a valid StarCaster bearer token does not open admin routes on a client domain either', async () => {
  const d = loadDispatcher();
  const r = await call(d, { url: '/api/settings', headers: { authorization: `Bearer ${PLATFORM_TOKEN}` } });
  // A bearer could be a project-admin token, so the fence lets it through to
  // validation — and the StarCaster session it actually is must not count.
  // /api/settings is not a project-admin path at all, so it never gets that far.
  assert.ok(isFenced(r), `got ${r.status} ${r.code}`);
  const blog = await call(d, { url: '/api/blog/posts', headers: { authorization: `Bearer ${PLATFORM_TOKEN}` } });
  assert.ok(isFenced(blog), `project-admin path with a StarCaster bearer: got ${blog.status} ${blog.code}`);
});

const PUBLIC_ROUTES = [
  { method: 'GET', url: '/api/public/page?slug=home' },
  { method: 'GET', url: '/api/public/favicon' },
  { method: 'POST', url: '/api/contact' },
  { method: 'POST', url: '/api/crm/contact-submit' },
  { method: 'GET', url: '/api/crm/forms/form-1' },
  { method: 'GET', url: '/api/blog/posts?status=published' },
  { method: 'GET', url: '/api/events?status=published' },
  { method: 'GET', url: '/api/public/booking/calendar' },
  { method: 'POST', url: '/api/public/booking/book' },
  { method: 'GET', url: '/api/spirality/tasks' },
  { method: 'GET', url: '/api/ping' },
];

test('a client domain still answers the public site modules', async () => {
  const d = loadDispatcher();
  for (const route of PUBLIC_ROUTES) {
    const r = await call(d, route);
    assert.ok(!isFenced(r), `${route.method} ${route.url} was fenced`);
  }
});

test('the client\'s own admin sign-in and admin pages work with a project-admin session only', async () => {
  const d = loadDispatcher();
  const login = await call(d, { method: 'POST', url: '/api/admin/auth/login' });
  assert.ok(!isFenced(login), 'admin sign-in was fenced');

  const withAdmin = await call(d, { url: '/api/blog/posts', cookies: { app_admin_session: ADMIN_TOKEN } });
  assert.ok(!isFenced(withAdmin), `drafts list with a project-admin session: got ${withAdmin.status} ${withAdmin.code}`);

  const withBoth = await call(d, {
    url: '/api/blog/posts',
    cookies: { app_admin_session: ADMIN_TOKEN, app_session: PLATFORM_TOKEN },
  });
  assert.ok(!isFenced(withBoth), 'a project-admin session sent alongside app_session was fenced');

  const withBearer = await call(d, { url: '/api/blog/posts', headers: { authorization: `Bearer ${ADMIN_TOKEN}` } });
  assert.ok(!isFenced(withBearer), 'the admin modules\' bearer backup was fenced');

  const none = await call(d, { url: '/api/blog/posts' });
  assert.ok(isFenced(none), `drafts list with no session: got ${none.status} ${none.code}`);

  const platformOnly = await call(d, { url: '/api/blog/posts', cookies: { app_session: PLATFORM_TOKEN } });
  assert.ok(isFenced(platformOnly), `drafts list with only a StarCaster session: got ${platformOnly.status} ${platformOnly.code}`);

  const forged = await call(d, { url: '/api/blog/posts', cookies: { app_admin_session: 'not-a-real-session' } });
  assert.ok(isFenced(forged), `drafts list with a dead admin cookie: got ${forged.status} ${forged.code}`);
});

test('the system hosts are never fenced', async () => {
  const d = loadDispatcher();
  const hosts = ['app.starcaster.pro', 'localhost:3001', 'starcaster-git-x.vercel.app', 'mac-mini.local:4180', ''];
  const routes = [...ADMIN_ROUTES, ...PUBLIC_ROUTES, { method: 'GET', url: '/api/blog/posts' }];
  for (const host of hosts) {
    for (const route of routes) {
      const r = await call(d, { ...route, host, cookies: { app_session: PLATFORM_TOKEN } });
      assert.ok(!isFenced(r), `${route.method} ${route.url} on "${host}" was fenced`);
    }
  }
  // The plain 401 still answers there, not the fence.
  const anon = await call(d, { url: '/api/settings', host: 'localhost:3001' });
  assert.equal(anon.status, 401);
  assert.equal(anon.code, 'AUTH_REQUIRED');
});

test('a client domain behind a Vercel rewrite is still a client domain', async () => {
  const d = loadDispatcher();
  const r = await call(d, {
    url: '/api/settings',
    host: 'starcaster-abc.vercel.app',
    headers: { 'x-forwarded-host': CLIENT_HOST },
    cookies: { app_session: PLATFORM_TOKEN },
  });
  assert.ok(isFenced(r), `got ${r.status} ${r.code}`);
});

test('webhooks, cron, OAuth callbacks and invitation checks are not on the client-domain list', () => {
  delete require.cache[fencePath];
  const fence = require(fencePath);
  for (const [method, path] of [
    ['POST', '/api/tasks/webhook'],
    ['GET', '/api/invitations/verify'],
    ['POST', '/api/promote/social/facebook/oauth/callback'],
    ['GET', '/api/promote/social/facebook/oauth/start'],
    ['POST', '/api/email/inbound'],
    ['GET', '/api/auth/me'],
    ['GET', '/api/debug-routes'],
  ]) {
    assert.equal(fence.isApiPathAllowedOnClientDomain(path, method, { headers: {} }), false, `${method} ${path}`);
  }
});

test('a provider sign-in may FINISH on the client address it started on (GET only), so the starting browser can be checked', () => {
  delete require.cache[fencePath];
  const fence = require(fencePath);
  for (const path of ['/api/promote/social/facebook/oauth/callback', '/api/connections/google_calendar/callback']) {
    assert.equal(fence.isApiPathAllowedOnClientDomain(path, 'GET', { headers: {} }), true, path);
    assert.equal(fence.isApiPathAllowedOnClientDomain(path, 'POST', { headers: {} }), false, `POST ${path}`);
  }
});

test('every public allowlist entry carries a comment naming the feature that needs it', () => {
  const src = require('node:fs').readFileSync(fencePath, 'utf8');
  const block = src.slice(src.indexOf('const PUBLIC_ROUTES'), src.indexOf(']);', src.indexOf('const PUBLIC_ROUTES')));
  const lines = block.split('\n');
  lines.forEach((line, i) => {
    if (/^\s*\{ name:/.test(line)) {
      assert.match(lines[i - 1] || '', /^\s*\/\/ \S/, `entry "${line.trim()}" has no comment above it`);
    }
  });
});
