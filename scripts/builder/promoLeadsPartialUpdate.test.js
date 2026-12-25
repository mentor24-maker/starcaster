'use strict';

/**
 * SC-1171 — editing one box on a promo lead changes that box and nothing else.
 *
 * Drives the real dispatcher, the real PUT /api/promo-leads/:id route and the
 * real contacts store over a small fake database (the approach of
 * promoLeadsScope.test.js), holding one lead with every detail filled in.
 * Before the fix the route turned each field the request did not mention into
 * a blank and saved it, so a status edit emptied the name, company, phone,
 * source, notes, tags and custom fields.
 *
 * Run with the shared `people` table live (production today) and absent (the
 * older single-table path); the store takes a different route through each.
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
    people: [{ id: 'p-a', email: 'lead-a@example.com', first_name: 'Ann', last_name: 'Lead', phone: '555-0100', company: 'Initech' }],
    contacts: [
      {
        id: 'lead-a', project_id: 'proj_a', owner_user_id: 'u-a', contact_type: 'lead', person_id: 'p-a',
        email: 'lead-a@example.com', first_name: 'Ann', last_name: 'Lead', company: 'Initech', phone: '555-0100',
        source: 'webinar', status: 'new', notes: 'Met at the expo', tags: ['vip', 'expo'],
        custom_fields: { shirt: 'M', region: 'west' },
      },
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

  // The lead exactly as the Promo Leads grid would read it back.
  async function read() {
    const answer = await call('GET', '/api/promo-leads');
    return answer.json.data.find((lead) => lead.id === 'lead-a');
  }

  return { call, read };
}

for (const people of [true, false]) {
  const mode = people ? 'people table live' : 'people table absent';

  // Without the fix: every field but the status reads back blank.
  test(`changing only the status leaves every other detail alone (${mode})`, async () => {
    const app = load({ people });
    const before = await app.read();
    assert.equal(before.status, 'new');
    assert.ok(before.email && before.firstName && before.company && before.phone && before.notes, 'the fixture lead is fully filled in');

    const answer = await app.call('PUT', '/api/promo-leads/lead-a', { body: { status: 'contacted' } });
    assert.equal(answer.status, 200);

    const after = await app.read();
    assert.equal(after.status, 'contacted');
    assert.deepEqual({ ...after, status: 'new', updatedAt: null }, { ...before, updatedAt: null });
  });

  // Without the fix: the status, and everything else, is blanked.
  test(`changing only the company leaves the status and every other detail alone (${mode})`, async () => {
    const app = load({ people });
    const before = await app.read();
    const answer = await app.call('PUT', '/api/promo-leads/lead-a', { body: { company: 'Acme' } });
    assert.equal(answer.status, 200);
    const after = await app.read();
    assert.equal(after.company, 'Acme');
    assert.deepEqual({ ...after, company: before.company, updatedAt: null }, { ...before, updatedAt: null });
  });

  test(`a field sent as a blank string changes nothing (${mode})`, async () => {
    const app = load({ people });
    const before = await app.read();
    const answer = await app.call('PUT', '/api/promo-leads/lead-a', { body: { status: 'contacted', company: '', phone: '   ', notes: '' } });
    assert.equal(answer.status, 200);
    const after = await app.read();
    assert.equal(after.status, 'contacted');
    assert.equal(after.company, before.company);
    assert.equal(after.phone, before.phone);
    assert.equal(after.notes, before.notes);
  });

  // A grid edit of a custom column sends that column's own key. The route's
  // validation refuses a key it does not know (400) and saves nothing, so such
  // an edit is not saved, but it wipes nothing either.
  test(`an edit naming only an unknown key is refused and wipes nothing (${mode})`, async () => {
    const app = load({ people });
    const before = await app.read();
    const answer = await app.call('PUT', '/api/promo-leads/lead-a', { body: { shirt: 'XL' } });
    assert.equal(answer.status, 400);
    assert.deepEqual(await app.read(), before);
  });

  // The control: creating a lead keeps storing blanks for what was not sent.
  test(`creating a lead still stores the same values as before (${mode})`, async () => {
    const app = load({ people });
    const made = await app.call('POST', '/api/promo-leads', { body: { email: 'new@example.com', first_name: 'New', status: 'new' } });
    assert.equal(made.status, 201);
    assert.equal(made.json.data.email, 'new@example.com');
    assert.equal(made.json.data.firstName, 'New');
    assert.equal(made.json.data.status, 'new');
    assert.equal(made.json.data.contactType, 'lead');
  });
}
