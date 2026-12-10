'use strict';

/**
 * SC-979 — "the database could not answer" must never read as "signed out".
 *
 * Drives the real dispatcher (routes/index.js) and the real authStore over a
 * fake database, so the answers are the ones a browser would get.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const TOKEN = 'good-session-token';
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
    if (table === 'app_auth_sessions') {
      return {
        ok: true,
        status: 200,
        data: query.includes(TOKEN) ? [{ token: TOKEN, user_id: 'u-1', expires_at: expiresAt }] : [],
      };
    }
    if (table === 'app_auth_users') {
      return { ok: true, status: 200, data: [{ id: 'u-1', email: 'client@example.com', name: 'Client' }] };
    }
    return { ok: true, status: 200, data: [] };
  };
  return require(`${ROOT}routes/index`);
}

async function get(dispatcher, url, token) {
  const req = Readable.from([]);
  req.method = 'GET';
  req.url = url;
  req.headers = { host: 'localhost', ...(token ? { cookie: `app_session=${token}` } : {}) };
  req.socket = { remoteAddress: '127.0.0.1' };
  const out = { status: 0, body: '' };
  await new Promise((resolve, reject) => {
    const res = {
      setHeader() {},
      getHeader() {},
      writeHead(status) { out.status = status; return this; },
      set statusCode(status) { out.status = status; },
      get statusCode() { return out.status; },
      write(chunk) { out.body += chunk; },
      end(chunk) { if (chunk) out.body += chunk; resolve(); },
    };
    Promise.resolve(dispatcher.handleRequest(req, res)).catch(reject);
  });
  return { status: out.status, code: JSON.parse(out.body || '{}').error?.code };
}

// /api/auth/me, an ordinary signed-in call, and a route that refuses for itself.
const URLS = ['/api/auth/me', '/api/contacts', '/api/projects'];

for (const table of ['app_auth_sessions', 'app_auth_users']) {
  test(`a ${table} lookup that keeps failing answers 503, never "signed out"`, async () => {
    const dispatcher = load({ fail: (t) => t === table });
    for (const url of URLS) {
      assert.deepEqual(await get(dispatcher, url, TOKEN), { status: 503, code: 'AUTH_CHECK_UNAVAILABLE' }, url);
    }
  });

  test(`one failed ${table} lookup that works on the retry is invisible`, async () => {
    const dispatcher = load({ fail: (t, n) => t === table && n === 1 });
    assert.equal((await get(dispatcher, '/api/auth/me', TOKEN)).status, 200);
  });
}

test('no cookie, an unknown session and an expired one still answer 401 AUTH_REQUIRED', async () => {
  const signedOut = { status: 401, code: 'AUTH_REQUIRED' };
  const dispatcher = load();
  const expired = load({ expiresAt: PAST });
  for (const url of URLS) {
    assert.deepEqual(await get(dispatcher, url), signedOut, `${url} with no cookie`);
    assert.deepEqual(await get(dispatcher, url, 'someone-elses-token'), signedOut, `${url} with an unknown session`);
    assert.deepEqual(await get(expired, url, TOKEN), signedOut, `${url} with an expired session`);
  }
});

test('with the database down, a request with no cookie is still just signed out', async () => {
  const dispatcher = load({ fail: () => true });
  assert.deepEqual(await get(dispatcher, '/api/contacts'), { status: 401, code: 'AUTH_REQUIRED' });
});
