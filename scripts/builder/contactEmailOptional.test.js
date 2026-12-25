'use strict';

/**
 * A contact does not need an email (SC-1168): the Contacts forms let one be
 * saved without it, and emptying the box clears the address everywhere it is
 * kept. Runs the real route and store over an in-memory database.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..', '..');
let db;
const reset = () => {
  db = {
    contacts: [{ id: 'c1', person_id: 'p1', project_id: 'proj_a', owner_user_id: 'u1', email: 'old@example.com', contact_class: 'persona' }],
    people: [{ id: 'p1', email: 'old@example.com', first_name: 'Ann' }],
  };
};

const supabaseFile = require.resolve('../../lib/supabase.js');
const real = require(supabaseFile);
require.cache[supabaseFile].exports = {
  ...real,
  isConfigured: () => true,
  sbQuery: async ({ method = 'GET', table, query = '', body }) => {
    const rows = db[table];
    if (!rows) return { ok: true, status: 200, data: [] };
    const id = decodeURIComponent((String(query).match(/(?:^|&)id=eq\.([^&]+)/) || [])[1] || '');
    const hit = rows.filter((r) => !id || r.id === id);
    if (method === 'PATCH') hit.forEach((r) => Object.assign(r, body));
    if (method === 'POST') { hit.length = 0; for (const r of body) { rows.push({ ...r }); hit.push(rows[rows.length - 1]); } }
    const data = hit.map((r) => (table === 'contacts' ? { ...r, people: db.people.find((p) => p.id === r.person_id) || null } : { ...r }));
    return { ok: true, status: 200, data };
  },
};
const { updateContact, getContact } = require('../../lib/ContactsStore.js');
const { handle } = require('../../routes/contacts.js');

const SCOPE = { projectId: 'proj_a', userId: 'u1' };

async function send(method, pathname, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url: pathname, headers: { 'x-project-id': 'proj_a', 'content-type': 'application/json' }, authUser: { id: 'u1' }, projectScope: SCOPE });
  const out = { status: 0, text: '' };
  const res = {
    setHeader() {}, getHeader() {},
    writeHead(status) { out.status = status; return res; },
    end(text) { out.text = String(text || ''); if (!out.status) out.status = res.statusCode || 200; },
  };
  await handle(req, res, pathname, method);
  return { status: out.status, json: JSON.parse(out.text || '{}') };
}

test.beforeEach(reset);

test('no contact form on the Contacts screen requires an email', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/pages/contacts.html'), 'utf8');
  const boxes = html.match(/<input[^>]*name="email"[^>]*>/g) || [];
  assert.equal(boxes.length, 3, 'the add, edit and clone forms');
  for (const box of boxes) assert.doesNotMatch(box, /\brequired\b/);
});

test('emptying the email clears it on the person and on the contact row', async () => {
  const res = await updateContact('c1', { firstName: 'Ann', email: null, notes: 'x' }, SCOPE);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(db.people[0].email, null);
  assert.equal(db.contacts[0].email, null);
  assert.equal((await getContact('c1', SCOPE)).data.email, null);
});

test('PUT: null clears the email, a blank or missing one leaves it, a bad one is refused', async () => {
  const cleared = await send('PUT', '/api/contacts/c1', { firstName: 'Ann', email: null });
  assert.ok(cleared.status < 300, JSON.stringify(cleared));
  assert.equal(db.people[0].email, null);

  reset();
  for (const body of [{ firstName: 'Bea' }, { firstName: 'Bea', email: '' }]) {
    const kept = await send('PUT', '/api/contacts/c1', body);
    assert.ok(kept.status < 300, JSON.stringify(kept));
    assert.equal(db.people[0].email, 'old@example.com');
    assert.equal(db.people[0].first_name, 'Bea');
  }

  const bad = await send('PUT', '/api/contacts/c1', { email: 'not-an-address' });
  assert.equal(bad.status, 400);
  assert.equal(db.people[0].email, 'old@example.com');
});

test('POST: a contact is created with no email', async () => {
  const made = await send('POST', '/api/contacts', { firstName: 'Cy', contactType: '', contactClass: 'persona' });
  assert.equal(made.status, 201, JSON.stringify(made));
  assert.equal(db.people.at(-1).first_name, 'Cy');
  assert.equal(db.people.at(-1).email ?? null, null);
});

test('POST: a contact with no name, company or email is refused', async () => {
  const before = db.people.length;
  const res = await send('POST', '/api/contacts', { contactType: '', contactClass: 'persona' });
  assert.equal(res.status, 400);
  assert.equal(db.people.length, before);
});

test('PUT: a JSON null body is a 400, not a 500', async () => {
  const res = await send('PUT', '/api/contacts/c1', null);
  assert.ok(res.status >= 400 && res.status < 500, JSON.stringify(res));
});

test('PUT /api/promo-leads with no email leaves the stored address alone', async () => {
  const { handle: leads } = require('../../routes/promoLeads.js');
  const req = Readable.from([Buffer.from(JSON.stringify({ status: 'contacted' }))]);
  Object.assign(req, { method: 'PUT', url: '/api/promo-leads/c1', headers: { 'x-project-id': 'proj_a', 'content-type': 'application/json' }, authUser: { id: "u1" }, projectContext: { project: { id: "proj_a" }, projects: [{ id: "proj_a" }] } });
  const out = { status: 0 };
  const res = { setHeader() {}, getHeader() {}, end() { out.status = res.statusCode; } };
  await leads(req, res, '/api/promo-leads/c1', 'PUT');
  assert.equal(out.status, 200);
  assert.equal(db.people[0].email, 'old@example.com');
  assert.equal(db.contacts[0].email, 'old@example.com');
});
