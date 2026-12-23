'use strict';

/** SC-1145: spreadsheet import and duplicate merge — pure rules, then writes against a fake database. */

const test = require('node:test');
const assert = require('node:assert/strict');

const MODULES = ['crmContactsStore', 'crmContactNotesStore', 'crmContactImport', 'crmContactMerge'];
function installFakeDb(failTable = '') {
  const supabase = require('../../lib/supabase');
  const tables = new Map();
  const rowsOf = (t) => { if (!tables.has(t)) tables.set(t, []); return tables.get(t); };
  const orig = { q: supabase.sbQuery, c: supabase.isConfigured };
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    const params = new URLSearchParams(query);
    const match = (r) => [...params.entries()].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === v.slice(3));
    const rows = rowsOf(table);
    if (method === 'PATCH' && table === failTable) return { ok: false, status: 500, error: 'boom' };
    if (method === 'GET') return { ok: true, status: 200, data: rows.filter(match).map((r) => ({ ...r })) };
    if (method === 'POST') { rows.push(...body.map((r) => ({ ...r }))); return { ok: true, status: 201, data: body.map((r) => ({ ...r })) }; }
    if (method === 'PATCH') { const hit = rows.filter(match); hit.forEach((r) => Object.assign(r, body)); return { ok: true, status: 200, data: hit.map((r) => ({ ...r })) }; }
    if (method === 'DELETE') { const hit = rows.filter(match); hit.forEach((r) => rows.splice(rows.indexOf(r), 1)); return { ok: true, status: 200, data: hit }; }
    return { ok: false, status: 500, error: 'unexpected' };
  };
  for (const m of MODULES) delete require.cache[require.resolve(`../../lib/${m}`)];
  return { rowsOf, restore() { supabase.sbQuery = orig.q; supabase.isConfigured = orig.c; for (const m of MODULES) delete require.cache[require.resolve(`../../lib/${m}`)]; } };
}

const imp = () => require('../../lib/crmContactImport');

// ── reading the file ────────────────────────────────────────────────────────
test('parseCsv handles quotes, a byte-order mark, Windows line ends, semicolons and blank lines', () => {
  const r = imp().parseCsv('﻿Email,Name\r\n"a@x.com","Smith, ""Jo"""\r\n\r\nb@x.com,Bo\r\n');
  assert.equal(r.ok, true);
  assert.deepEqual(r.headers, ['Email', 'Name']);
  assert.deepEqual(r.rows, [['a@x.com', 'Smith, "Jo"'], ['b@x.com', 'Bo']]);
  assert.deepEqual(imp().parseCsv('email;name\na@x.com;Al').rows, [['a@x.com', 'Al']]);
  assert.deepEqual(imp().parseCsv('email\tname\na@x.com\tAl').rows, [['a@x.com', 'Al']]);
});

test('parseCsv refuses what it cannot read, and says why', () => {
  assert.match(imp().parseCsv('').error, /empty/);
  assert.match(imp().parseCsv('email,name\n').error, /no people/);
  assert.match(imp().parseCsv('email,name\n"a@x.com,Al\nb@x.com,Bo').error, /never closed/);
  const big = `email\n${Array.from({ length: imp().MAX_ROWS + 1 }, (_, i) => `p${i}@x.com`).join('\n')}`;
  assert.match(imp().parseCsv(big).error, /at most 2000/);
});

test('columns are matched by their heading, each column and field once; the email must be chosen', () => {
  const config = { standardFields: ['first_name', 'phone'], customFields: [{ key: 'city', label: 'City' }] };
  const targets = imp().importTargets(config);
  const headers = ['E-mail', 'First Name', 'Mobile', 'City', 'Notes'];
  const m = imp().suggestMapping(headers, targets);
  assert.deepEqual(m, { email: 0, first_name: 1, phone: 2, city: 3 });
  assert.equal(imp().checkMapping({ first_name: 1 }, headers, targets).ok, false);
  assert.match(imp().checkMapping({ email: 0, phone: 0 }, headers, targets).error, /two fields/);
  assert.match(imp().checkMapping({ email: 9 }, headers, targets).error, /not in the file/);
  assert.match(imp().checkMapping({ email: 0, nope: 1 }, headers, targets).error, /not a field/);
  assert.equal(imp().checkMapping({ email: 0, phone: '' }, headers, targets).ok, true);
});

