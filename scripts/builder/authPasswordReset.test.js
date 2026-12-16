'use strict';

/**
 * SC-1054 — the StarCaster "Forgot password" code.
 *
 * Drives the real dispatcher (routes/index.js), the real routes and the real
 * stores over a small fake database and a fake mailer, so the answers are the
 * ones a browser would get.
 *
 * What each test would look like if the fix were taken out is written beside
 * it: every one of them was watched failing that way before it was believed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const USERS = 'app_auth_users';
const SESSIONS = 'app_auth_sessions';
const RESETS = 'app_auth_password_resets';
const EMAIL = 'owner@example.com';
const STRANGER = 'nobody@example.com';
const FUTURE = new Date(Date.now() + 86400000).toISOString();

let nextAddress = 0;
/** A fresh caller address, so a test is not measuring the per-caller limit by accident. */
function address() {
  nextAddress += 1;
  return `10.0.${Math.floor(nextAddress / 250)}.${(nextAddress % 250) + 1}`;
}

/** The handful of PostgREST filters these stores use. */
function matches(row, params) {
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit'].includes(key)) continue;
    const value = String(raw);
    if (value === 'is.null') { if (row[key] != null) return false; continue; }
    if (value.startsWith('eq.')) { if (String(row[key]) !== value.slice(3)) return false; continue; }
    if (value.startsWith('gte.')) { if (!(new Date(row[key]) >= new Date(value.slice(4)))) return false; continue; }
    throw new Error(`fake database: unsupported filter ${key}=${value}`);
  }
  return true;
}

function load({ resetsTable = 'present' } = {}) {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  const db = {
    [USERS]: [{ id: 'u-1', email: EMAIL, name: 'Owner', role: 'owner', password_hash: 'old-hash' }],
    [SESSIONS]: [{ token: 'a-real-sign-in', user_id: 'u-1', expires_at: FUTURE }],
    [RESETS]: [],
  };
  const sent = [];

  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    if (table === RESETS && resetsTable === 'missing') {
      return { ok: false, status: 404, error: `relation "public.${RESETS}" does not exist` };
    }
    if (table === RESETS && resetsTable === 'no answer') {
      return { ok: false, status: 502, error: 'Could not reach Supabase' };
    }
    const rows = db[table];
    if (!rows) return { ok: true, status: 200, data: [] };
    const params = [...new URLSearchParams(query)];
    if (method === 'GET') {
      let found = rows.filter((row) => matches(row, params));
      if (query.includes('order=created_at.desc')) {
        found = [...found].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      }
      const limit = Number(new URLSearchParams(query).get('limit') || 0);
      return { ok: true, status: 200, data: limit ? found.slice(0, limit) : found };
    }
    if (method === 'POST') {
      const added = Array.isArray(body) ? body : [body];
      rows.push(...added.map((row) => ({ ...row })));
      return { ok: true, status: 201, data: added };
    }
    if (method === 'PATCH') {
      const hit = rows.filter((row) => matches(row, params));
      hit.forEach((row) => Object.assign(row, body));
      return { ok: true, status: 200, data: hit };
    }
    if (method === 'DELETE') {
      db[table] = rows.filter((row) => !matches(row, params));
      return { ok: true, status: 204, data: [] };
    }
    throw new Error(`fake database: unsupported method ${method}`);
  };

  const mailer = require(`${ROOT}lib/mailer`);
  mailer.sendEmail = async (message) => {
    sent.push(message);
    return { ok: true, status: 200 };
  };

  const dispatcher = require(`${ROOT}routes/index`);

  async function call(method, url, { body, headers = {}, from = address() } = {}) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = method;
    req.url = url;
    req.headers = { host: 'localhost', 'content-type': 'application/json', ...headers };
    req.socket = { remoteAddress: from };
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

  const forgot = (email, options) => call('POST', '/api/auth/forgot-password', { body: { email }, ...options });
  const confirm = (email, code, options) => call('POST', '/api/auth/confirm-reset', {
    body: { email, code, new_password: 'a-new-password' }, ...options,
  });
  /** The code in the newest email, as the account's owner would read it. */
  const emailedCode = () => /Your code is (\d{6})/.exec(sent[sent.length - 1].text)[1];
  /** A six-digit code that is certainly not `code`. */
  const wrong = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');

  return { db: () => db, sent, call, forgot, confirm, emailedCode, wrong };
}

// Without the fix: forgot-password inserted `OTP:<email>:<code>` into the
// sessions table, so `sessions.length` is 2 and the stored value is the code.
test('asking for a reset code never adds a row to the sign-in sessions table', async () => {
  const app = load();
  assert.equal((await app.forgot(EMAIL)).status, 200);

  assert.equal(app.db()[SESSIONS].length, 1, 'only the sign-in that was already there');
  const stored = app.db()[RESETS];
  assert.equal(stored.length, 1);
  assert.ok(!JSON.stringify(stored).includes(app.emailedCode()), 'the code is stored hashed, never as itself');
});

