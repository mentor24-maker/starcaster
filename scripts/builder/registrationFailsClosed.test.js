'use strict';

/**
 * SC-1078 — when the invitations table cannot be read, sign-up is closed.
 * Only a confirmed "table does not exist" means open sign-up.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

// dotenv's banner on stdout can corrupt the test runner's own channel when the
// whole suite runs in parallel ("Unable to deserialize cloned data").
process.env.DOTENV_CONFIG_QUIET = 'true';

const ROOT = '../../';

function load(invitationsRead) {
  delete process.env.REGISTRATION_INVITE_ONLY;
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  const writes = [];
  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ table, method = 'GET' }) => {
    if (table === 'app_invitations' && method === 'GET') return invitationsRead;
    if (method !== 'GET') writes.push({ table, method });
    return { ok: true, status: 200, data: [] };
  };
  return { dispatcher: require(`${ROOT}routes/index`), writes };
}

async function call(dispatcher, method, url, body) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost', 'content-type': 'application/json' };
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
  return { status: out.status, json: JSON.parse(out.body || '{}') };
}

const SIGN_UP = { name: 'Stranger', email: 'stranger@example.com', password: 'a-long-password-1' };

test('a failed invitations read refuses sign-up and creates no account', async () => {
  const { dispatcher, writes } = load({ ok: false, status: 502, error: 'Could not reach Supabase' });
  const res = await call(dispatcher, 'POST', '/api/auth/register', SIGN_UP);
  assert.equal(res.status, 503);
  assert.equal(res.json.error.code, 'REGISTRATION_CHECK_UNAVAILABLE');
  assert.deepEqual(writes, []);
});

test('registration-mode reads "could not check" as invitation-only', async () => {
  const { dispatcher } = load({ ok: false, status: 504, error: 'timeout' });
  const res = await call(dispatcher, 'GET', '/api/auth/registration-mode');
  assert.equal(res.json.data.inviteOnly, true);
});

test('a table that exists is invitation-only; a confirmed missing table is open', async () => {
  const exists = load({ ok: true, status: 200, data: [] });
  assert.equal((await call(exists.dispatcher, 'GET', '/api/auth/registration-mode')).json.data.inviteOnly, true);
  const missing = load({ ok: false, status: 404, error: 'relation "app_invitations" does not exist' });
  assert.equal((await call(missing.dispatcher, 'GET', '/api/auth/registration-mode')).json.data.inviteOnly, false);
});

test('a busy database (PGRST002 "schema cache ... Retrying") is "could not check", not "missing"', async () => {
  const busy = { ok: false, status: 503, error: 'Could not query the database for the schema cache. Retrying.', raw: { code: 'PGRST002' } };
  const mode = load(busy);
  assert.equal((await call(mode.dispatcher, 'GET', '/api/auth/registration-mode')).json.data.inviteOnly, true);
  const signUp = load(busy);
  const res = await call(signUp.dispatcher, 'POST', '/api/auth/register', SIGN_UP);
  assert.equal(res.status, 503);
  assert.deepEqual(signUp.writes, []);
});

test('PostgREST PGRST205 (table not in the schema cache) is a confirmed missing table: open', async () => {
  const missing = load({ ok: false, status: 404, error: 'Could not find the table \'public.app_invitations\' in the schema cache', raw: { code: 'PGRST205' } });
  assert.equal((await call(missing.dispatcher, 'GET', '/api/auth/registration-mode')).json.data.inviteOnly, false);
});