// ── the plan ────────────────────────────────────────────────────────────────
test('every row is counted once, and every skip names its line and reason', () => {
  const existing = [
    { id: 'c1', email: 'old@x.com', data: { phone: '555', city: '' }, tags: ['vip'] },
    { id: 'c2', email: 'same@x.com', data: { city: 'Delray' }, tags: ['Spring 26'] },
  ];
  const rows = [
    ['new@x.com', 'Ann', '', 'Miami'],            // 2 add
    ['OLD@x.com ', 'Ignored', '999', 'Delray'],   // 3 update: fills city; phone stays 555
    ['', 'No email', '', ''],                      // 4 skip
    ['not-an-email', 'Bad', '', ''],               // 5 skip
    ['new@x.com', 'Ann again', '', ''],            // 6 skip: repeats line 2
    ['same@x.com', '', '', 'Delray'],           // 7 skip: nothing new
  ];
  const mapping = { email: 0, first_name: 1, phone: 2, city: 3 };
  const plan = imp().planImport({ rows, mapping, existing, options: { tag: 'Spring 26' } });
  assert.deepEqual(plan.counts, { rows: 6, added: 1, updated: 1, skipped: 4 });
  assert.equal(plan.counts.added + plan.counts.updated + plan.counts.skipped, plan.counts.rows);
  assert.deepEqual(plan.adds[0].tags, ['Spring 26']);
  assert.equal(plan.adds[0].data.city, 'Miami');
  const u = plan.updates[0];
  assert.equal(u.id, 'c1');
  assert.equal(u.patch.data.phone, '555');          // an existing value is never overwritten
  assert.equal(u.patch.data.city, 'Delray');         // a blank is filled
  assert.deepEqual(u.patch.tags, ['vip', 'Spring 26']);
  assert.deepEqual(plan.skips.map((s) => s.line), [4, 5, 6, 7]);
  assert.match(plan.skips[0].reason, /no email/);
  assert.match(plan.skips[1].reason, /not an email address/);
  assert.match(plan.skips[2].reason, /line 2/);
  assert.match(plan.skips[3].reason, /nothing new/);
});

test('with updating switched off, people already in the list are skipped and named', () => {
  const plan = imp().planImport({ rows: [['old@x.com']], mapping: { email: 0 }, existing: [{ id: 'c1', email: 'old@x.com', data: {}, tags: [] }], options: { updateExisting: false } });
  assert.equal(plan.counts.updated, 0);
  assert.match(plan.skips[0].reason, /already in this CRM list/);
});

// ── writing ─────────────────────────────────────────────────────────────────
test('an import writes both tenant columns, confirms each chunk, and updates in place', async () => {
  const db = installFakeDb();
  try {
    const { runImport, planImport } = imp();
    const scope = { projectId: 'p1', userId: 'u1' };
    db.rowsOf('crm_contacts').push({ id: 'c1', crm_config_id: 'cfg', project_id: 'p1', email: 'old@x.com', data: {}, tags: [], source: '' });
    const plan = planImport({
      rows: [['a@x.com', 'A'], ['b@x.com', 'B'], ['old@x.com', 'O']], mapping: { email: 0, first_name: 1 },
      existing: [{ id: 'c1', email: 'old@x.com', data: {}, tags: [] }], options: {},
    });
    const out = await runImport({ config: { id: 'cfg' }, plan, scope, source: 'import: f.csv' });
    assert.equal(out.added.length, 2);
    assert.equal(out.updated.length, 1);
    assert.equal(out.failed.length, 0);
    const rows = db.rowsOf('crm_contacts');
    assert.equal(rows.length, 3);
    const a = rows.find((r) => r.email === 'a@x.com');
    assert.equal(a.project_id, 'p1');
    assert.equal(a.owner_user_id, 'u1');
    assert.equal(a.source, 'import: f.csv');
    assert.equal(rows.find((r) => r.id === 'c1').data.first_name, 'O');
  } finally { db.restore(); }
});

