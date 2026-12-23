'use strict';

/**
 * CRM follow-up tasks (SC-1142, CRM overhaul 4 of 7): "Call Maria back Tuesday"
 * attached to a contact, with a due DAY and who it is for. Completed tasks show
 * on the contact's timeline (SC-1140). A form submission or a booking can add
 * one by itself.
 *
 * A task names its contact by id, never by a copy of a name (landmine 19).
 * Supabase only: a data/*.json fallback would vanish on Vercel (landmine 6),
 * and a refusal comes back as `{ ok: false }`, never as the caller's input
 * (landmine 15). Every function returns `{ ok, status, data, error }`. Both
 * tenant columns are written on every row directly (landmine 12).
 */

const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured } = require('./supabase');
const { isMissingTable } = require('./missingTable');

const STATUSES = ['open', 'done'];
const MAX_TITLE = 200;
const MAX_ASSIGNEE = 200;
const MAX_FOLLOW_UP_DAYS = 60;
const NOT_SET_UP = 'Follow-up tasks are not set up on this site yet';

function tables() {
  const cfg = tableConfig();
  return { tasks: cfg.crmTasks || 'crm_tasks', settings: cfg.crmTaskSettings || 'crm_task_settings' };
}
function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }
function fail(status, error, extra = {}) { return { ok: false, status, error, data: null, ...extra }; }
function rowBase(scope) { return { project_id: text(scope.projectId), owner_user_id: text(scope.userId) }; }

function gate(scope) {
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  if (!isConfigured()) return fail(503, 'Database is not configured');
  return null;
}

/** A failed database call as an envelope; a confirmed missing table says "not set up". */
function dbFailure(res, fallback) {
  if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
  return fail(res.status || 500, res.error || fallback);
}

/** "2026-12-24" → the same string if it is a real calendar day, else ''. */
function cleanDay(value) {
  const s = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
}

