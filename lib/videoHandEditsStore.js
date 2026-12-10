'use strict';

/**
 * video_hand_edits — edits made by hand in the video editor (SC-966).
 *
 * Table: docs/SQL/video_hand_edits_setup.sql. A row is a list of decisions,
 * checked by lib/handEditList.js before anything is written. The database
 * keeps a copy of every save in video_hand_edit_versions (a trigger).
 *
 * Every function needs a project, and filters on it itself rather than relying
 * only on the shared tenant helpers, which return an unfiltered query when
 * their probe of the table fails.
 *
 * Every function returns the `{ ok, status, data }` envelope (DOCTRINE 5.10).
 */

const { sbQuery, tableConfig } = require('./supabase');
const { getSourceById } = require('./videoSourcesStore');
const { resolveLimit } = require('./storeLimit');
const { checkShape, checkHandEdit, sourceIdsOf } = require('./handEditList');

const COLUMNS = 'id,project_id,owner_user_id,name,format_version,items,created_at,updated_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_PROJECT = { ok: false, status: 400, error: 'No active project' };
const NOT_FOUND = { ok: false, status: 404, error: 'That edit does not exist in this project' };

function table() {
  return tableConfig().videoHandEdits;
}

const projectOf = (scope) => String(scope?.projectId || '').trim();
const userOf = (scope) => String(scope?.userId || '').trim();
const inProject = (scope) => `project_id=eq.${encodeURIComponent(projectOf(scope))}`;
const firstRow = (data) => (Array.isArray(data) ? data[0] : data);

function rowToEdit(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    ownerUserId: row.owner_user_id || '',
    name: row.name,
    formatVersion: row.format_version,
    items: Array.isArray(row.items) ? row.items : [],
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

/**
 * The input checked in full, with each recording it uses read from THIS
 * project. A recording that is not there is left out and the check names the
 * clip; a database that could not answer is returned as itself.
 */
async function checked(input, scope) {
  const shape = checkShape(input);
  if (!shape.ok) return shape;
  const recordings = new Map();
  for (const id of sourceIdsOf(shape.value.items)) {
    if (!UUID_RE.test(id)) continue;
    const found = await getSourceById(id, scope);
    if (!found.ok && found.status !== 404) return found;
    if (found.ok) recordings.set(id, found.data);
  }
  return checkHandEdit(input, { projectId: projectOf(scope), recordings });
}

/** This project's edits, most recently saved first. */
async function listHandEdits(limit = 200, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const bounded = resolveLimit(limit);
  if (!bounded.ok) return { ok: false, status: 400, error: bounded.error };
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query: `${inProject(scope)}&select=${COLUMNS}&order=updated_at.desc&limit=${bounded.limit}`,
  });
  if (!res.ok) return res;
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(rowToEdit) };
}

async function getHandEdit(id, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(id || ''))) return NOT_FOUND;
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query: `id=eq.${id}&${inProject(scope)}&select=${COLUMNS}&limit=1`,
  });
  if (!res.ok) return res;
  const row = firstRow(res.data);
  return row ? { ok: true, status: 200, data: rowToEdit(row) } : NOT_FOUND;
}

async function write(method, query, row) {
  const res = await sbQuery({
    method,
    table: table(),
    query,
    headers: { Prefer: 'return=representation' },
    body: method === 'POST' ? [row] : row,
  });
  if (!res.ok) return res;
  const saved = firstRow(res.data);
  if (saved) return { ok: true, status: 200, data: rowToEdit(saved) };
  return method === 'PATCH'
    ? NOT_FOUND
    : { ok: false, status: 502, error: 'The database accepted the edit but returned no row' };
}

const columnsFor = (value) => ({ name: value.name, format_version: value.formatVersion, items: value.items });

async function createHandEdit(input, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const result = await checked(input, scope);
  if (!result.ok) return result;
  return write('POST', `select=${COLUMNS}`, {
    ...columnsFor(result.value),
    project_id: projectOf(scope),
    owner_user_id: userOf(scope) || null,
  });
}

/** Replace an edit's name and list with what the screen holds now. */
async function saveHandEdit(id, input, scope = null) {
  const current = await getHandEdit(id, scope);
  if (!current.ok) return current;
  const result = await checked(input, scope);
  if (!result.ok) return result;
  const patch = columnsFor(result.value);
  if (userOf(scope)) patch.owner_user_id = userOf(scope);
  return write('PATCH', `id=eq.${id}&${inProject(scope)}&select=${COLUMNS}`, patch);
}

module.exports = { listHandEdits, getHandEdit, createHandEdit, saveHandEdit };