test('a refused chunk is retried one person at a time, and the one that fails is reported as NOT saved', async () => {
  const db = installFakeDb();
  try {
    const supabase = require('../../lib/supabase');
    const inner = supabase.sbQuery;
    supabase.sbQuery = async (args) => {
      if (args.method === 'POST' && Array.isArray(args.body) && args.body.length > 1) return { ok: false, status: 409, error: 'duplicate key' };
      if (args.method === 'POST' && args.body[0].email === 'bad@x.com') return { ok: false, status: 400, error: 'bad row' };
      return inner(args);
    };
    const { runImport, planImport } = imp();
    const plan = planImport({ rows: [['ok@x.com'], ['bad@x.com']], mapping: { email: 0 }, existing: [] });
    const out = await runImport({ config: { id: 'cfg' }, plan, scope: { projectId: 'p1', userId: 'u1' }, source: 'import' });
    assert.equal(out.added.length, 1);
    assert.equal(out.failed.length, 1);
    assert.equal(out.failed[0].email, 'bad@x.com');
    assert.match(out.failed[0].reason, /could not be saved/);
  } finally { db.restore(); }
});

// ── duplicates ──────────────────────────────────────────────────────────────
const person = (id, email, data = {}, extra = {}) => ({ id, email, data, tags: [], source: '', createdAt: `2026-01-0${id.replace(/\D/g, '') || 1}T00:00:00Z`, ...extra });
const mrg = () => require('../../lib/crmContactMerge');

test('duplicates: same email in any case, same phone, same full name; one word or different phones are not', () => {
  const list = [
    person('p1', 'Maria@x.com', { first_name: 'Maria', last_name: 'Lopez', phone: '(561) 555-0100' }),
    person('p2', ' maria@x.com', {}),
    person('p3', 'ml@y.com', { phone: '561-555-0100' }),
    person('p4', 'sam1@x.com', { name: 'Sam' }),
    person('p5', 'sam2@x.com', { name: 'Sam' }),
    person('p6', 'j1@x.com', { first_name: 'Jo', last_name: 'Park', phone: '5615550111' }),
    person('p7', 'j2@x.com', { first_name: 'Jo', last_name: 'Park', phone: '5615550222' }),
    person('p8', 'j3@x.com', { first_name: 'jo', last_name: 'PARK' }),
  ];
  const groups = mrg().findDuplicateGroups(list);
  const sets = groups.map((g) => g.contactIds.slice().sort().join(','));
  assert.ok(sets.includes('p1,p2,p3'));
  assert.ok(!sets.some((s) => s.includes('p4')), 'one word is not a person');
  const jo = groups.find((g) => g.contactIds.includes('p6'));
  assert.ok(jo && jo.contactIds.includes('p8') && !jo.contactIds.includes('p7') || (jo && !jo.contactIds.includes('p7')), 'different phones keep two Jos apart');
  assert.equal(groups.find((g) => g.contactIds.includes('p1')).strong, true);
  assert.equal(jo.strong, false);
  assert.match(jo.reasonText, /could be two different people/);
});

test('merged fields: the kept contact wins, blanks fill, tags combine, a different email is kept', () => {
  const m = mrg().mergedFields(
    { email: 'a@x.com', data: { first_name: 'Ann', phone: '' }, tags: ['vip'] },
    [{ email: 'b@x.com', data: { first_name: 'Anna', phone: '555', city: 'Delray' }, tags: ['VIP', 'tennis'] }],
  );
  assert.equal(m.email, 'a@x.com');
  assert.equal(m.data.first_name, 'Ann');
  assert.equal(m.data.phone, '555');
  assert.equal(m.data.city, 'Delray');
  assert.equal(m.data.other_emails, 'b@x.com');
  assert.deepEqual(m.tags, ['vip', 'tennis']);
});

