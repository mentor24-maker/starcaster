'use strict';

/**
 * Emptying a box on the Contacts edit form removes the value (SC-1170), the
 * way SC-1168 does for Email. Runs the real route and store over an in-memory
 * database.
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
    contacts: [{ id: 'c1', person_id: 'p1', project_id: 'proj_a', owner_user_id: 'u1', email: null, contact_class: 'persona', tags: ['vip'], notes: 'call back' }],
    people: [{ id: 'p1', email: 'old@example.com', first_name: 'Ann', last_name: 'Lee', company: 'Acme', phone: '555-1234', website: 'https://a.example', notes: '' }],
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

test('PUT: null empties the boxes named, and only those', async () => {
  const res = await send('PUT', '/api/contacts/c1', { phone: null, company: null, tags: null, notes: null });
  assert.ok(res.status < 300, JSON.stringify(res));
  assert.equal(db.people[0].phone, '');
  assert.equal(db.people[0].company, '');
  assert.deepEqual(db.contacts[0].tags, []);
  assert.equal(db.contacts[0].notes, '');
  assert.equal(db.people[0].last_name, 'Lee', 'an untouched box keeps its value');
  assert.equal(db.people[0].website, 'https://a.example');
  assert.equal(db.people[0].email, 'old@example.com');
});

test('PUT: a blank string or a missing key changes nothing', async () => {
  for (const body of [{ firstName: 'Bea', phone: '' }, { firstName: 'Bea' }]) {
    reset();
    const res = await send('PUT', '/api/contacts/c1', body);
    assert.ok(res.status < 300, JSON.stringify(res));
    assert.equal(db.people[0].phone, '555-1234');
    assert.equal(db.people[0].company, 'Acme');
    assert.deepEqual(db.contacts[0].tags, ['vip']);
  }
});

test('PUT: a field the edit form does not show cannot be emptied with null', async () => {
  db.contacts[0].contact_type = 'lead';
  const res = await send('PUT', '/api/contacts/c1', { firstName: 'Ann', contactType: null });
  assert.ok(res.status < 300, JSON.stringify(res));
  assert.equal(db.contacts[0].contact_type, 'lead');
});

test('the edit form sends null only for a box that had a value and was emptied', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/contacts.js'), 'utf8');
  const start = src.indexOf('const CONTACT_CLEARABLE_BOXES');
  const end = src.indexOf('const NEEDS_SOMETHING_MSG');
  assert.ok(start > 0 && end > start);
  const make = new Function('toContactPayload', 'findContactById', `${src.slice(start, end)}; return toContactEditPayload;`);
  const form = (vals) => ({ elements: { namedItem: (n) => (n in vals ? { value: vals[n] } : null) } });
  const loaded = { phone: '555', company: '', tags: ['a'], city: 'X' };
  const fn = make(() => ({ firstName: 'Ann' }), () => loaded);
  const out = fn(form({ phone: '', company: '', tags: '', city: 'X' }), 'c1');
  assert.equal(out.phone, null);
  assert.equal(out.tags, null);
  assert.ok(!('company' in out), 'was already empty: not mentioned');
  assert.ok(!('city' in out), 'still filled: not cleared');
  assert.ok(!('website' in out), 'not on the form: not mentioned');
});

test('PUT: clearing all four of name, company and email is refused and changes nothing', async () => {
  const res = await send('PUT', '/api/contacts/c1', { firstName: null, lastName: null, company: null, email: null });
  assert.equal(res.status, 400, JSON.stringify(res));
  assert.match(JSON.stringify(res.json), /first name, last name, company or email/);
  assert.equal(db.people[0].first_name, 'Ann');
  assert.equal(db.people[0].company, 'Acme');
  assert.equal(db.people[0].email, 'old@example.com');
});

test('PUT: clearing three of the four still works, and so does clearing a phone alone', async () => {
  let res = await send('PUT', '/api/contacts/c1', { firstName: null, lastName: null, company: null, email: null });
  assert.equal(res.status, 400);
  reset();
  res = await send('PUT', '/api/contacts/c1', { firstName: null, lastName: null, company: null });
  assert.ok(res.status < 300, JSON.stringify(res));
  assert.equal(db.people[0].first_name, '');
  assert.equal(db.people[0].email, 'old@example.com');
  reset();
  res = await send('PUT', '/api/contacts/c1', { phone: null });
  assert.ok(res.status < 300, JSON.stringify(res));
});

test('the edit form compares against the contact it was filled from, even one not in the list', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/contacts.js'), 'utf8');
  const start = src.indexOf('const CONTACT_CLEARABLE_BOXES');
  const end = src.indexOf('const NEEDS_SOMETHING_MSG');
  const make = new Function('toContactPayload', 'findContactById', `${src.slice(start, end)}; return { fn: toContactEditPayload, set: (c) => { editFormContact = c; } };`);
  const form = (vals) => ({ elements: { namedItem: (n) => (n in vals ? { value: vals[n] } : null) } });
  const { fn, set } = make(() => ({}), () => null);
  assert.deepEqual(fn(form({ phone: '' }), 'c9'), {}, 'unknown contact: nothing to compare against');
  set({ id: 'c9', phone: '555' });
  assert.equal(fn(form({ phone: '' }), 'c9').phone, null);
  assert.ok(!('phone' in fn(form({ phone: '' }), 'other')), 'a different id is not the loaded contact');
});
