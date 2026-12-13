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
const BASE_RENDER_COLUMNS = 'edit_id,project_id,kind,status,requested_at,list_hash,drive_file_id,link,message';
// The YouTube columns (docs/SQL/video_hand_edit_youtube_setup.sql, SC-1000) exist only once that
// file has been run. Every read tries them and falls back to the base list, so a production that has
// not run it yet keeps showing Preview and Export exactly as before.
const YOUTUBE_COLUMNS = 'youtube_status,youtube_title,youtube_description,youtube_tags,youtube_video_id,youtube_message';
const RENDER_COLUMNS = `${BASE_RENDER_COLUMNS},${YOUTUBE_COLUMNS}`;
const YOUTUBE_STATES = ['none', 'requested', 'uploading', 'on_youtube', 'failed'];
const YOUTUBE_BUSY = ['requested', 'uploading', 'on_youtube'];
const TITLE_LIMIT = 100;
const NOT_SET_UP = { ok: false, status: 503, error: 'Sending to YouTube is not set up yet: the database still needs docs/SQL/video_hand_edit_youtube_setup.sql run on it' };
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
    youtube: {
      status: YOUTUBE_STATES.includes(row.youtube_status) ? row.youtube_status : 'none',
      title: row.youtube_title || '',
      description: row.youtube_description || '',
      tags: Array.isArray(row.youtube_tags) ? row.youtube_tags : [],
      videoId: row.youtube_video_id || '',
      message: row.youtube_message || '',
    },
    ...(items ? { outOfDate: renderOutOfDate(row.list_hash, items) } : {}),
  };
}

/** The database's "no such column" for one of the YouTube columns. */
const missingYoutubeColumn = (res) => !res.ok && /youtube_/.test(String(res.error || '')) && /column|schema cache/i.test(String(res.error || ''));

/**
 * Read renders with the YouTube columns, or without them when the database does not have them yet.
 * `{ ok, data: rows, youtube }` — `youtube` says whether the columns are there.
 */
async function readRenderRows(query) {
  const full = await sbQuery({ method: 'GET', table: rendersTable(), query: `${query}&select=${RENDER_COLUMNS}` });
  if (full.ok) return { ok: true, status: 200, data: Array.isArray(full.data) ? full.data : [], youtube: true };
  if (!missingYoutubeColumn(full)) return full;
  const base = await sbQuery({ method: 'GET', table: rendersTable(), query: `${query}&select=${BASE_RENDER_COLUMNS}` });
  if (!base.ok) return base;
  return { ok: true, status: 200, data: Array.isArray(base.data) ? base.data : [], youtube: false };
}

/** `{ preview, export }` for one edit, each null until it has been asked for. */
async function getRenders(editId, scope = null) {
  const edit = await getHandEdit(editId, scope);
  if (!edit.ok) return edit;
  const res = await readRenderRows(`edit_id=eq.${editId}&${inProject(scope)}`);
  if (!res.ok) return res;
  const rows = res.data;
  const of = (kind) => {
    const row = rows.find((r) => r.kind === kind);
    return row ? rowToRender(row, edit.data.items) : null;
  };
  return { ok: true, status: 200, data: { preview: of('preview'), export: of('export') }, youtubeColumns: res.youtube };
}

/** The Mac Mini's read: this project's renders that are asked for or under way. */
async function listPendingRenders(limit = 200, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const bounded = resolveLimit(limit);
  if (!bounded.ok) return { ok: false, status: 400, error: bounded.error };
  const res = await readRenderRows(`${inProject(scope)}&status=in.(requested,rendering)&order=requested_at.asc&limit=${bounded.limit}`);
  if (!res.ok) return res;
  return { ok: true, status: 200, data: res.data.map((row) => rowToRender(row)) };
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
  // A new Export is a different video: an older one's YouTube answer does not belong to it, and the
  // Mac Mini must not lose the file it is sending.
  const youtubeNow = kind === 'export' && had ? had.youtube.status : 'none';
  if (['requested', 'uploading'].includes(youtubeNow)) {
    return { ok: false, status: 409, error: 'That export is being sent to YouTube, so it cannot be made again until that finishes' };
  }
  const resetYoutube = kind === 'export' && current.youtubeColumns;
  const fresh = {
    status: 'requested',
    requested_at: new Date(now).toISOString(),
    list_hash: '',
    drive_file_id: '',
    link: '',
    message: '',
  };
  if (resetYoutube && had) {
    // The row exists, and a Send may land between the check above and this write. So the reset is
    // ONE write guarded on the YouTube state: a row that has just gone to requested/uploading is
    // not touched, and the answer is the same 409 as above (not a silent wipe of that Send).
    const reset = await sbQuery({
      method: 'PATCH',
      table: rendersTable(),
      query: `edit_id=eq.${editId}&kind=eq.export&${inProject(scope)}&youtube_status=in.(none,failed,on_youtube)&select=${BASE_RENDER_COLUMNS}`,
      headers: { Prefer: 'return=representation' },
      body: { ...fresh, youtube_status: 'none', youtube_title: '', youtube_description: '', youtube_tags: [], youtube_video_id: '', youtube_message: '' },
    });
    if (!reset.ok) return reset;
    const updated = firstRow(reset.data);
    return updated ? { ok: true, status: 200, data: rowToRender(updated) }
      : { ok: false, status: 409, error: 'That export is being sent to YouTube, so it cannot be made again until that finishes' };
  }
  const res = await sbQuery({
    method: 'POST',
    table: rendersTable(),
    query: `on_conflict=edit_id,kind&select=${BASE_RENDER_COLUMNS}`,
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
      ...(resetYoutube
        ? { youtube_status: 'none', youtube_title: '', youtube_description: '', youtube_tags: [], youtube_video_id: '', youtube_message: '' }
        : {}),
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
    query: `edit_id=eq.${editId}&kind=eq.${kind}&${inProject(scope)}&select=${BASE_RENDER_COLUMNS}`,
    headers: { Prefer: 'return=representation' },
    body,
  });
  if (!res.ok) return res;
  const row = firstRow(res.data);
  return row ? { ok: true, status: 200, data: rowToRender(row) } : NOT_FOUND;
}