// ── merging ─────────────────────────────────────────────────────────────────
function seedMerge(db) {
  const base = { project_id: 'p1' };
  db.rowsOf('crm_contacts').push(
    { id: 'keep', crm_config_id: 'cfg', ...base, email: 'a@x.com', data: { first_name: 'Ann' }, tags: ['vip'], source: '' },
    { id: 'dup', crm_config_id: 'cfg', ...base, email: 'b@x.com', data: { phone: '555' }, tags: ['tennis'], source: '' },
  );
  db.rowsOf('crm_form_submissions').push({ id: 's1', ...base, crm_contact_id: 'dup' }, { id: 's2', ...base, crm_contact_id: 'keep' });
  db.rowsOf('bookings').push({ id: 'b1', ...base, crm_contact_id: 'dup' });
  db.rowsOf('crm_contact_notes').push({ id: 'n1', ...base, crm_contact_id: 'dup' });
  db.rowsOf('crm_tasks').push({ id: 't1', ...base, crm_contact_id: 'dup' });
  db.rowsOf('crm_deal_moves').push({ id: 'm1', ...base, crm_contact_id: 'dup' });
  db.rowsOf('crm_deals').push({ id: 'd1', ...base, crm_contact_id: 'dup', stage_id: 'x' }, { id: 'd2', ...base, crm_contact_id: 'keep', stage_id: 'y' });
  db.rowsOf('crm_contact_unsubscribes').push({ id: 'u1', ...base, crm_contact_id: 'dup' });
  db.rowsOf('activity_items').push({ id: 'a1', ...base, linked_crm_contact_id: 'dup' });
}
const asContact = (r) => ({ id: r.id, email: r.email, data: r.data, tags: r.tags });

test('a merge points every kind of History at the kept contact, then removes the duplicate', async () => {
  const db = installFakeDb();
  try {
    seedMerge(db);
    const contacts = db.rowsOf('crm_contacts');
    const keep = asContact(contacts[0]); const dup = asContact(contacts[1]);
    const out = await mrg().mergeContacts({ keep, others: [dup], scope: { projectId: 'p1', userId: 'u1', userEmail: 'me@x.com' }, by: 'me@x.com' });
    assert.equal(out.ok, true, out.error);
    assert.deepEqual(db.rowsOf('crm_contacts').map((r) => r.id), ['keep']);
    const stillDup = ['crm_form_submissions', 'bookings', 'crm_contact_notes', 'crm_tasks', 'crm_deal_moves', 'crm_contact_unsubscribes']
      .filter((t) => db.rowsOf(t).some((r) => r.crm_contact_id === 'dup'));
    assert.deepEqual(stillDup, []);
    assert.equal(db.rowsOf('activity_items')[0].linked_crm_contact_id, 'keep');
    assert.equal(db.rowsOf('crm_form_submissions').filter((r) => r.crm_contact_id === 'keep').length, 2);
    // Both were on the board: one card stays (the kept person's), and its history was moved.
    assert.deepEqual(db.rowsOf('crm_deals').map((r) => r.id), ['d2']);
    assert.equal(db.rowsOf('crm_deal_moves')[0].crm_contact_id, 'keep');
    const kept = db.rowsOf('crm_contacts')[0];
    assert.equal(kept.data.phone, '555');
    assert.deepEqual(kept.tags, ['vip', 'tennis']);
    assert.equal(kept.data.other_emails, 'b@x.com');
    // The merge is itself written on History.
    assert.ok(db.rowsOf('crm_contact_notes').some((n) => /Merged with a duplicate/.test(n.body) && n.crm_contact_id === 'keep'));
  } finally { db.restore(); }
});

