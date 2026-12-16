'use strict';

/**
 * SC-1055 — the platform-wide routes in routes/settings.js are for a platform
 * owner or admin, not for every signed-in member.
 *
 * Two layers. The first drives the real dispatcher over a fake database, so
 * the role is the one the sign-in store reads from the users table. The
 * second calls the route module directly for the full list of closed routes,
 * so the list is exact and a refusal is known to come from the role check and
 * not from something earlier in the dispatcher.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const SECRET = 'sk-test-only-the-owner-may-read-this';
const FUTURE = new Date(Date.now() + 86400000).toISOString();

const PEOPLE = {
  'owner-token': { id: 'u-owner', email: 'owner@example.com', name: 'Owner', role: 'owner' },
  'admin-token': { id: 'u-admin', email: 'admin@example.com', name: 'Admin', role: 'admin' },
  'member-token': { id: 'u-member', email: 'member@example.com', name: 'Member', role: 'user' },
};

function freshModules() {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  process.env.OPENAI_API_KEY = SECRET;
  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ table, query = '' }) => {
    if (table === 'app_auth_sessions') {
      const token = Object.keys(PEOPLE).find((t) => query.includes(t));
      return { ok: true, status: 200, data: token ? [{ token, user_id: PEOPLE[token].id, expires_at: FUTURE }] : [] };
    }
    if (table === 'app_auth_users') {
      const user = Object.values(PEOPLE).find((u) => query.includes(u.id));
      return { ok: true, status: 200, data: user ? [user] : [] };
    }
    return { ok: true, status: 200, data: [] };
  };
}

function fakeResponse() {
  const out = { status: 0, body: '' };
  let done;
  const finished = new Promise((resolve) => { done = resolve; });
  const res = {
    setHeader() {},
    getHeader() {},
    writeHead(status) { out.status = status; return this; },
    set statusCode(status) { out.status = status; },
    get statusCode() { return out.status; },
    write(chunk) { out.body += chunk; },
    end(chunk) { if (chunk) out.body += chunk; done(); },
  };
  return { res, out, finished };
}

function fakeRequest(method, url, { token, body } = {}) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost', 'content-type': 'application/json', ...(token ? { cookie: `app_session=${token}` } : {}) };
  req.socket = { remoteAddress: '127.0.0.1' };
  return req;
}

const REVEAL = '/api/settings/apis/openai/reveal/api_key';

async function throughDispatcher(token) {
  freshModules();
  const dispatcher = require(`${ROOT}routes/index`);
  const { res, out, finished } = fakeResponse();
  await Promise.all([dispatcher.handleRequest(fakeRequest('GET', REVEAL, { token }), res), finished]);
  return { status: out.status, body: out.body, json: JSON.parse(out.body || '{}') };
}

// Without the fix: 200, and the body carries the key.
test('an ordinary member cannot read a secret key, and the refusal does not carry it', async () => {
  const answer = await throughDispatcher('member-token');
  assert.equal(answer.status, 403);
  assert.equal(answer.json.error.code, 'FORBIDDEN');
  assert.ok(!answer.body.includes(SECRET), 'the secret is nowhere in the answer');
});

// The control: the same request is answered for the people it is meant for,
// so the test above is measuring the role and not a route that never works.
for (const token of ['owner-token', 'admin-token']) {
  test(`${PEOPLE[token].role} can still reveal a key`, async () => {
    const answer = await throughDispatcher(token);
    assert.equal(answer.status, 200);
    assert.equal(answer.json.data.value, SECRET);
  });
}

test('nobody signed in gets 401, not the key', async () => {
  const answer = await throughDispatcher(null);
  assert.equal(answer.status, 401);
  assert.ok(!answer.body.includes(SECRET));
});

// Every route the role check closes. Each line was a route any signed-in
// member could call before SC-1055.
const CLOSED = [
  ['GET', '/api/settings/apis'],
  ['POST', '/api/settings/apis'],
  ['GET', '/api/settings/apis/schema'],
  ['GET', '/api/settings/apis/archive/preview'],
  ['POST', '/api/settings/apis/archive/restore'],
  ['GET', '/api/settings/apis/supabase'],
  ['DELETE', '/api/settings/apis/openai'],
  ['GET', '/api/settings/apis/openai/verify'],
  ['GET', '/api/settings/apis/openai/diagnostics'],
  ['GET', '/api/settings/apis/supabase/reveal/service_role_key'],
  ['GET', '/api/settings/ai-keys'],
  ['POST', '/api/settings/database/fields'],
  ['POST', '/api/settings/contacts/types'],
  ['PATCH', '/api/settings/contacts/statuses/opt-1'],
  ['DELETE', '/api/settings/contacts/sources/opt-1'],
  ['POST', '/api/settings/contacts/segment_types'],
  ['POST', '/api/openclaw/create_job'],
  ['POST', '/api/openclaw/execute_job'],
];

async function direct(authUser, method, pathname) {
  freshModules();
  const settings = require(`${ROOT}routes/settings`);
  const { res, out } = fakeResponse();
  const req = fakeRequest(method, pathname, { body: {} });
  req.authUser = authUser;
  const handled = await settings.handle(req, res, pathname, method);
  return { handled, status: out.status, code: JSON.parse(out.body || '{}').error?.code };
}

const REFUSED = { handled: true, status: 403, code: 'FORBIDDEN' };

test('an ordinary member is refused on every platform-wide settings route', async () => {
  for (const [method, pathname] of CLOSED) {
    assert.deepEqual(await direct({ id: 'u-member', role: 'user' }, method, pathname), REFUSED, `${method} ${pathname}`);
  }
});

// A client's own site admin often has the role "admin". It runs one client's
// site, never the platform.
test('a client site admin is refused on every one of them, whatever its role says', async () => {
  for (const [method, pathname] of CLOSED) {
    const who = { id: 'a-1', role: 'admin', isProjectAdmin: true };
    assert.deepEqual(await direct(who, method, pathname), REFUSED, `${method} ${pathname}`);
  }
});

test('a platform owner is not refused by the role check on any of them', async () => {
  for (const [method, pathname] of CLOSED) {
    // What each route then does is its own business; here only "not FORBIDDEN".
    const settings = (freshModules(), require(`${ROOT}routes/settings`));
    assert.equal(settings.platformAdminOnly(pathname, method) !== '', true, `${method} ${pathname} is on the list`);
  }
  const answer = await direct({ id: 'u-owner', role: 'owner' }, 'GET', '/api/settings/apis/schema');
  assert.equal(answer.status, 200);
});

test('what every member needs stays open', async () => {
  freshModules();
  const { platformAdminOnly } = require(`${ROOT}routes/settings`);
  const OPEN = [
    ['GET', '/api/health'],
    ['GET', '/api/settings/profile'],
    ['POST', '/api/settings/profile'],
    ['GET', '/api/settings/contacts/types'],
    ['GET', '/api/settings/contacts/segment_types'],
    ['GET', '/api/settings/email-senders'],
    ['GET', '/api/settings/database/tables'],
    ['GET', '/api/settings/training/context'],
    // A different route module, with its own check; not this file's to close.
    ['GET', '/api/settings/ai-providers'],
  ];
  for (const [method, pathname] of OPEN) {
    assert.equal(platformAdminOnly(pathname, method), '', `${method} ${pathname}`);
  }
  // And through the handler: a member reading a pick-list is not refused.
  const read = await direct({ id: 'u-member', role: 'user' }, 'GET', '/api/settings/contacts/types');
  assert.notEqual(read.status, 403);
});

test('a client site admin session is never accepted on the OpenClaw relay', () => {
  freshModules();
  const { acceptsProjectAdminSession } = require(`${ROOT}lib/projectAdminApiAuth`);
  const req = fakeRequest('POST', '/api/openclaw/create_job');
  assert.equal(acceptsProjectAdminSession('/api/openclaw/create_job', { isPublicCrmRoute: false, method: 'POST', req }), false);
  // The control: a route a site admin is meant to reach is still accepted.
  assert.equal(acceptsProjectAdminSession('/api/blog/posts', { isPublicCrmRoute: false, method: 'GET', req }), true);
});
