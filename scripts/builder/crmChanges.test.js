'use strict';

/**
 * SC-1157: edits to a contact are written to crm_changes and read back onto the
 * contact timeline. The real stores run against a tiny in-memory PostgREST.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

function installFakeDb() {
  const supabase = require('../../lib/supabase');
  const tables = { crm_contacts: [], crm_changes: [] };
  let changesMissing = false;
  let changesRefuse = false;
  const originalQuery = supabase.sbQuery;
  const originalConfigured = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    if (table === 'crm_changes' && changesMissing) return { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } };
    if (table === 'crm_changes' && changesRefuse && method === 'POST') return { ok: false, status: 500, error: 'disk is full' };
    const rows = tables[table];
    if (!rows) return { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } };
    const params = new URLSearchParams(query);
    const match = (r) => [...params.entries()].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === decodeURIComponent(v.slice(3)));
    if (method === 'GET') return { ok: true, status: 200, data: rows.filter(match).map((r) => ({ ...r })) };
    if (method === 'POST') { rows.push(...body.map((r) => ({ ...r }))); return { ok: true, status: 201, data: body.map((r) => ({ ...r })) }; }
    if (method === 'PATCH') { const hit = rows.filter(match); hit.forEach((r) => Object.assign(r, body)); return { ok: true, status: 200, data: hit.map((r) => ({ ...r })) }; }
    if (method === 'DELETE') {
      const hit = rows.filter(match);
      const keep = rows.filter((r) => !hit.includes(r));
      rows.length = 0; rows.push(...keep);
      return { ok: true, status: 200, data: hit };
    }
    return { ok: false, status: 500, error: 'unexpected' };
  };
  for (const f of ['crmChangesStore', 'crmContactsStore', 'crmContactTimeline']) delete require.cache[require.resolve(`../../lib/${f}`)];
  return {
    tables,
    setChangesMissing(v) { changesMissing = v; },
    setChangesRefuse(v) { changesRefuse = v; },
    restore() { supabase.sbQuery = originalQuery; supabase.isConfigured = originalConfigured; },
  };
}

const scope = { projectId: 'p1', userId: 'u1' };
function seed(db) {
  db.tables.crm_contacts.push({ id: 'k1', crm_config_id: 'c1', project_id: 'p1', owner_user_id: 'u1', email: 'a@b.c', data: { phone: '555-1234', first_name: 'Maria' }, source: 'form', tags: ['vip'], created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' });
}

test('diffContact names each changed field and ignores a blank that reads the same', () => {
  const { diffContact } = require('../../lib/crmChangesStore');
  const d = diffContact(
    { email: 'a@b.c', source: 'form', tags: ['a'], data: { phone: '1', first_name: 'M', note: '' } },
    { email: 'a@b.c', source: 'form', tags: ['a', 'b'], data: { phone: '2', first_name: 'M' } },
  );
  assert.deepEqual(d, [{ field: 'Tags', oldValue: 'a', newValue: 'a, b' }, { field: 'Phone', oldValue: '1', newValue: '2' }]);
});

test('editing one field records exactly one change with both tenant columns, and the timeline shows it', async () => {
  const db = installFakeDb();
  try {
    seed(db);
    const { updateContact } = require('../../lib/crmContactsStore');
    const out = await updateContact('k1', { data: { phone: '555-9999', first_name: 'Maria' } }, scope, { changedBy: 'staff@x.com' });
    assert.equal(out.data.phone, '555-9999');
    assert.equal(db.tables.crm_changes.length, 1);
    const row = db.tables.crm_changes[0];
    assert.equal(row.project_id, 'p1');
    assert.equal(row.owner_user_id, 'u1');
    assert.equal(row.crm_contact_id, 'k1');
    assert.equal(row.field, 'Phone');
    assert.equal(row.old_value, '555-1234');
    assert.equal(row.new_value, '555-9999');
    assert.equal(row.created_by, 'staff@x.com');

    const { loadTimeline } = require('../../lib/crmContactTimeline');
    const t = await loadTimeline({ id: 'k1', email: 'a@b.c' }, scope);
    const ev = t.events.find((e) => e.type === 'change');
    assert.equal(ev.title, 'Changed Phone from "555-1234" to "555-9999"');
    assert.equal(ev.by, 'staff@x.com');
    assert.ok(ev.at);
    assert.ok(t.sources.some((s) => s.key === 'changes' && s.ok));
  } finally { db.restore(); }
});

test('three fields in one save record three changes; saving the same values again records none', async () => {
  const db = installFakeDb();
  try {
    seed(db);
    const { updateContact } = require('../../lib/crmContactsStore');
    await updateContact('k1', { email: 'new@b.c', source: 'import', data: { phone: '555-1234', first_name: 'Maria' } }, scope, { changedBy: 's@x.com' });
    assert.equal(db.tables.crm_changes.length, 2); // email + source
    await updateContact('k1', { data: { phone: '555-0000', first_name: 'Mary' } }, scope, { changedBy: 's@x.com' });
    assert.equal(db.tables.crm_changes.length, 4);
    const before = db.tables.crm_changes.length;
    await updateContact('k1', { data: { phone: '555-0000', first_name: 'Mary' } }, scope, { changedBy: 's@x.com' });
    assert.equal(db.tables.crm_changes.length, before);
  } finally { db.restore(); }
});

test('a save with no signed-in user (an import, a merge) records nothing', async () => {
  const db = installFakeDb();
  try {
    seed(db);
    const { updateContact } = require('../../lib/crmContactsStore');
    await updateContact('k1', { source: 'import' }, scope);
    assert.equal(db.tables.crm_changes.length, 0);
  } finally { db.restore(); }
});

test('with no crm_changes table the contact still saves and the timeline skips Changes', async () => {
  const db = installFakeDb();
  try {
    seed(db);
    db.setChangesMissing(true);
    const { updateContact } = require('../../lib/crmContactsStore');
    const out = await updateContact('k1', { source: 'import' }, scope, { changedBy: 's@x.com' });
    assert.equal(out.source, 'import');
    const { loadTimeline } = require('../../lib/crmContactTimeline');
    const t = await loadTimeline({ id: 'k1', email: 'a@b.c' }, scope);
    const src = t.sources.find((s) => s.key === 'changes');
    assert.equal(src.skipped, true);
  } finally { db.restore(); }
});

test('a refused change write never blocks the save, is logged with its reason, and invents no entry', async () => {
  const db = installFakeDb();
  const logged = [];
  const origError = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    seed(db);
    db.setChangesRefuse(true);
    const { updateContact } = require('../../lib/crmContactsStore');
    const out = await updateContact('k1', { source: 'import' }, scope, { changedBy: 's@x.com' });
    console.error = origError;
    assert.equal(out.source, 'import');
    assert.equal(db.tables.crm_changes.length, 0);
    assert.ok(logged.some((l) => /disk is full/.test(l)), logged.join('|'));
    const { loadTimeline } = require('../../lib/crmContactTimeline');
    const t = await loadTimeline({ id: 'k1', email: 'a@b.c' }, scope);
    assert.equal(t.events.filter((e) => e.type === 'change').length, 0);
  } finally { console.error = origError; db.restore(); }
});

test('deleting a contact removes its change rows, and a merge lists the table to carry over', async () => {
  const db = installFakeDb();
  try {
    seed(db);
    const { updateContact } = require('../../lib/crmContactsStore');
    await updateContact('k1', { source: 'import' }, scope, { changedBy: 's@x.com' });
    const { deleteChangesForContact } = require('../../lib/crmChangesStore');
    const gone = await deleteChangesForContact('k1', scope);
    assert.equal(gone.data.deleted, 1);
    assert.equal(db.tables.crm_changes.length, 0);
    const { pointerTables } = require('../../lib/crmContactMerge');
    assert.ok(pointerTables().some((p) => p.name === 'crm_changes' && p.col === 'crm_contact_id'));
  } finally { db.restore(); }
});