// ── Sending an Export to YouTube (SC-1000) ──

/** The tags Dane typed — an array or a comma-separated line — as trimmed, non-empty words. */
function tagsOf(value) {
  const list = Array.isArray(value) ? value : String(value == null ? '' : value).split(',');
  return list.map((tag) => String(tag == null ? '' : tag).replace(/[<>]/g, '').trim()).filter(Boolean).slice(0, 50);
}

/**
 * Ask for the Export to go up to YouTube as Private. Refused unless the export is ready and not
 * out of date, and while a send is on its way or done. The Mac Mini does the rest.
 */
async function requestYoutubeUpload(editId, input, scope = null) {
  const current = await getRenders(editId, scope);
  if (!current.ok) return current;
  if (!current.youtubeColumns) return NOT_SET_UP;
  const exported = current.data.export;
  if (!exported) return { ok: false, status: 409, error: 'Make an Export first: only a finished Export can be sent to YouTube' };
  if (exported.status !== 'ready') return { ok: false, status: 409, error: `The Export is ${exported.status}, not ready, so it cannot be sent to YouTube yet` };
  if (exported.outOfDate) return { ok: false, status: 409, error: 'The edit has changed since this Export was made. Make a new Export first, so what goes up is what you see' };
  if (!exported.driveFileId) return { ok: false, status: 409, error: 'The Export has no file on Drive to send' };
  const busy = exported.youtube.status;
  if (busy === 'requested' || busy === 'uploading') return { ok: false, status: 409, error: 'That export is already on its way to YouTube' };
  if (busy === 'on_youtube') return { ok: false, status: 409, error: 'That export is already on YouTube' };
  const title = String((input && input.title) == null ? '' : input.title).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (!title) return { ok: false, status: 400, error: 'Give the video a title' };
  if (title.length > TITLE_LIMIT) return { ok: false, status: 400, error: `The title is ${title.length} characters; YouTube allows ${TITLE_LIMIT}` };
  const description = String((input && input.description) == null ? '' : input.description).replace(/[<>]/g, '').trim();
  const res = await sbQuery({
    method: 'PATCH',
    table: rendersTable(),
    // Only a row nobody else has started: two presses cannot both win.
    query: `edit_id=eq.${editId}&kind=eq.export&${inProject(scope)}&status=eq.ready&youtube_status=in.(none,failed)&select=${RENDER_COLUMNS}`,
    headers: { Prefer: 'return=representation' },
    body: {
      youtube_status: 'requested', youtube_title: title, youtube_description: description,
      youtube_tags: tagsOf(input && input.tags), youtube_video_id: '', youtube_message: '',
    },
  });
  if (!res.ok) return missingYoutubeColumn(res) ? NOT_SET_UP : res;
  const row = firstRow(res.data);
  return row ? { ok: true, status: 200, data: rowToRender(row) }
    : { ok: false, status: 409, error: 'That export is already on its way to YouTube, or is no longer ready' };
}

/** The Mac Mini's read: this project's exports asked for, or left part-way. */
async function listPendingYoutubeUploads(limit = 100, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const bounded = resolveLimit(limit);
  if (!bounded.ok) return { ok: false, status: 400, error: bounded.error };
  const res = await sbQuery({
    method: 'GET',
    table: rendersTable(),
    query: `${inProject(scope)}&kind=eq.export&youtube_status=in.(requested,uploading)&select=${RENDER_COLUMNS}&order=requested_at.asc&limit=${bounded.limit}`,
  });
  if (!res.ok) return missingYoutubeColumn(res) ? { ok: true, status: 200, data: [], notSetUp: true } : res;
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map((row) => rowToRender(row)) };
}

/**
 * The Mac Mini's write on an export's YouTube fields: `{ status, message, videoId }`, any of them.
 * `onlyFrom` guards the write on the status it expects, so a stale pass cannot overwrite a newer one.
 */
async function updateYoutube(editId, patch, scope = null, { onlyFrom = null } = {}) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(editId || ''))) return NOT_FOUND;
  if (patch.status !== undefined && !YOUTUBE_STATES.includes(patch.status)) return { ok: false, status: 400, error: `"${patch.status}" is not a YouTube state` };
  const names = { status: 'youtube_status', message: 'youtube_message', videoId: 'youtube_video_id' };
  const body = Object.fromEntries(Object.entries(patch).map(([key, value]) => [names[key], value]));
  const guard = onlyFrom ? `&youtube_status=in.(${[].concat(onlyFrom).join(',')})` : '';
  const res = await sbQuery({
    method: 'PATCH',
    table: rendersTable(),
    query: `edit_id=eq.${editId}&kind=eq.export&${inProject(scope)}${guard}&select=${RENDER_COLUMNS}`,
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
  requestYoutubeUpload, listPendingYoutubeUploads, updateYoutube,
  YOUTUBE_STATES, YOUTUBE_BUSY,
};
