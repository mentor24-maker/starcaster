'use strict';

/** SC-1144: Find — the matching rules, saved lists and bulk actions against a fake database. */

const test = require('node:test');
const assert = require('node:assert/strict');
const q = require('../../lib/crmContactQuery');

const DAY = 86400000;
const now = Date.parse('2026-12-23T12:00:00Z');
const iso = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
const c = (id, email, extra = {}) => ({ id, email, data: { first_name: id }, tags: [], source: '', createdAt: iso(10), ...extra });
const people = [
  c('maria', 'maria@x.com', { tags: ['Junior Tennis'], createdAt: iso(5) }),
  c('bo', 'bo@x.com', { tags: ['adult'], createdAt: iso(200), data: { first_name: 'bo', city: 'Delray' } }),
  c('cy', 'cy@x.com', { tags: [], createdAt: iso(40) }),
];
const ctx = {
  now,
  stageByContact: new Map([['maria', 'stg_won']]),
  lastBooking: new Map([['id:maria', now - 30 * DAY], ['email:bo@x.com', now - 400 * DAY]]),
};
const ids = (r) => r.matches.map((x) => x.id);

test('tag, stage and booking conditions combine with all / any', () => {
  const rules = [
    { field: 'tags', op: 'has_tag', value: 'junior tennis' },
    { field: 'booked', op: 'within_days', value: '90' },
  ];
  assert.deepEqual(ids(q.runFilter(people, { match: 'all', rules }, ctx)), ['maria']);
  assert.deepEqual(ids(q.runFilter(people, { match: 'any', rules: [rules[0], { field: 'stage', op: 'is_empty' }] }, ctx)), ['maria', 'bo', 'cy']);
  assert.deepEqual(ids(q.runFilter(people, { rules: [{ field: 'stage', op: 'is', value: 'stg_won' }] }, ctx)), ['maria']);
});

test('joined and last-booking windows are measured from now; never-booked is its own question', () => {
  assert.deepEqual(ids(q.runFilter(people, { rules: [{ field: 'created', op: 'within_days', value: '30' }] }, ctx)), ['maria']);
  assert.deepEqual(ids(q.runFilter(people, { rules: [{ field: 'created', op: 'older_than_days', value: '100' }] }, ctx)), ['bo']);
  assert.deepEqual(ids(q.runFilter(people, { rules: [{ field: 'booked', op: 'is_empty' }] }, ctx)), ['cy']);
  assert.deepEqual(ids(q.runFilter(people, { rules: [{ field: 'booked', op: 'within_days', value: '500' }] }, ctx)), ['maria', 'bo']);
});

test('search and any field condition read the contact data', () => {
  assert.deepEqual(ids(q.runFilter(people, { search: 'delray' }, ctx)), ['bo']);
  assert.deepEqual(ids(q.runFilter(people, { rules: [{ field: 'city', op: 'equals', value: 'DELRAY' }] }, ctx)), ['bo']);
});

test('a rule that cannot be understood is refused, never skipped', () => {
  assert.equal(q.runFilter(people, { rules: [{ field: 'tags', op: 'contains', value: 'x' }] }, ctx).ok, false);
  assert.equal(q.runFilter(people, { rules: [{ field: 'tags', op: 'has_tag', value: '' }] }, ctx).ok, false);
  assert.equal(q.runFilter(people, { rules: [{ field: 'created', op: 'within_days', value: 'soon' }] }, ctx).ok, false);
});

test('a filter that finds nobody names the value that matched nothing', () => {
  const r = q.runFilter(people, { rules: [{ field: 'tags', op: 'has_tag', value: 'golf' }] }, ctx);
  assert.equal(r.matches.length, 0);
  assert.match(r.explanation, /Nobody matches: Tags has the tag "golf"/);
  const s = q.runFilter(people, { search: 'zzz' }, ctx);
  assert.match(s.explanation, /contain "zzz"/);
  const both = q.runFilter(people, { rules: [{ field: 'tags', op: 'has_tag', value: 'adult' }, { field: 'stage', op: 'is', value: 'stg_won' }] }, ctx, { stageNames: { stg_won: 'Won' } });
  assert.match(both.explanation, /Each condition finds somebody, but no one fits all/);
  assert.match(q.runFilter([], {}, ctx).explanation, /no contacts yet/);
});