/** Add whole days to a calendar day string (UTC arithmetic, so no daylight-saving surprises). */
function addDays(day, n) {
  const d = new Date(`${cleanDay(day)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function cleanDays(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, MAX_FOLLOW_UP_DAYS);
}

function sanitize(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: text(row.id),
    crmConfigId: text(row.crm_config_id),
    crmContactId: text(row.crm_contact_id),
    title: text(row.title),
    dueDate: text(row.due_date).slice(0, 10),
    assignedTo: text(row.assigned_to),
    status: STATUSES.includes(row.status) ? row.status : 'open',
    completedAt: text(row.completed_at),
    completedBy: text(row.completed_by),
    source: text(row.source),
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
  };
}

// ── Tasks ───────────────────────────────────────────────────────────────────

/** Every task of one CRM list, open ones first by due day. `status` narrows to open or done. */
async function listTasks(configId, scope, { status = '' } = {}) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const cid = text(configId);
  if (!cid) return fail(400, 'configId is required', { data: [] });
  const only = STATUSES.includes(status) ? `&status=eq.${status}` : '';
  const res = await sbQuery({
    table: tables().tasks,
    query: `select=*&crm_config_id=eq.${enc(cid)}&project_id=eq.${enc(scope.projectId)}${only}&order=due_date.asc,created_at.asc&limit=2000`,
  });
  if (!res.ok) return { ...dbFailure(res, 'Failed to read the follow-ups'), data: [] };
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitize).filter(Boolean) };
}

/** Every task one contact holds, for the contact's own screen and timeline. */
async function listTasksForContact(contactId, scope, limit = 500) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const cap = Math.max(1, Math.min(Number(limit) || 500, 2000));
  const res = await sbQuery({
    table: tables().tasks,
    query: `select=*&crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&order=due_date.desc&limit=${cap}`,
  });
  if (!res.ok) return { ...dbFailure(res, 'Failed to read the follow-ups'), data: [] };
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitize).filter(Boolean) };
}

async function createTask(input, scope) {
  const configId = text(input?.crmConfigId);
  const contactId = text(input?.crmContactId);
  if (!configId || !contactId) return fail(400, 'crmConfigId and crmContactId are required');
  const title = text(input?.title).replace(/\s+/g, ' ');
  if (!title) return fail(400, 'Say what to do: the follow-up has no title');
  if (title.length > MAX_TITLE) return fail(400, `A follow-up title can be at most ${MAX_TITLE} characters`);
  const dueDate = cleanDay(input?.dueDate);
  if (!dueDate) return fail(400, 'Pick a due date, for example 2026-12-30');
  const assignedTo = text(input?.assignedTo);
  if (assignedTo.length > MAX_ASSIGNEE) return fail(400, `"Who it is for" can be at most ${MAX_ASSIGNEE} characters`);
  const refused = gate(scope);
  if (refused) return refused;
  const row = {
    id: nextId('crmtask'),
    ...rowBase(scope),
    crm_config_id: configId,
    crm_contact_id: contactId,
    title,
    due_date: dueDate,
    assigned_to: assignedTo,
    status: 'open',
    source: text(input?.source).slice(0, 200),
    created_by: text(scope.userEmail),
    created_at: new Date().toISOString(),
  };
  const res = await sbQuery({ method: 'POST', table: tables().tasks, query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) return dbFailure(res, 'Failed to save the follow-up');
  const saved = sanitize(Array.isArray(res.data) ? res.data[0] : res.data);
  return saved ? { ok: true, status: 201, data: saved } : fail(500, 'The follow-up was written but could not be read back');
}

/** Tick a task off (`done: true`) or reopen it. Who ticked it and when is kept. */
async function setTaskDone(taskId, done, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const finished = done === true;
  const res = await sbQuery({
    method: 'PATCH', table: tables().tasks,
    query: `id=eq.${enc(text(taskId))}&project_id=eq.${enc(scope.projectId)}&select=*`,
    headers: { Prefer: 'return=representation' },
    body: finished
      ? { status: 'done', completed_at: new Date().toISOString(), completed_by: text(scope.userEmail) }
      : { status: 'open', completed_at: null, completed_by: '' },
  });
  if (!res.ok) return dbFailure(res, 'Failed to update the follow-up');
  const saved = sanitize(Array.isArray(res.data) ? res.data[0] : null);
  return saved ? { ok: true, status: 200, data: saved } : fail(404, 'That follow-up does not exist');
}

async function deleteTask(taskId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE', table: tables().tasks,
    query: `id=eq.${enc(text(taskId))}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return dbFailure(res, 'Failed to remove the follow-up');
  if (!(Array.isArray(res.data) && res.data.length)) return fail(404, 'That follow-up does not exist');
  return { ok: true, status: 200, data: { deleted: true } };
}

/** Remove every task a contact holds: called when the contact is deleted. */
async function deleteTasksForContact(contactId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE', table: tables().tasks,
    query: `crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return { ok: true, status: 200, data: { deleted: 0 } }; // nothing was ever kept here
    return fail(res.status || 500, res.error || 'Failed to delete the follow-ups');
  }
  return { ok: true, status: 200, data: { deleted: Array.isArray(res.data) ? res.data.length : 0 } };
}

// ── Automatic follow-ups ────────────────────────────────────────────────────

/**
 * A form submission or a booking adds a follow-up for its contact. Never throws
 * and never blocks the visitor: the contact is already saved. `days` 0 means
 * the site did not ask for one. The same reason is never added twice while the
 * first is still open, so a visitor who sends the form three times is chased
 * once. Returns { added, why } so the caller and the tests can see what happened.
 */
async function addAutomaticFollowUp({ crmConfigId, crmContactId, title, days, from, source }, scope) {
  try {
    const n = cleanDays(days);
    if (!n) return { added: false, why: 'not asked for' };
    if (!text(crmContactId) || !text(crmConfigId)) return { added: false, why: 'no contact' };
    const base = cleanDay(from) || new Date().toISOString().slice(0, 10);
    const reason = text(source).slice(0, 200) || 'automatic';
    const existing = await sbQuery({
      table: tables().tasks,
      query: `select=id&crm_contact_id=eq.${enc(text(crmContactId))}&project_id=eq.${enc(scope.projectId)}&status=eq.open&source=eq.${enc(reason)}&limit=1`,
    });
    if (!existing.ok) {
      if (isMissingTable(existing.error, existing.raw)) return { added: false, why: 'follow-ups not set up' };
      console.error(`[crm tasks] could not check ${crmContactId} for an open follow-up: ${existing.error}`);
      return { added: false, why: 'could not read follow-ups' };
    }
    if (Array.isArray(existing.data) && existing.data.length) return { added: false, why: 'already open' };
    const made = await createTask({
      crmConfigId, crmContactId, title, dueDate: addDays(base, n), assignedTo: '', source: reason,
    }, { ...scope, userEmail: '' });
    if (!made.ok) {
      console.error(`[crm tasks] could not add a follow-up for ${crmContactId}: ${made.error}`);
      return { added: false, why: made.error };
    }
    return { added: true };
  } catch (err) {
    console.error('[crm tasks] adding a follow-up threw:', err?.message || err);
    return { added: false, why: 'error' };
  }
}

// ── Settings: should a booking add a follow-up? ─────────────────────────────

async function getSettings(configId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    table: tables().settings,
    query: `select=*&crm_config_id=eq.${enc(text(configId))}&project_id=eq.${enc(scope.projectId)}&limit=1`,
  });
  if (!res.ok) return dbFailure(res, 'Failed to read the follow-up settings');
  const row = Array.isArray(res.data) ? res.data[0] : null;
  return { ok: true, status: 200, data: { bookingFollowUpDays: cleanDays(row?.booking_follow_up_days) } };
}

/** Upsert: `merge-duplicates` is what makes the second save an update instead of a 409 (landmine 15). */
async function saveSettings(configId, input, scope) {
  const cid = text(configId);
  if (!cid) return fail(400, 'configId is required');
  const raw = Number(input?.bookingFollowUpDays);
  if (!Number.isFinite(raw) || raw < 0 || raw > MAX_FOLLOW_UP_DAYS) return fail(400, `Days must be a number from 0 to ${MAX_FOLLOW_UP_DAYS}`);
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'POST', table: tables().settings,
    query: 'on_conflict=id&select=*',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [{
      id: `cts_${cid}`,
      ...rowBase(scope),
      crm_config_id: cid,
      booking_follow_up_days: Math.floor(raw),
      updated_at: new Date().toISOString(),
    }],
  });
  if (!res.ok) return dbFailure(res, 'Failed to save the follow-up settings');
  const row = Array.isArray(res.data) ? res.data[0] : null;
  if (!row) return fail(500, 'The setting was written but could not be read back');
  return { ok: true, status: 200, data: { bookingFollowUpDays: cleanDays(row.booking_follow_up_days) } };
}

module.exports = {
  NOT_SET_UP, STATUSES, MAX_FOLLOW_UP_DAYS,
  cleanDay, addDays, cleanDays,
  listTasks, listTasksForContact, createTask, setTaskDone, deleteTask, deleteTasksForContact,
  addAutomaticFollowUp, getSettings, saveSettings,
};
