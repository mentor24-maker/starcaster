'use strict';

/**
 * SC-1165: removing a sales-board card, and adding, reopening or deleting a
 * follow-up by hand, are written to crm_changes and show on the contact timeline
 * with who and when. The real stores run against a tiny in-memory PostgREST.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const STORES = ['crmChangesStore', 'crmDealsStore', 'crmTasksStore', 'crmContactTimeline'];

function installFakeDb() {
  const supabase = require('../../lib/supabase');
  const tables = { crm_deal_stages: [], crm_deals: [], crm_deal_moves: [], crm_tasks: [], crm_task_settings: [], crm_changes: [], crm_contacts: [] };
  let changesRefuse = false;
  let readsRefuse = false;
  const originalQuery = supabase.sbQuery;
  const originalConfigured = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body }) => {
    if (table === 'crm_changes' && changesRefuse && method === 'POST') return { ok: false, status: 500, error: 'disk is full' };
    if (readsRefuse && method === 'GET' && table !== 'crm_changes') return { ok: false, status: 500, error: 'read failed' };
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
  for (const f of STORES) delete require.cache[require.resolve(`../../lib/${f}`)];
  return {
    tables,
    setChangesRefuse(v) { changesRefuse = v; },
    setReadsRefuse(v) { readsRefuse = v; },
    restore() { supabase.sbQuery = originalQuery; supabase.isConfigured = originalConfigured; },
  };
}

const scope = { projectId: 'p1', userId: 'u1', userEmail: 'staff@x.com' };
const contact = { id: 'k1', email: 'a@b.c' };
const taskInput = { crmConfigId: 'c1', crmContactId: 'k1', title: 'Call back', dueDate: '2026-12-30' };

async function timelineChanges() {
  const { loadTimeline } = require('../../lib/crmContactTimeline');
  const t = await loadTimeline(contact, scope);
  return t.events.filter((e) => e.type === 'change');
}

test('removing a card records one entry naming it, with both tenant columns, who and when', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    const made = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Roof job' }, scope);
    assert.equal(made.ok, true);
    assert.equal((await deals.deleteDeal(made.data.id, scope)).ok, true);
    assert.equal(db.tables.crm_changes.length, 1);
    const row = db.tables.crm_changes[0];
    assert.equal(row.project_id, 'p1');
    assert.equal(row.owner_user_id, 'u1');
    assert.equal(row.crm_contact_id, 'k1');
    assert.equal(row.record_kind, 'deal');
    assert.equal(row.record_id, made.data.id);
    const [ev, ...rest] = await timelineChanges();
    assert.equal(rest.length, 0);
    assert.equal(ev.title, 'Removed the card "Roof job" from the sales board');
    assert.equal(ev.by, 'staff@x.com');
    assert.ok(ev.at);
  } finally { db.restore(); }
});

test('removing a card that does not exist is still a 404 and records nothing', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    assert.equal((await deals.deleteDeal('nope', scope)).status, 404);
    assert.equal(db.tables.crm_changes.length, 0);
  } finally { db.restore(); }
});

test('a card moved between columns shows on the timeline exactly once, from the board history, with who and when', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    const made = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1' }, scope);
    await deals.moveDeal(made.data.id, 'stg_c1_won', scope);
    assert.equal(db.tables.crm_changes.length, 0);
    const { loadTimeline } = require('../../lib/crmContactTimeline');
    const t = await loadTimeline(contact, scope);
    const moved = t.events.filter((e) => e.title === 'Moved from "New lead" to "Won" on the sales board');
    assert.equal(moved.length, 1);
    assert.equal(moved[0].by, 'staff@x.com');
    assert.ok(moved[0].at);
    assert.equal(t.events.filter((e) => e.type === 'change').length, 0);
  } finally { db.restore(); }
});

test('a follow-up added by hand, reopened and deleted each leave one entry; an automatic one leaves none', async () => {
  const db = installFakeDb();
  try {
    const tasks = require('../../lib/crmTasksStore');
    const made = await tasks.createTask(taskInput, scope);
    assert.equal(made.ok, true);
    await tasks.setTaskDone(made.data.id, true, scope);
    assert.equal(db.tables.crm_changes.length, 1, 'finishing one is already on the timeline as "Follow-up done"');
    await tasks.setTaskDone(made.data.id, false, scope);
    assert.equal((await tasks.deleteTask(made.data.id, scope)).ok, true);
    await tasks.createTask({ ...taskInput, title: 'Auto one' }, { ...scope, userEmail: '' });
    const titles = db.tables.crm_changes.map((r) => r.field);
    assert.deepEqual(titles, ['Follow-up added: Call back', 'Follow-up reopened: Call back', 'Follow-up deleted: Call back']);
    for (const r of db.tables.crm_changes) {
      assert.equal(r.project_id, 'p1');
      assert.equal(r.owner_user_id, 'u1');
      assert.equal(r.record_kind, 'task');
      assert.equal(r.record_id, made.data.id);
    }
    const evs = await timelineChanges();
    assert.equal(evs.length, 3);
    assert.ok(evs.every((e) => e.by === 'staff@x.com' && e.at));
  } finally { db.restore(); }
});

test('a refused change record never blocks the card or follow-up change, is logged with its reason, and invents no entry', async () => {
  const db = installFakeDb();
  const logged = [];
  const original = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const deals = require('../../lib/crmDealsStore');
    const tasks = require('../../lib/crmTasksStore');
    const card = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Roof job' }, scope);
    const task = await tasks.createTask(taskInput, scope);
    const beforeCount = db.tables.crm_changes.length;
    db.setChangesRefuse(true);
    assert.equal((await deals.deleteDeal(card.data.id, scope)).ok, true);
    assert.equal(db.tables.crm_deals.length, 0);
    assert.equal((await tasks.deleteTask(task.data.id, scope)).ok, true);
    assert.equal((await tasks.createTask({ ...taskInput, title: 'Another' }, scope)).ok, true);
    assert.equal(db.tables.crm_changes.length, beforeCount);
    assert.equal(logged.filter((l) => /disk is full/.test(l)).length, 3);
    assert.equal((await timelineChanges()).length, beforeCount);
  } finally { console.error = original; db.restore(); }
});

test('a card this request made and undid (the double-drop rollback) leaves no entry', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    const made = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Twin' }, scope);
    assert.equal((await deals.deleteDeal(made.data.id, scope, { record: false })).ok, true);
    assert.equal(db.tables.crm_changes.length, 0);
  } finally { db.restore(); }
});

test('reopening a follow-up that is already open records nothing and hands the row back', async () => {
  const db = installFakeDb();
  try {
    const tasks = require('../../lib/crmTasksStore');
    const made = await tasks.createTask(taskInput, scope);
    const again = await tasks.setTaskDone(made.data.id, false, scope);
    assert.equal(again.ok, true);
    assert.equal(again.data.status, 'open');
    await tasks.setTaskDone(made.data.id, false, scope);
    assert.deepEqual(db.tables.crm_changes.map((r) => r.field), ['Follow-up added: Call back']);
    await tasks.setTaskDone(made.data.id, true, scope);
    await tasks.setTaskDone(made.data.id, false, scope);
    await tasks.setTaskDone(made.data.id, false, scope);
    assert.deepEqual(db.tables.crm_changes.map((r) => r.field), ['Follow-up added: Call back', 'Follow-up reopened: Call back']);
  } finally { db.restore(); }
});

test('removing a card or follow-up still records its line when every read fails: the line comes from the DELETE itself', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    const tasks = require('../../lib/crmTasksStore');
    const card = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Roof job' }, scope);
    const task = await tasks.createTask(taskInput, scope);
    db.setReadsRefuse(true);
    assert.equal((await deals.deleteDeal(card.data.id, scope)).ok, true);
    assert.equal((await tasks.deleteTask(task.data.id, scope)).ok, true);
    const fields = db.tables.crm_changes.map((r) => r.field);
    assert.ok(fields.includes('Removed the card "Roof job" from the sales board'));
    assert.ok(fields.includes('Follow-up deleted: Call back'));
  } finally { db.restore(); }
});

test('a long title is shortened before the sentence is built, so the line is whole and under 200 characters', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    const tasks = require('../../lib/crmTasksStore');
    const long = 'x'.repeat(190);
    const card = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1', title: long }, scope);
    await deals.deleteDeal(card.data.id, scope);
    await tasks.createTask({ ...taskInput, title: long }, scope);
    const [removed, added] = db.tables.crm_changes.map((r) => r.field);
    assert.match(removed, /^Removed the card "x+…" from the sales board$/);
    assert.ok(removed.length < 200);
    assert.match(added, /^Follow-up added: x+…$/);
  } finally { db.restore(); }
});

test('a card with no title reads as the contact\'s card, not "untitled"', async () => {
  const db = installFakeDb();
  try {
    const deals = require('../../lib/crmDealsStore');
    const card = await deals.createDeal({ crmConfigId: 'c1', crmContactId: 'k1' }, scope);
    await deals.deleteDeal(card.data.id, scope);
    assert.deepEqual(db.tables.crm_changes.map((r) => r.field), ["Removed this contact's card from the sales board"]);
  } finally { db.restore(); }
});