test('tag helpers ignore capitalisation', () => {
  assert.deepEqual(q.withTag(['VIP'], 'vip'), ['VIP']);
  assert.deepEqual(q.withoutTag(['VIP', 'a'], 'vip'), ['a']);
  assert.deepEqual(q.tagCounts(people).map((t) => t.tag), ['adult', 'Junior Tennis']);
});

// ── saved lists against a fake PostgREST ────────────────────────────────────
function freshStore() {
  delete require.cache[require.resolve('../../lib/crmSavedListsStore')];
  return require('../../lib/crmSavedListsStore');
}

function installFakeDb() {
  const supabase = require('../../lib/supabase');
  const rows = [];
  const origQ = supabase.sbQuery; const origC = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', query = '', body }) => {
    const params = new URLSearchParams(query);
    const match = (r) => [...params.entries()].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === v.slice(3));
    if (method === 'GET') return { ok: true, status: 200, data: rows.filter(match).map((r) => ({ ...r })) };
    if (method === 'POST') { rows.push(...body.map((r) => ({ ...r }))); return { ok: true, status: 201, data: body.map((r) => ({ ...r })) }; }
    if (method === 'PATCH') { const hit = rows.filter(match); hit.forEach((r) => Object.assign(r, body)); return { ok: true, status: 200, data: hit.map((r) => ({ ...r })) }; }
    if (method === 'DELETE') { const hit = rows.filter(match); hit.forEach((r) => rows.splice(rows.indexOf(r), 1)); return { ok: true, status: 200, data: hit }; }
    return { ok: false, status: 500, error: 'unexpected' };
  };
  return { rows, restore() { supabase.sbQuery = origQ; supabase.isConfigured = origC; } };
}

test('a saved list keeps the rule, writes both tenant columns, and is scoped to its project', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    const scope = { projectId: 'p1', userId: 'u1', userEmail: 'a@b.c' };
    const made = await store.createList({ crmConfigId: 'c1', name: ' Junior  tennis ', filter: { rules: [{ field: 'tags', op: 'has_tag', value: 'junior tennis' }] } }, scope);
    assert.equal(made.ok, true);
    assert.equal(made.data.name, 'Junior tennis');
    assert.equal(db.rows[0].project_id, 'p1');
    assert.equal(db.rows[0].owner_user_id, 'u1');
    assert.equal((await store.createList({ crmConfigId: 'c1', name: 'junior TENNIS', filter: {} }, scope)).status, 409);
    assert.equal((await store.createList({ crmConfigId: 'c1', name: 'Bad', filter: { rules: [{ field: 'tags', op: 'nope', value: 'x' }] } }, scope)).status, 400);
    assert.equal((await store.listLists('c1', { projectId: 'p2', userId: 'u2' })).data.length, 0);
    const upd = await store.updateList(made.data.id, { filter: { search: 'x' } }, scope);
    assert.equal(upd.data.filter.search, 'x');
    assert.equal((await store.deleteList(made.data.id, { projectId: 'p2' })).status, 404);
    assert.equal((await store.deleteList(made.data.id, scope)).ok, true);
  } finally { db.restore(); }
});

test('a stored filter that cannot be read comes back unreadable, not as everyone', async () => {
  const db = installFakeDb();
  try {
    db.rows.push({ id: 'l1', project_id: 'p1', crm_config_id: 'c1', name: 'Old', filter: { rules: [{ field: 'x', op: 'weird', value: 'y' }] } });
    const got = await freshStore().getList('l1', { projectId: 'p1' });
    assert.equal(got.data.filter, null);
    assert.match(got.data.filterError, /Condition 1/);
  } finally { db.restore(); }
});

