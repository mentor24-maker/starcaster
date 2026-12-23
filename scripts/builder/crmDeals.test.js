'use strict';

/** SC-1141: the sales pipeline's rules that need no database, and the store against a fake PostgREST. */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { normalizeFormHandling, isDefaultHandling } = require('../../lib/crmFormHandling');
const { eventsFromMoves } = require('../../lib/crmContactTimeline');
const { contactLabel } = require('../../routes/crmPipeline');

// A tiny in-memory PostgREST: just enough of select/insert/patch/delete on three tables.
function installFakeDb() {
  const supabase = require('../../lib/supabase');
  const tablesData = { crm_deal_stages: [], crm_deals: [], crm_deal_moves: [] };
  let missing = false;
  const originalQuery = supabase.sbQuery;
  const originalConfigured = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    if (missing) return { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } };
    const rows = tablesData[table];
    const params = new URLSearchParams(query);
    const match = (r) => [...params.entries()].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === decodeURIComponent(v.slice(3)));
    if (method === 'GET') return { ok: true, status: 200, data: rows.filter(match).map((r) => ({ ...r })) };
    if (method === 'POST') {
      const ignore = params.get('on_conflict');
      for (const r of body) {
        if (ignore && rows.some((x) => x.id === r.id)) continue;
        rows.push({ ...r });
      }
      return { ok: true, status: 201, data: body };
    }
    if (method === 'PATCH') {
      const hit = rows.filter(match);
      hit.forEach((r) => Object.assign(r, body));
      return { ok: true, status: 200, data: hit.map((r) => ({ ...r })) };
    }
    if (method === 'DELETE') {
      const hit = rows.filter(match);
      tablesData[table] = rows.filter((r) => !hit.includes(r));
      rows.length = 0; rows.push(...tablesData[table]);
      return { ok: true, status: 200, data: hit };
    }
    return { ok: false, status: 500, error: 'unexpected' };
  };
  return {
    data: tablesData,
    setMissing(v) { missing = v; },
    restore() { supabase.sbQuery = originalQuery; supabase.isConfigured = originalConfigured; },
  };
}

function freshStore() {
  delete require.cache[require.resolve('../../lib/crmDealsStore')];
  return require('../../lib/crmDealsStore');
}

const scope = { projectId: 'p1', userId: 'u1', userEmail: 'a@b.c' };

test('a form with no pipeline column is still a default form; one with a column is not', () => {
  assert.equal(normalizeFormHandling({}).pipelineStageId, '');
  assert.equal(isDefaultHandling({}), true);
  assert.equal(isDefaultHandling({ pipelineStageId: 'stg_1' }), false);
  assert.equal(normalizeFormHandling({ pipelineStageId: ' stg_1 ' }).pipelineStageId, 'stg_1');
});

test('a contact is named by name, then email, never by id', () => {
  assert.equal(contactLabel({ data: { first_name: 'Ada', last_name: 'Lovelace' }, email: 'x@y.z' }), 'Ada Lovelace');
  assert.equal(contactLabel({ data: {}, email: 'x@y.z' }), 'x@y.z');
  assert.equal(contactLabel({ data: {} }), 'Unnamed contact');
});

test('a move shows on the timeline with both column names', () => {
  const [moved, added] = eventsFromMoves([
    { id: 'm2', fromStageName: 'New lead', toStageName: 'Won', note: 'Moved by hand', createdAt: '2026-12-02T00:00:00Z', createdBy: 'a@b.c' },
    { id: 'm1', fromStageName: '', toStageName: 'New lead', note: 'Arrived from a booking', createdAt: '2026-12-01T00:00:00Z' },
  ]);
  assert.equal(moved.title, 'Moved from "New lead" to "Won" on the sales board');
  assert.equal(added.title, 'Added to the sales board in "New lead"');
  assert.equal(added.type, 'pipeline');
});

test('the first read seeds the default columns once, and a second read does not add more', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    const first = await store.listStages('c1', scope);
    assert.deepEqual(first.data.map((s) => s.name), ['New lead', 'Contacted', 'Proposal sent', 'Won', 'Lost']);
    const second = await store.listStages('c1', scope);
    assert.equal(second.data.length, 5);
    assert.equal(db.data.crm_deal_stages.every((r) => r.project_id === 'p1' && r.owner_user_id === 'u1'), true);
  } finally { db.restore(); }
});

