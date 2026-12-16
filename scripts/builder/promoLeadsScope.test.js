'use strict';

/**
 * SC-1057 — the old /api/promo-leads address acts on the caller's project and
 * no other.
 *
 * Drives the real dispatcher, the real route and the real contacts store over
 * a small fake database holding one lead for each of two clients. The fake
 * applies the filters a request actually sends — so a store call that sends
 * no project filter gets every client's rows back, exactly as production did.
 *
 * Run twice: with the shared `people` table live (production today) and
 * without it (the older single-table path), because the store takes a
 * different route through each.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const ROOT = '../../';
const FUTURE = new Date(Date.now() + 86400000).toISOString();

function matches(row, params) {
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit', 'on_conflict'].includes(key)) continue;
    const value = String(raw);
    if (key === 'or') {
      const named = /project_id\.eq\.([^,)]+)/.exec(value);
      const own = named && String(row.project_id || '') === decodeURIComponent(named[1]);
      const legacy = value.includes('project_id.is.null') && row.project_id == null;
      if (!own && !legacy) return false;
      continue;
    }
    if (value === 'is.null') { if (row[key] != null) return false; continue; }
    if (value.startsWith('eq.')) { if (String(row[key] ?? '') !== value.slice(3)) return false; continue; }
    if (value.startsWith('in.(')) {
      const list = value.slice(4, -1).split(',').map((v) => v.replace(/^"|"$/g, ''));
      if (!list.includes(String(row[key] ?? ''))) return false;
      continue;
    }
    throw new Error(`fake database: unsupported filter ${key}=${value}`);
  }
  return true;
}

function load({ people }) {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/') || key.includes('/lib/')) delete require.cache[key];
  }
  delete process.env.STRICT_PROJECT_SCOPE;

  const person = (id, email, first) => ({ id, email, first_name: first, last_name: 'Lead', phone: '555-0100' });
  const db = {
    app_auth_users: [
      { id: 'u-a', email: 'a@example.com', name: 'A', role: 'user' },
      { id: 'u-owner', email: 'owner@example.com', name: 'Owner', role: 'owner' },
    ],
    app_auth_sessions: [
      { token: 'token-a', user_id: 'u-a', expires_at: FUTURE },
      { token: 'token-owner', user_id: 'u-owner', expires_at: FUTURE },
    ],
    app_project_memberships: [
      { project_id: 'proj_a', user_id: 'u-a', role: 'owner', status: 'active' },
      { project_id: 'proj_a', user_id: 'u-owner', role: 'owner', status: 'active' },
    ],
    app_projects: [
      { id: 'proj_a', name: 'Client A', slug: 'a', created_by_user_id: 'u-a' },
      { id: 'proj_b', name: 'Client B', slug: 'b', created_by_user_id: 'u-b' },
    ],
    people: [person('p-a', 'lead-a@example.com', 'Ann'), person('p-b', 'lead-b@example.com', 'Bob')],
    contacts: [
      { id: 'lead-a', project_id: 'proj_a', owner_user_id: 'u-a', contact_type: 'lead', email: 'lead-a@example.com', first_name: 'Ann', person_id: 'p-a' },
      { id: 'lead-b', project_id: 'proj_b', owner_user_id: 'u-b', contact_type: 'lead', email: 'lead-b@example.com', first_name: 'Bob', person_id: 'p-b' },
    ],
  };
  const contactQueries = [];

  const supabase = require(`${ROOT}lib/supabase`);
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    if (table === 'people' && !people) {
      return { ok: false, status: 404, error: 'relation "public.people" does not exist' };
    }
    if (table === 'contacts') contactQueries.push({ method, query: decodeURIComponent(query) });
    const rows = db[table];
    if (!rows) return { ok: true, status: 200, data: [] };
    const params = [...new URLSearchParams(query)];
    const withPerson = (row) => (table === 'contacts' && people
      ? { ...row, people: db.people.find((p) => p.id === row.person_id) || null }
      : row);
    if (method === 'GET') {
      const found = rows.filter((row) => matches(row, params)).map(withPerson);
      const limit = Number(new URLSearchParams(query).get('limit') || 0);
      return { ok: true, status: 200, data: limit ? found.slice(0, limit) : found };
    }
    if (method === 'POST') {
      const added = (Array.isArray(body) ? body : [body]).map((row) => ({ ...row }));
      rows.push(...added);
      return { ok: true, status: 201, data: added.map(withPerson) };
    }
    if (method === 'PATCH') {
      const hit = rows.filter((row) => matches(row, params));
      hit.forEach((row) => Object.assign(row, body));
      return { ok: true, status: 200, data: hit.map(withPerson) };
    }
    if (method === 'DELETE') {
      const gone = rows.filter((row) => matches(row, params));
      db[table] = rows.filter((row) => !gone.includes(row));
      return { ok: true, status: 200, data: gone };
    }
    throw new Error(`fake database: unsupported method ${method}`);
  };

  const dispatcher = require(`${ROOT}routes/index`);

  async function call(method, url, { token = 'token-a', project = 'proj_a', body } = {}) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = method;
    req.url = url;
    req.headers = { host: 'localhost', 'content-type': 'application/json', cookie: `app_session=${token}`, 'x-project-id': project };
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

  const clientB = () => ({
    lead: JSON.stringify(db.contacts.find((row) => row.id === 'lead-b')),
    person: JSON.stringify(db.people.find((row) => row.id === 'p-b')),
  });

  return { db: () => db, call, contactQueries, clientB };
}

for (const people of [true, false]) {
  const mode = people ? 'people table live' : 'people table absent';

  // Without the fix: both clients' leads come back.
  test(`listing returns this project's leads and nobody else's (${mode})`, async () => {
    const app = load({ people });
    const answer = await app.call('GET', '/api/promo-leads');
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.json.data.map((lead) => lead.id), ['lead-a']);
  });

  // Without the fix: 200, and client B's lead (and shared profile) is rewritten.
  test(`another client's lead cannot be edited by its id (${mode})`, async () => {
    const app = load({ people });
    const before = app.clientB();
    const answer = await app.call('PUT', '/api/promo-leads/lead-b', { body: { first_name: 'Changed', phone: '000' } });
    assert.equal(answer.status, 404);
    assert.deepEqual(app.clientB(), before, 'client B\'s lead and profile are untouched');
  });

  // Without the fix: 200 "deleted", and the row is gone.
  test(`another client's lead cannot be deleted by its id (${mode})`, async () => {
    const app = load({ people });
    const answer = await app.call('DELETE', '/api/promo-leads/lead-b');
    assert.equal(answer.status, 404);
    assert.ok(app.db().contacts.some((row) => row.id === 'lead-b'), 'client B\'s lead is still there');
  });

  // The control: the same requests work on the caller's own lead, so the two
  // tests above are measuring the project and not a route that always refuses.
  test(`the caller's own lead can still be edited and deleted (${mode})`, async () => {
    const app = load({ people });
    const edited = await app.call('PUT', '/api/promo-leads/lead-a', { body: { status: 'contacted' } });
    assert.equal(edited.status, 200);
    assert.equal(edited.json.data.id, 'lead-a');
    const removed = await app.call('DELETE', '/api/promo-leads/lead-a');
    assert.equal(removed.status, 200);
    assert.ok(!app.db().contacts.some((row) => row.id === 'lead-a'));
  });

  // Without the fix: the new rows carry no project at all.
  test(`a new lead and an imported lead both carry the caller's project (${mode})`, async () => {
    const app = load({ people });
    const made = await app.call('POST', '/api/promo-leads', { body: { email: 'new@example.com', first_name: 'New' } });
    assert.equal(made.status, 201);
    const imported = await app.call('POST', '/api/promo-leads/import', { body: { contacts: [{ email: 'bulk@example.com', first_name: 'Bulk' }] } });
    assert.equal(imported.status, 200);

    const added = app.db().contacts.filter((row) => !['lead-a', 'lead-b'].includes(row.id));
    assert.equal(added.length, 2);
    for (const row of added) assert.equal(row.project_id, 'proj_a', `${row.email} is stamped with the project`);
  });

  // Without the fix: some query to the contacts table has no project in it.
  test(`every query a lead route sends to the contacts table names the project (${mode})`, async () => {
    const app = load({ people });
    await app.call('GET', '/api/promo-leads');
    await app.call('PUT', '/api/promo-leads/lead-b', { body: { first_name: 'X' } });
    await app.call('DELETE', '/api/promo-leads/lead-b');
    // The first query of all is the store asking whether the table HAS tenant
    // columns; it reads one row's column names and nothing else.
    const real = app.contactQueries.filter((q) => !q.query.startsWith('select=project_id,owner_user_id'));
    assert.ok(real.length >= 3);
    for (const q of real) assert.match(q.query, /project_id\.eq\.proj_a/, `${q.method} ${q.query}`);
  });
}

// Without the fix: the caller's number went straight to the database.
test('a request cannot ask for more than 5000 leads at once', async () => {
  const app = load({ people: true });
  await app.call('GET', '/api/promo-leads?limit=999999');
  const list = app.contactQueries.find((q) => q.method === 'GET' && q.query.includes('contact_type=eq.lead'));
  assert.match(list.query, /limit=5000(&|$)/);
  assert.ok(!list.query.includes('999999'));
});

test('with no project the lead routes refuse and never reach the contacts table', async () => {
  const app = load({ people: true });
  const { handle } = require(`${ROOT}routes/promoLeads`);
  for (const [method, pathname] of [['GET', '/api/promo-leads'], ['POST', '/api/promo-leads'], ['PUT', '/api/promo-leads/lead-b'], ['DELETE', '/api/promo-leads/lead-b'], ['POST', '/api/promo-leads/import']]) {
    const req = Readable.from([Buffer.from(JSON.stringify({ email: 'x@example.com', contacts: [{ email: 'y@example.com' }] }))]);
    Object.assign(req, { method, url: pathname, headers: { host: 'localhost' }, authUser: { id: 'u-a', role: 'user' }, projectContext: null });
    const out = { status: 0, body: '' };
    const res = { setHeader() {}, getHeader() {}, writeHead(s) { out.status = s; return this; }, set statusCode(s) { out.status = s; }, get statusCode() { return out.status; }, write(c) { out.body += c; }, end(c) { if (c) out.body += c; } };
    await handle(req, res, pathname, method);
    assert.equal(out.status, 400, `${method} ${pathname}`);
    assert.equal(JSON.parse(out.body).error.code, 'PROJECT_REQUIRED');
  }
  assert.equal(app.contactQueries.length, 0);
});

// The same action as POST /api/settings/database/fields (SC-1055); this older
// address must not be a way round it.
test('adding a database field through the old address needs a platform owner or admin', async () => {
  const app = load({ people: true });
  const member = await app.call('POST', '/api/promo-leads/database/fields', { body: { table: 'contacts', key: 'x', label: 'X' } });
  assert.equal(member.status, 403);
  const owner = await app.call('POST', '/api/promo-leads/database/fields', { token: 'token-owner', body: { table: 'contacts', key: 'x', label: 'X' } });
  assert.notEqual(owner.status, 403);
});

test('a client site admin session is never accepted on the old leads address', () => {
  load({ people: true });
  const { acceptsProjectAdminSession } = require(`${ROOT}lib/projectAdminApiAuth`);
  const req = { method: 'GET', url: '/api/promo-leads', headers: { host: 'localhost' } };
  assert.equal(acceptsProjectAdminSession('/api/promo-leads', { isPublicCrmRoute: false, method: 'GET', req }), false);
  assert.equal(acceptsProjectAdminSession('/api/promo-leads/lead-b', { isPublicCrmRoute: false, method: 'DELETE', req }), false);
  // The control: a route a site admin is meant to reach is still accepted.
  assert.equal(acceptsProjectAdminSession('/api/blog/posts', { isPublicCrmRoute: false, method: 'GET', req }), true);
});