// Without the fix: both requests answer 200 with the owner's account.
test('a reset code left in the sessions table is not a sign-in, by cookie or by bearer token', async () => {
  const app = load();
  const leftover = `OTP:${EMAIL}:123456`;
  app.db()[SESSIONS].push({ token: leftover, user_id: 'u-1', expires_at: FUTURE });

  const byCookie = await app.call('GET', '/api/auth/me', { headers: { cookie: `app_session=${encodeURIComponent(leftover)}` } });
  const byBearer = await app.call('GET', '/api/auth/me', { headers: { authorization: `Bearer ${leftover}` } });
  assert.equal(byCookie.status, 401);
  assert.equal(byBearer.status, 401);

  // The control: this instrument can tell a sign-in from a refusal.
  const real = await app.call('GET', '/api/auth/me', { headers: { cookie: 'app_session=a-real-sign-in' } });
  assert.equal(real.status, 200);
});

// Without the fix: nothing counted guesses, so the right code still worked.
test('five wrong guesses kill the code, even for the right one, wherever the guesses come from', async () => {
  const app = load();
  await app.forgot(EMAIL);
  const code = app.emailedCode();

  for (let guess = 0; guess < 5; guess += 1) {
    assert.equal((await app.confirm(EMAIL, app.wrong(code))).status, 400, `wrong guess ${guess + 1}`);
  }
  const late = await app.confirm(EMAIL, code);
  assert.equal(late.status, 400);
  assert.equal(late.json.error.code, 'RESET_INVALID');
  assert.equal(app.db()[USERS][0].password_hash, 'old-hash', 'the password did not change');
});

// Without the fix: every request added another code and all of them worked.
test('asking again retires the code before it', async () => {
  const app = load();
  await app.forgot(EMAIL);
  const first = app.emailedCode();
  await app.forgot(EMAIL);
  const second = app.emailedCode();

  // If the two happen to be the same digits, the first one cannot be told apart.
  if (first !== second) {
    assert.equal((await app.confirm(EMAIL, first)).status, 400, 'the older code is dead');
  }
  assert.equal((await app.confirm(EMAIL, second)).status, 200, 'the newest code works');
  assert.equal(app.db()[RESETS].filter((row) => !row.used_at).length, 0, 'no code is left live');
});

test('the right code sets the password once, signs out older sign-ins, and cannot be used twice', async () => {
  const app = load();
  await app.forgot(EMAIL);
  const code = app.emailedCode();

  assert.equal((await app.confirm(EMAIL, code)).status, 200);
  assert.notEqual(app.db()[USERS][0].password_hash, 'old-hash');
  assert.equal(app.db()[SESSIONS].length, 0, 'the sign-in from before the reset is gone');

  const hashAfterFirst = app.db()[USERS][0].password_hash;
  assert.equal((await app.confirm(EMAIL, code)).status, 400, 'a spent code is refused');
  assert.equal(app.db()[USERS][0].password_hash, hashAfterFirst);
});

// Without the fix: 200 for an account, 404 "User not found" for a stranger.
test('an address with an account and one without get the same answer, and only one gets an email', async () => {
  const app = load();
  const known = await app.forgot(EMAIL);
  const unknown = await app.forgot(STRANGER);

  assert.deepEqual(unknown, known);
  assert.equal(known.status, 200);
  assert.equal(app.sent.length, 1);
  assert.equal(app.sent[0].to, EMAIL);
});

// Without the fix: every request sent another email, with no limit.
test('one address is sent at most three codes an hour, and the answer does not say so', async () => {
  const app = load();
  const answers = [];
  for (let request = 0; request < 5; request += 1) answers.push(await app.forgot(EMAIL));

  assert.equal(app.sent.length, 3);
  assert.deepEqual(answers[4], answers[0], 'the fifth answer reads exactly like the first');
});

for (const state of ['missing', 'no answer']) {
  // The reset must never fall back to something weaker when its table cannot
  // be used, and must fail the same way for every address.
  test(`with the reset table ${state}, both steps refuse for everyone and nothing is sent`, async () => {
    const app = load({ resetsTable: state });
    const known = await app.forgot(EMAIL);
    const unknown = await app.forgot(STRANGER);

    assert.equal(known.status, 503);
    assert.deepEqual(unknown, known);
    assert.equal((await app.confirm(EMAIL, '123456')).status, 503);
    assert.equal(app.sent.length, 0);
    assert.equal(app.db()[SESSIONS].length, 1, 'nothing was parked in the sessions table instead');
  });
}

// Without the fix: neither route had a limit of its own.
test('one caller gets five tries at either step in fifteen minutes, then 429', async () => {
  const app = load();
  const from = '203.0.113.9';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.notEqual((await app.confirm(EMAIL, '000000', { from })).status, 429, `try ${attempt + 1}`);
  }
  assert.equal((await app.confirm(EMAIL, '000000', { from })).status, 429);
  assert.equal((await app.forgot(EMAIL, { from })).status, 429, 'the two steps share the budget');
});