// ── bulk ────────────────────────────────────────────────────────────────────
test('bulk tag reports each person; a failure for one never hides the rest', async () => {
  const contactsStore = require('../../lib/crmContactsStore');
  const orig = contactsStore.updateContact;
  contactsStore.updateContact = async (id, patch) => (id === 'cy' ? null : { id, ...patch });
  try {
    delete require.cache[require.resolve('../../lib/crmFindService')];
    const svc = require('../../lib/crmFindService');
    const out = await svc.applyBulk({ config: { id: 'c1' }, scope: { projectId: 'p1' }, contacts: people, action: 'add_tag', tag: 'Junior Tennis' });
    assert.equal(out.succeeded, 2);
    assert.equal(out.failed, 1);
    assert.equal(out.results.find((r) => r.id === 'maria').detail, 'already tagged');
    assert.equal(out.results.find((r) => r.id === 'cy').ok, false);
    assert.equal((await svc.applyBulk({ config: { id: 'c1' }, scope: {}, contacts: people, action: 'add_tag', tag: '' })).status, 400);
    assert.equal((await svc.applyBulk({ config: { id: 'c1' }, scope: {}, contacts: people, action: 'nuke' })).status, 400);
  } finally { contactsStore.updateContact = orig; delete require.cache[require.resolve('../../lib/crmFindService')]; }
});

test('bulk email stops above the cap and names who was unsubscribed', async () => {
  delete require.cache[require.resolve('../../lib/crmFindService')];
  const svc = require('../../lib/crmFindService');
  const many = Array.from({ length: 101 }, (_, i) => c(`p${i}`, `p${i}@x.com`));
  assert.equal((await svc.applyBulk({ config: { id: 'c1' }, scope: {}, contacts: many, action: 'email', send: async () => ({ ok: true }) })).status, 400);
  const out = await svc.applyBulk({
    config: { id: 'c1' }, scope: {}, contacts: people, action: 'email',
    send: async (p) => (p.id === 'bo' ? { ok: false, unsubscribed: true, error: 'x' } : { ok: true, data: { logged: true } }),
  });
  assert.equal(out.failed, 1);
  assert.equal(out.results.find((r) => r.id === 'bo').detail, 'has unsubscribed');
});

test('export details: field values, newest History date, and unreadable History is never "no activity" (SC-1156)', async () => {
  const timeline = require('../../lib/crmContactTimeline');
  const orig = timeline.loadTimeline;
  delete require.cache[require.resolve('../../lib/crmFindService')];
  timeline.loadTimeline = async (contact) => {
    if (contact.id === 'ann') return { sources: [{ ok: true, label: 'Notes' }], events: [{ at: '2026-12-01T10:00:00Z' }, { at: '2026-12-09T10:00:00Z' }] };
    if (contact.id === 'bob') return { sources: [{ ok: true, label: 'Notes' }], events: [] };
    if (contact.id === 'cat') return { sources: [{ ok: false, label: 'Notes', error: 'down' }, { ok: false, skipped: true, label: 'Tasks' }], events: [] };
    throw new Error('boom');
  };
  try {
    const service = require('../../lib/crmFindService');
    const config = { id: 'cfg', customFields: [{ key: 'company', label: 'Company' }, { key: 'surface', label: 'Surface' }], standardFields: ['phone'] };
    const mk = (id, data = {}) => ({ id, email: `${id}@x.com`, data, tags: [] });
    const out = await service.exportDetails({ config, scope: {}, stages: [], contacts: [mk('ann', { company: 'Acme', surface: ['Clay', 'Grass'] }), mk('bob'), mk('cat'), mk('dee')] });
    assert.deepEqual(out.columns, [{ key: 'company', label: 'Company' }, { key: 'surface', label: 'Surface' }]);
    assert.equal(out.people.ann.values.surface, 'Clay, Grass'); // a list reads the way Find reads it
    assert.equal(out.people.ann.values.company, 'Acme');
    assert.equal(out.people.ann.lastActivity, '2026-12-09T10:00:00.000Z');
    assert.equal(out.people.bob.lastActivity, '');
    assert.deepEqual(out.people.bob.unread, []);
    assert.deepEqual(out.people.cat.unread, ['Notes']); // a skipped source is not unreadable
    assert.deepEqual(out.people.dee.unread, ['History']); // a throw is reported, not swallowed
  } finally { timeline.loadTimeline = orig; delete require.cache[require.resolve('../../lib/crmFindService')]; }
});
