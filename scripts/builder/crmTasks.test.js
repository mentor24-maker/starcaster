'use strict';

/** SC-1142: follow-up tasks — the store against a fake PostgREST, plus the rules that need no database. */

const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeFormHandling, isDefaultHandling } = require('../../lib/crmFormHandling');
const { eventsFromTasks } = require('../../lib/crmContactTimeline');

// A tiny in-memory PostgREST: select/insert(upsert)/patch/delete on two tables.
function installFakeDb() {
  const supabase = require('../../lib/supabase');
  const tablesData = { crm_tasks: [], crm_task_settings: [] };
  let missing = false;
  const originalQuery = supabase.sbQuery;
  const originalConfigured = supabase.isConfigured;
  supabase.isConfigured = () => true;
  supabase.sbQuery = async ({ method = 'GET', table, query = '', body, headers = {} }) => {
    if (missing) return { ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } };
    const rows = tablesData[table];
    const params = new URLSearchParams(query);
    const match = (r) => [...params.entries()].every(([k, v]) => !v.startsWith('eq.') || String(r[k]) === decodeURIComponent(v.slice(3)));
    if (method === 'GET') {
      const limit = Number(params.get('limit')) || Infinity;
      // the real database sorts by `order` first; oldest-due-first is what the store asks for open tasks
      const sorted = rows.filter(match).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) * (/due_date\.desc/.test(params.get('order') || '') ? -1 : 1));
      return { ok: true, status: 200, data: sorted.slice(0, limit).map((r) => ({ ...r })) };
    }
    if (method === 'POST') {
      const merge = /merge-duplicates/.test(headers.Prefer || '');
      const out = [];
      for (const r of body) {
        const at = rows.findIndex((x) => x.id === r.id);
        if (at >= 0) {
          if (!merge) return { ok: false, status: 409, error: 'duplicate key' }; // PostgREST: 409 unless asked to merge (landmine 15)
          Object.assign(rows[at], r); out.push({ ...rows[at] });
        } else { rows.push({ ...r }); out.push({ ...r }); }
      }
      return { ok: true, status: 201, data: out };
    }
    if (method === 'PATCH') {
      const hit = rows.filter(match);
      hit.forEach((r) => Object.assign(r, body));
      return { ok: true, status: 200, data: hit.map((r) => ({ ...r })) };
    }
    if (method === 'DELETE') {
      const hit = rows.filter(match);
      const keep = rows.filter((r) => !hit.includes(r));
      rows.length = 0; rows.push(...keep);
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
  delete require.cache[require.resolve('../../lib/crmTasksStore')];
  return require('../../lib/crmTasksStore');
}

const scope = { projectId: 'p1', userId: 'u1', userEmail: 'a@b.c' };
const input = { crmConfigId: 'c1', crmContactId: 'k1', title: 'Call Maria back', dueDate: '2026-12-30', assignedTo: 'a@b.c' };

test('a form with no follow-up days is still a default form; one with days is not', () => {
  assert.equal(normalizeFormHandling({}).followUpDays, 0);
  assert.equal(isDefaultHandling({}), true);
  assert.equal(isDefaultHandling({ followUpDays: 3 }), false);
  assert.equal(normalizeFormHandling({ followUpDays: '3' }).followUpDays, 3);
  assert.equal(normalizeFormHandling({ followUpDays: 999 }).followUpDays, 60);
  assert.equal(normalizeFormHandling({ followUpDays: -4 }).followUpDays, 0);
});

test('calendar days: real days only, and adding days crosses month and year ends', () => {
  const s = freshStore();
  assert.equal(s.cleanDay('2026-02-30'), '');
  assert.equal(s.cleanDay('tomorrow'), '');
  assert.equal(s.cleanDay('2026-12-30'), '2026-12-30');
  assert.equal(s.addDays('2026-12-30', 3), '2027-01-02');
});

test('a task needs a title and a real due day, and is stamped with both tenant columns', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    assert.equal((await s.createTask({ ...input, title: '  ' }, scope)).status, 400);
    assert.equal((await s.createTask({ ...input, dueDate: '' }, scope)).status, 400);
    assert.equal((await s.createTask({ ...input, dueDate: '2026-13-01' }, scope)).status, 400);
    assert.equal(db.data.crm_tasks.length, 0);
    const made = await s.createTask(input, scope);
    assert.equal(made.ok, true);
    assert.equal(made.data.status, 'open');
    assert.equal(db.data.crm_tasks[0].project_id, 'p1');
    assert.equal(db.data.crm_tasks[0].owner_user_id, 'u1');
  } finally { db.restore(); }
});

test('ticking a task keeps who and when, reopening clears them, and another project cannot touch it', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    const made = await s.createTask(input, scope);
    const done = await s.setTaskDone(made.data.id, true, scope);
    assert.equal(done.data.status, 'done');
    assert.equal(done.data.completedBy, 'a@b.c');
    assert.ok(done.data.completedAt);
    const reopened = await s.setTaskDone(made.data.id, false, scope);
    assert.equal(reopened.data.status, 'open');
    assert.equal(reopened.data.completedAt, '');
    assert.equal((await s.setTaskDone(made.data.id, true, { ...scope, projectId: 'p2' })).status, 404);
    assert.equal((await s.deleteTask(made.data.id, { ...scope, projectId: 'p2' })).status, 404);
  } finally { db.restore(); }
});

