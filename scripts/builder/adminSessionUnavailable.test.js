'use strict';

/**
 * SC-980 — SC-979's rule for the client-site admin sign-in: "the database
 * could not answer" must never read as "signed out", and never lets anyone in.
 *
 * Drives the real dispatcher and the real projectAdminStore over a fake
 * database, so the answers are the ones a browser would get.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const TOKEN = 'good-admin-token';
const CLIENT_HOST = 'client-example.com';
const FUTURE = new Date(Date.now() + 86400000).toISOString();
const PAST = new Date(Date.now() - 86400000).toISOString();

/** `fail(table, n)` says whether the n-th read of a table gets no answer. */
function load({ fail = () => false, expiresAt = FUTURE } = {}) {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  const reads = {};
  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ table, query = '' }) => {
    reads[table] = (reads[table] || 0) + 1;
    if (fail(table, reads[table])) return { ok: false, status: 502, error: 'Could not reach Supabase' };
    if (table === 'app_project_admin_sessions') {
      return {
        ok: true,
        status: 200,
        data: query.includes(TOKEN) ? [{ token: TOKEN, admin_user_id: 'a-1', project_id: 'p-1', expires_at: expiresAt }] : [],
      };
    }
    if (table === 'app_project_admin_users') {
      return { ok: true, status: 200, data: [{ id: 'a-1', email: 'client@example.com', role: 'admin' }] };
    }
    return { ok: true, status: 200, data: [] };
  };
  const projects = require(`${ROOT}lib/projectsStore`);
  projects.findProjectByDomain = async () => ({ ok: false, status: 404, error: 'not found' });
  projects.resolveCurrentProject = async () => ({ ok: false, status: 404, error: 'none' });
  return require(`${ROOT}routes/index`);
}

async function get(dispatcher, url, token, host = CLIENT_HOST) {
  const req = Readable.from([]);
  req.method = 'GET';
  req.url = url;
  req.headers = { host, ...(token ? { cookie: `app_admin_session=${token}` } : {}) };
  req.socket = { remoteAddress: '127.0.0.1' };
  const out = { status: 0, body: '' };
  await new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      setHeader() {},
      getHeader() {},
      writeHead(status) { this.statusCode = status; return this; },
      write(chunk) { out.body += chunk; },
      end(chunk) { if (chunk) out.body += chunk; out.status = this.statusCode; resolve(); },
    };
    Promise.resolve(dispatcher.handleRequest(req, res)).catch(reject);
  });
  return { status: out.status, code: JSON.parse(out.body || '{}').error?.code };
}

// The sign-in check itself, the admin page list, and a CMS API.
const ME = '/api/admin/auth/me';
const PAGES = '/api/public/admin-pages?projectId=p-1';
const CMS = '/api/blog/posts';
const URLS = [ME, PAGES, CMS];
const UNAVAILABLE = { status: 503, code: 'AUTH_CHECK_UNAVAILABLE' };

for (const table of ['app_project_admin_sessions', 'app_project_admin_users']) {
  test(`a ${table} lookup that keeps failing answers 503, never "signed out"`, async () => {
    const dispatcher = load({ fail: (t) => t === table });
    for (const url of URLS) {
      assert.deepEqual(await get(dispatcher, url, TOKEN), UNAVAILABLE, url);
    }
    // On the platform's own address too, where the fence does not apply.
    assert.deepEqual(await get(dispatcher, CMS, TOKEN, 'localhost'), UNAVAILABLE);
  });

  test(`one failed ${table} lookup that works on the retry is invisible`, async () => {
    for (const url of [ME, CMS]) {
      const dispatcher = load({ fail: (t, n) => t === table && n === 1 });
      const answer = await get(dispatcher, url, TOKEN);
      assert.notEqual(answer.status, 503, url);
      assert.notEqual(answer.status, 401, url);
      assert.notEqual(answer.status, 403, url);
    }
  });
}

test('a missing, unknown or expired admin session answers what it did before', async () => {
  const signedOut = { status: 401, code: 'ADMIN_AUTH_REQUIRED' };
  const fenced = { status: 403, code: 'CLIENT_DOMAIN_API_FENCED' };
  const dispatcher = load();
  for (const url of [ME, PAGES]) {
    assert.deepEqual(await get(dispatcher, url), signedOut, `${url} with no cookie`);
    assert.deepEqual(await get(dispatcher, url, 'someone-elses-token'), signedOut, `${url} with an unknown session`);
  }
  assert.deepEqual(await get(dispatcher, CMS, 'someone-elses-token'), fenced);
  const expired = load({ expiresAt: PAST });
  assert.deepEqual(await get(expired, ME, TOKEN), signedOut);
  assert.deepEqual(await get(expired, CMS, TOKEN), fenced);
});

test('a visitor tier check that cannot be made answers "public", not an error', async () => {
  const dispatcher = load({ fail: (t) => t === 'app_project_admin_sessions' });
  const answer = await get(dispatcher, '/api/public/bug-report/viewer?projectId=p-1', TOKEN, 'localhost');
  assert.notEqual(answer.status, 503);
  assert.notEqual(answer.status, 500);
});
