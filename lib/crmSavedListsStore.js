'use strict';

/**
 * CRM saved lists (SC-1144, CRM overhaul 6 of 7): a name plus a FILTER, never a
 * copy of the people, so a list updates itself whenever it is opened. The
 * filter is cleaned by lib/crmContactQuery.js before it is kept, and a rule
 * that cannot be understood is refused rather than dropped.
 *
 * Supabase only (landmine 6), a refusal is `{ ok: false }` and never the
 * caller's own input (landmine 15), and both tenant columns are written on
 * every row (landmine 12). Every function returns `{ ok, status, data, error }`.
 */

const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured } = require('./supabase');
const { isMissingTable } = require('./missingTable');
const { normalizeFilter } = require('./crmContactQuery');

const MAX_NAME = 120;
const MAX_LISTS = 200;
const NOT_SET_UP = 'Saved lists are not set up on this site yet';

function table() { return tableConfig().crmSavedLists || 'crm_saved_lists'; }
function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }
function fail(status, error, extra = {}) { return { ok: false, status, error, data: null, ...extra }; }

function gate(scope) {
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  if (!isConfigured()) return fail(503, 'Database is not configured');
  return null;
}

function dbFailure(res, fallback) {
  if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
  return fail(res.status || 500, res.error || fallback);
}

function sanitize(row) {
  if (!row || typeof row !== 'object') return null;
  const normalized = normalizeFilter(row.filter);
  return {
    id: text(row.id),
    crmConfigId: text(row.crm_config_id),
    name: text(row.name),
    // A stored filter that no longer reads cleanly is shown as unreadable, never as "everyone".
    filter: normalized.ok ? normalized.filter : null,
    filterError: normalized.ok ? '' : normalized.error,
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

async function listLists(configId, scope) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const cid = text(configId);
  if (!cid) return fail(400, 'configId is required', { data: [] });
  const res = await sbQuery({
    table: table(),
    query: `select=*&crm_config_id=eq.${enc(cid)}&project_id=eq.${enc(scope.projectId)}&order=name.asc&limit=${MAX_LISTS}`,
  });
  if (!res.ok) return { ...dbFailure(res, 'Failed to read the saved lists'), data: [] };
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitize).filter(Boolean) };
}

async function getList(id, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({ table: table(), query: `select=*&id=eq.${enc(text(id))}&project_id=eq.${enc(scope.projectId)}&limit=1` });
  if (!res.ok) return dbFailure(res, 'Failed to read the saved list');
  const row = sanitize(Array.isArray(res.data) ? res.data[0] : null);
  return row ? { ok: true, status: 200, data: row } : fail(404, 'That list does not exist');
}

function cleanName(value) {
  const name = text(value).replace(/\s+/g, ' ');
  if (!name) return { error: 'Give the list a name' };
  if (name.length > MAX_NAME) return { error: `A list name can be at most ${MAX_NAME} characters` };
  return { name };
}

async function nameTaken(configId, name, scope, exceptId = '') {
  const res = await sbQuery({
    table: table(),
    query: `select=id,name&crm_config_id=eq.${enc(configId)}&project_id=eq.${enc(scope.projectId)}&limit=${MAX_LISTS}`,
  });
  if (!res.ok) return { failed: dbFailure(res, 'Failed to check the list names') };
  const clash = (Array.isArray(res.data) ? res.data : []).some((r) => text(r.name).toLowerCase() === name.toLowerCase() && text(r.id) !== exceptId);
  return { taken: clash };
}

async function createList(input, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const configId = text(input?.crmConfigId);
  if (!configId) return fail(400, 'crmConfigId is required');
  const named = cleanName(input?.name);
  if (named.error) return fail(400, named.error);
  const filter = normalizeFilter(input?.filter);
  if (!filter.ok) return fail(400, filter.error);
  const clash = await nameTaken(configId, named.name, scope);
  if (clash.failed) return clash.failed;
  if (clash.taken) return fail(409, `You already have a list called "${named.name}"`);
  const now = new Date().toISOString();
  const row = {
    id: nextId('crmlist'),
    project_id: text(scope.projectId),
    owner_user_id: text(scope.userId),
    crm_config_id: configId,
    name: named.name,
    filter: filter.filter,
    created_by: text(scope.userEmail),
    created_at: now,
    updated_at: now,
  };
  const res = await sbQuery({ method: 'POST', table: table(), query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) return dbFailure(res, 'Failed to save the list');
  const saved = sanitize(Array.isArray(res.data) ? res.data[0] : res.data);
  return saved ? { ok: true, status: 201, data: saved } : fail(500, 'The list was written but could not be read back');
}

/** Rename a list and/or replace its filter. Only what is given changes. */
async function updateList(id, input, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const current = await getList(id, scope);
  if (!current.ok) return current;
  const patch = { updated_at: new Date().toISOString() };
  if (input?.name !== undefined) {
    const named = cleanName(input.name);
    if (named.error) return fail(400, named.error);
    const clash = await nameTaken(current.data.crmConfigId, named.name, scope, current.data.id);
    if (clash.failed) return clash.failed;
    if (clash.taken) return fail(409, `You already have a list called "${named.name}"`);
    patch.name = named.name;
  }
  if (input?.filter !== undefined) {
    const filter = normalizeFilter(input.filter);
    if (!filter.ok) return fail(400, filter.error);
    patch.filter = filter.filter;
  }
  const res = await sbQuery({
    method: 'PATCH', table: table(),
    query: `id=eq.${enc(current.data.id)}&project_id=eq.${enc(scope.projectId)}&select=*`,
    headers: { Prefer: 'return=representation' }, body: patch,
  });
  if (!res.ok) return dbFailure(res, 'Failed to update the list');
  const saved = sanitize(Array.isArray(res.data) ? res.data[0] : null);
  return saved ? { ok: true, status: 200, data: saved } : fail(404, 'That list does not exist');
}

async function deleteList(id, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE', table: table(),
    query: `id=eq.${enc(text(id))}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return dbFailure(res, 'Failed to delete the list');
  if (!(Array.isArray(res.data) && res.data.length)) return fail(404, 'That list does not exist');
  return { ok: true, status: 200, data: { deleted: true } };
}

module.exports = { MAX_NAME, NOT_SET_UP, listLists, getList, createList, updateList, deleteList };
