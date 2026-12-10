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
const { checkShape, checkHandEdit, sourceIdsOf, renderOutOfDate } = require('./handEditList');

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

// ── Renders (video_hand_edit_renders, docs/SQL/video_hand_edit_renders_setup.sql) ──

const RENDER_KINDS = ['preview', 'export'];
const RENDER_COLUMNS = 'edit_id,project_id,kind,status,requested_at,list_hash,drive_file_id,link,message';
/** A request nothing has finished after this long may be made again. */
const STALE_REQUEST_MS = 6 * 60 * 60 * 1000;
const rendersTable = () => tableConfig().videoHandEditRenders;

function rowToRender(row, items) {
  return {
    editId: row.edit_id,
    kind: row.kind,
    status: row.status,
    requestedAt: row.requested_at || '',
    listHash: row.list_hash || '',
    driveFileId: row.drive_file_id || '',
    link: row.link || '',
    message: row.message || '',
    ...(items ? { outOfDate: renderOutOfDate(row.list_hash, items) } : {}),
  };
}

/** `{ preview, export }` for one edit, each null until it has been asked for. */
async function getRenders(editId, scope = null) {
  const edit = await getHandEdit(editId, scope);
  if (!edit.ok) return edit;
  const res = await sbQuery({
    method: 'GET',
    table: rendersTable(),
    query: `edit_id=eq.${editId}&${inProject(scope)}&select=${RENDER_COLUMNS}`,
  });
  if (!res.ok) return res;
  const rows = Array.isArray(res.data) ? res.data : [];
  const of = (kind) => {
    const row = rows.find((r) => r.kind === kind);
    return row ? rowToRender(row, edit.data.items) : null;
  };
  return { ok: true, status: 200, data: { preview: of('preview'), export: of('export') } };
}

/** The Mac Mini's read: this project's renders that are asked for or under way. */
async function listPendingRenders(limit = 200, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const bounded = resolveLimit(limit);
  if (!bounded.ok) return { ok: false, status: 400, error: bounded.error };
  const res = await sbQuery({
    method: 'GET',
    table: rendersTable(),
    query: `${inProject(scope)}&status=in.(requested,rendering)&select=${RENDER_COLUMNS}&order=requested_at.asc&limit=${bounded.limit}`,
  });
  if (!res.ok) return res;
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map((row) => rowToRender(row)) };
}

/** Ask for a preview or an export. Refused while one is already on its way. */
async function requestRender(editId, kind, scope = null, now = Date.now()) {
  if (!RENDER_KINDS.includes(kind)) return { ok: false, status: 400, error: 'Ask for a preview or an export' };
  const current = await getRenders(editId, scope);
  if (!current.ok) return current;
  const had = current.data[kind];
  if (had && ['requested', 'rendering'].includes(had.status) && now - Date.parse(had.requestedAt) < STALE_REQUEST_MS) {
    return { ok: false, status: 409, error: `That ${kind} is already on its way` };
  }
  const res = await sbQuery({
    method: 'POST',
    table: rendersTable(),
    query: `on_conflict=edit_id,kind&select=${RENDER_COLUMNS}`,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [{
      project_id: projectOf(scope),
      owner_user_id: userOf(scope) || null,
      edit_id: editId,
      kind,
      status: 'requested',
      requested_at: new Date(now).toISOString(),
      list_hash: '',
      drive_file_id: '',
      link: '',
      message: '',
    }],
  });
  if (!res.ok) return res;
  const row = firstRow(res.data);
  return row ? { ok: true, status: 200, data: rowToRender(row) }
    : { ok: false, status: 502, error: 'The database accepted the request but returned no row' };
}

/** The Mac Mini's write: `{ status, message, listHash, driveFileId, link }`, any of them. */
async function updateRender(editId, kind, patch, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(editId || '')) || !RENDER_KINDS.includes(kind)) return NOT_FOUND;
  const names = { status: 'status', message: 'message', listHash: 'list_hash', driveFileId: 'drive_file_id', link: 'link' };
  const body = Object.fromEntries(Object.entries(patch).map(([key, value]) => [names[key], value]));
  const res = await sbQuery({
    method: 'PATCH',
    table: rendersTable(),
    query: `edit_id=eq.${editId}&kind=eq.${kind}&${inProject(scope)}&select=${RENDER_COLUMNS}`,
    headers: { Prefer: 'return=representation' },
    body,
  });
  if (!res.ok) return res;
  const row = firstRow(res.data);
  return row ? { ok: true, status: 200, data: rowToRender(row) } : NOT_FOUND;
}

module.exports = {
  listHandEdits, getHandEdit, createHandEdit, saveHandEdit,
  getRenders, listPendingRenders, requestRender, updateRender,
};