test('only completed tasks appear on the contact timeline', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    const a = await s.createTask(input, scope);
    await s.createTask({ ...input, title: 'Still to do' }, scope);
    await s.setTaskDone(a.data.id, true, scope);
    const rows = await s.listTasksForContact('k1', scope);
    const events = eventsFromTasks(rows.data);
    assert.equal(events.length, 1);
    assert.equal(events[0].title, 'Follow-up done: Call Maria back');
    assert.equal(events[0].type, 'task');
  } finally { db.restore(); }
});

test('an automatic follow-up is due N days later, is skipped when not asked for, and is never added twice while open', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    const off = await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k1', title: 'x', days: 0, source: 'a form' }, scope);
    assert.deepEqual([off.added, db.data.crm_tasks.length], [false, 0]);
    const a = await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Follow up', days: 2, from: '2026-12-30', source: 'a booking' }, scope);
    assert.equal(a.added, true);
    assert.equal(db.data.crm_tasks[0].due_date, '2027-01-01');
    const again = await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Follow up', days: 2, source: 'a booking' }, scope);
    assert.deepEqual([again.added, again.why, db.data.crm_tasks.length], [false, 'already open', 1]);
    // once it is done, the next booking is chased again
    await s.setTaskDone(db.data.crm_tasks[0].id, true, scope);
    const next = await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k1', title: 'Follow up', days: 2, source: 'a booking' }, scope);
    assert.equal(next.added, true);
  } finally { db.restore(); }
});

test('an evening meeting or form send is counted from the site\'s day, not the UTC day', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    // 6pm Mountain on Dec 23 is 01:00 UTC on Dec 24: "in 1 day" is the 24th, not the 25th.
    assert.equal(s.dayInZone('2026-12-24T01:00:00.000Z', 'America/Denver'), '2026-12-23');
    await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k1', title: 'x', days: 1, from: '2026-12-24T01:00:00.000Z', timeZone: 'America/Denver', source: 'a booking' }, scope);
    assert.equal(db.data.crm_tasks[0].due_date, '2026-12-24');
    // a form sent at 7pm Mountain (no calendar, so America/Denver) counts from the 23rd too
    await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k2', title: 'y', days: 1, now: new Date('2026-12-24T02:00:00Z'), source: 'a form' }, scope);
    assert.equal(db.data.crm_tasks[1].due_date, '2026-12-24');
  } finally { db.restore(); }
});

test('ticking a task that is already done leaves who and when untouched', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    const made = await s.createTask(input, scope);
    const first = await s.setTaskDone(made.data.id, true, { ...scope, userEmail: 'first@b.c' });
    const second = await s.setTaskDone(made.data.id, true, { ...scope, userEmail: 'second@b.c' });
    assert.equal(second.ok, true);
    assert.equal(second.data.completedBy, 'first@b.c');
    assert.equal(second.data.completedAt, first.data.completedAt);
  } finally { db.restore(); }
});

test('a site with no tasks table says not set up, and an automatic follow-up never throws', async () => {
  const db = installFakeDb();
  try {
    db.setMissing(true);
    const s = freshStore();
    const listed = await s.listTasks('c1', scope);
    assert.equal(listed.notSetUp, true);
    assert.match(listed.error, /not set up on this site/);
    const auto = await s.addAutomaticFollowUp({ crmConfigId: 'c1', crmContactId: 'k1', title: 'x', days: 2, source: 'a form' }, scope);
    assert.equal(auto.added, false);
    assert.equal((await s.deleteTasksForContact('k1', scope)).ok, true);
  } finally { db.restore(); }
});

test('saving the booking setting twice updates the one row instead of failing', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    assert.equal((await s.getSettings('c1', scope)).data.bookingFollowUpDays, 0);
    assert.equal((await s.saveSettings('c1', { bookingFollowUpDays: 3 }, scope)).data.bookingFollowUpDays, 3);
    const second = await s.saveSettings('c1', { bookingFollowUpDays: 7 }, scope);
    assert.equal(second.ok, true);
    assert.equal(db.data.crm_task_settings.length, 1);
    assert.equal((await s.getSettings('c1', scope)).data.bookingFollowUpDays, 7);
    assert.equal((await s.saveSettings('c1', { bookingFollowUpDays: 400 }, scope)).status, 400);
    assert.equal(db.data.crm_task_settings[0].owner_user_id, 'u1');
  } finally { db.restore(); }
});

test('deleting a contact removes its tasks', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    await s.createTask(input, scope);
    await s.createTask({ ...input, crmContactId: 'k2' }, scope);
    const gone = await s.deleteTasksForContact('k1', scope);
    assert.equal(gone.data.deleted, 1);
    assert.equal(db.data.crm_tasks.length, 1);
  } finally { db.restore(); }
});

test('old finished tasks never push open follow-ups off the list, and a hit cap is reported', async () => {
  const db = installFakeDb();
  try {
    const s = freshStore();
    const row = (id, due, status) => ({ id, project_id: 'p1', owner_user_id: 'u1', crm_config_id: 'c1', crm_contact_id: 'k1', title: id, due_date: due, status });
    for (let i = 0; i < 2001; i += 1) db.data.crm_tasks.push(row(`old${i}`, '2020-01-01', 'done'));
    db.data.crm_tasks.push(row('new1', '2026-12-30', 'open'));
    const listed = await s.listTasks('c1', scope);
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.data.filter((t) => t.status === 'open').map((t) => t.id), ['new1'], 'the open follow-up is listed');
    assert.equal(listed.cappedOpen, false);
    assert.equal(listed.cappedDone, true, 'the finished list hit its limit and says so');
  } finally { db.restore(); }
});