test('a missing table says not set up and seeds nothing', async () => {
  const db = installFakeDb();
  try {
    db.setMissing(true);
    const store = freshStore();
    const res = await store.listStages('c1', scope);
    assert.equal(res.ok, false);
    assert.equal(res.notSetUp, true);
    assert.match(res.error, /not set up on this site/);
  } finally { db.restore(); }
});

test('moving a card writes the history, and a card cannot move to a column of another list', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    const made = await store.createDeal({ crmConfigId: 'c1', crmContactId: 'k1' }, scope);
    assert.equal(made.ok, true);
    assert.equal(made.historyRecorded, true);
    await store.listStages('c2', scope); // another list's columns
    const foreign = await store.moveDeal(made.data.id, 'stg_c2_won', scope);
    assert.equal(foreign.status, 400);
    const moved = await store.moveDeal(made.data.id, 'stg_c1_won', scope);
    assert.equal(moved.data.stageId, 'stg_c1_won');
    const history = await store.listMovesForContact('k1', scope);
    assert.deepEqual(history.data.map((m) => m.toStageName).sort(), ['New lead', 'Won']);
    // another project sees nothing
    const other = await store.moveDeal(made.data.id, 'stg_c1_won', { ...scope, projectId: 'p2' });
    assert.equal(other.status, 404);
  } finally { db.restore(); }
});

test('a form or booking drops a card once, in the form\'s column, and falls back when that column is gone', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    const a = await store.dropCardForContact({ crmConfigId: 'c1', crmContactId: 'k1', stageId: 'stg_c1_contacted', source: 'the form "Contact"' }, scope);
    assert.equal(a.dropped, true);
    assert.equal(db.data.crm_deals[0].stage_id, 'stg_c1_contacted');
    const again = await store.dropCardForContact({ crmConfigId: 'c1', crmContactId: 'k1', source: 'a booking' }, scope);
    assert.equal(again.dropped, false);
    assert.equal(db.data.crm_deals.length, 1);
    const gone = await store.dropCardForContact({ crmConfigId: 'c1', crmContactId: 'k2', stageId: 'deleted-stage' }, scope);
    assert.equal(gone.dropped, true);
    assert.equal(db.data.crm_deals.find((d) => d.crm_contact_id === 'k2').stage_id, 'stg_c1_new');
  } finally { db.restore(); }
});

test('a column holding cards cannot be deleted', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    await store.createDeal({ crmConfigId: 'c1', crmContactId: 'k1' }, scope);
    const busy = await store.deleteStage('stg_c1_new', scope);
    assert.equal(busy.status, 409);
    assert.match(busy.error, /still holds 1 card/);
    const empty = await store.deleteStage('stg_c1_lost', scope);
    assert.equal(empty.ok, true);
  } finally { db.restore(); }
});

test('deleting a contact removes its cards and history', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    await store.createDeal({ crmConfigId: 'c1', crmContactId: 'k1' }, scope);
    const gone = await store.deleteDealsForContact('k1', scope);
    assert.equal(gone.data.deleted, 1);
    assert.equal(db.data.crm_deals.length + db.data.crm_deal_moves.length, 0);
  } finally { db.restore(); }
});

test('a double-clicked Submit leaves one card, not two', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    const both = await Promise.all([
      store.dropCardForContact({ crmConfigId: 'c1', crmContactId: 'kd', source: 'a form' }, scope),
      store.dropCardForContact({ crmConfigId: 'c1', crmContactId: 'kd', source: 'a form' }, scope),
    ]);
    assert.equal(db.data.crm_deals.filter((d) => d.crm_contact_id === 'kd').length, 1);
    assert.equal(both.filter((r) => r.dropped).length, 1);
    // the losing card's "Added to the pipeline" history row goes with it
    assert.equal(db.data.crm_deal_moves.filter((m) => m.crm_contact_id === 'kd').length, 1);
  } finally { db.restore(); }
});

test('a hand-added second deal for the same person is allowed and keeps its title', async () => {
  const db = installFakeDb();
  try {
    const store = freshStore();
    const one = await store.createDeal({ crmConfigId: 'c1', crmContactId: 'k9', title: 'Website redesign' }, scope);
    const two = await store.createDeal({ crmConfigId: 'c1', crmContactId: 'k9', title: 'Logo' }, scope);
    assert.equal(one.ok && two.ok, true);
    assert.deepEqual(db.data.crm_deals.filter((d) => d.crm_contact_id === 'k9').map((d) => d.title).sort(), ['Logo', 'Website redesign']);
  } finally { db.restore(); }
});