test('a duplicate whose only card is on the board brings the card across', async () => {
  const db = installFakeDb();
  try {
    seedMerge(db);
    db.rowsOf('crm_deals').splice(1, 1); // the kept person has no card
    const contacts = db.rowsOf('crm_contacts');
    const out = await mrg().mergeContacts({ keep: asContact(contacts[0]), others: [asContact(contacts[1])], scope: { projectId: 'p1', userId: 'u1' } });
    assert.equal(out.ok, true, out.error);
    assert.equal(db.rowsOf('crm_deals')[0].crm_contact_id, 'keep');
  } finally { db.restore(); }
});

test('if one step fails, the duplicate is NOT deleted and the failure is named', async () => {
  const db = installFakeDb('bookings');
  try {
    seedMerge(db);
    const contacts = db.rowsOf('crm_contacts');
    const out = await mrg().mergeContacts({ keep: asContact(contacts[0]), others: [asContact(contacts[1])], scope: { projectId: 'p1', userId: 'u1' } });
    assert.equal(out.ok, false);
    assert.match(out.error, /Bookings: boom/);
    assert.match(out.error, /NOT removed/);
    assert.equal(db.rowsOf('crm_contacts').length, 2, 'the duplicate is still there');
    assert.ok(db.rowsOf('bookings').some((r) => r.crm_contact_id === 'dup'), 'its booking was not lost');
  } finally { db.restore(); }
});

test('a table a site never set up is skipped, not a failure', async () => {
  const db = installFakeDb();
  try {
    seedMerge(db);
    const supabase = require('../../lib/supabase');
    const inner = supabase.sbQuery;
    supabase.sbQuery = async (args) => (args.table === 'crm_tasks' ? { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } } : inner(args));
    const contacts = db.rowsOf('crm_contacts');
    const out = await mrg().mergeContacts({ keep: asContact(contacts[0]), others: [asContact(contacts[1])], scope: { projectId: 'p1', userId: 'u1' } });
    assert.equal(out.ok, true, out.error);
    assert.ok(out.steps.some((s) => s.notSetUp));
  } finally { db.restore(); }
});

// ── review fixes (send-back round 1) ────────────────────────────────────────
function enforceOneEmailPerList(db) {
  const supabase = require('../../lib/supabase');
  const inner = supabase.sbQuery;
  supabase.sbQuery = async (args) => {
    if (args.method === 'PATCH' && args.table === 'crm_contacts' && args.body && args.body.email) {
      const id = new URLSearchParams(args.query).get('id').slice(3);
      const clash = db.rowsOf('crm_contacts').find((r) => r.id !== id && String(r.email || '').toLowerCase() === String(args.body.email).toLowerCase());
      if (clash) return { ok: false, status: 409, error: 'duplicate key value violates unique constraint idx_crm_contacts_email_per_config' };
    }
    return inner(args);
  };
}

test('a kept contact with no email can take the duplicate\'s email (the database allows one per list)', async () => {
  const db = installFakeDb();
  try {
    seedMerge(db);
    const contacts = db.rowsOf('crm_contacts');
    contacts[0].email = null;
    enforceOneEmailPerList(db);
    const out = await mrg().mergeContacts({ keep: asContact(contacts[0]), others: [asContact(contacts[1])], scope: { projectId: 'p1', userId: 'u1' } });
    assert.equal(out.ok, true, out.error);
    const rows = db.rowsOf('crm_contacts');
    assert.deepEqual(rows.map((r) => r.id), ['keep']);
    assert.equal(rows[0].email, 'b@x.com');
    assert.equal(rows[0].data.other_emails, undefined, 'the waiting copy is cleared once the email is on the contact');
  } finally { db.restore(); }
});

test('the hidden __crm_meta__ field is not offered as an import target', () => {
  const targets = imp().importTargets({ standardFields: ['phone'], customFields: [{ key: '__crm_meta__', label: '' }, { key: 'city', label: 'City' }] });
  assert.equal(targets.some((t) => t.key === '__crm_meta__'), false);
  assert.ok(targets.some((t) => t.key === 'city'));
});
