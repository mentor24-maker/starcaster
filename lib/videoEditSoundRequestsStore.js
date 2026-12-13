'use strict';

/**
 * "Re-cut with the cleaner sound" requests on a rough cut (SC-1002). Table:
 * docs/SQL/video_edit_sound_requests.sql.
 *
 * A rough cut made with the phone's sound before its Zoom partner was lined up
 * keeps the phone's sound. Dane presses the button; the website writes ONE row
 * per edit here (a second press is the same row, set pending again). The Mini
 * reads the pending rows, re-renders the edit with the sound its line-up now
 * chooses (no AI call, same kept ranges), and settles the row: `applied_at` and
 * `sound_source_id` on success, `applied_at` and `error` when it could not.
 * Every function returns the `{ ok, status, data }` envelope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedInsertRow } = require('./projectScope');
const { getEditById } = require('./videoEditsStore');
const { listAudioPairsForSource } = require('./videoAudioPairsStore');
const { cleanerSoundFor } = require('./studioRoughCuts');

const SQL_NOT_RUN = 'The database file docs/SQL/video_edit_sound_requests.sql has not been run, so the Re-cut with the cleaner sound button cannot work yet';
const MAX_ROWS = 500;
const COLUMNS = 'edit_id,requested_at,applied_at,sound_source_id,error';

function table() { return tableConfig().videoEditSoundRequests; }

/** A missing table of ours means the SQL file was never run: say that, not the database's own words. */
function explain(res) {
  if (res.ok) return res;
  const text = String(res.error || '');
  return /video_edit_sound_requests/.test(text) && /does not exist|schema cache/.test(text) ? { ...res, error: SQL_NOT_RUN } : res;
}

function toRequest(row) {
  return {
    editId: String(row.edit_id || ''),
    requestedAt: row.requested_at || '',
    appliedAt: row.applied_at || '',
    soundSourceId: String(row.sound_source_id || ''),
    error: String(row.error || ''),
  };
}

function needProject(scope) {
  const projectId = String(scope?.projectId || '').trim();
  return projectId ? { projectId } : { error: { ok: false, status: 400, error: 'A project is needed for sound requests' } };
}

/**
 * The website's door. Only an edit waiting for review, whose recording's
 * line-up chooses a different sound than the edit uses, can be asked.
 */
async function requestSound(editId, scope = null) {
  const p = needProject(scope);
  if (p.error) return p.error;
  const found = await getEditById(editId, scope);
  if (!found.ok) return found;
  const edit = found.data;
  if (!edit) return { ok: false, status: 404, error: 'That edit does not exist in this project' };
  if (edit.status !== 'review') return { ok: false, status: 409, error: `This rough cut is ${edit.status}, not waiting for review, so its sound cannot be changed` };
  const pairs = await listAudioPairsForSource(edit.sourceId, scope);
  if (!pairs.ok) return pairs;
  if (!cleanerSoundFor(edit, pairs.data)) {
    return { ok: false, status: 409, error: 'This rough cut already uses the sound its recording\'s line-up chose, so there is nothing to re-cut' };
  }
  const row = await scopedInsertRow(table(), {
    edit_id: edit.id,
    requested_at: new Date().toISOString(),
    applied_at: null,
    sound_source_id: null,
    error: null,
  }, scope);
  if (!row.project_id) return { ok: false, status: 400, error: 'A project is needed for sound requests' };
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: `on_conflict=project_id,edit_id&select=${COLUMNS}`,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [row],
  });
  if (!res.ok) return explain(res);
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 502, error: 'The database accepted the request but returned no row' };
  return { ok: true, status: 200, data: toRequest(saved) };
}

/** Every request in the project (pending and settled), for the screen. */
async function listRequests(scope = null) {
  const p = needProject(scope);
  if (p.error) return p.error;
  const query = await scopedListQuery(table(),
    `select=${COLUMNS}&project_id=eq.${encodeURIComponent(p.projectId)}&limit=${MAX_ROWS}`, scope);
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return explain(res);
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(toRequest).filter((r) => r.editId) };
}

/** The Mini's read: requests not yet acted on, oldest first. */
async function listPending(scope = null) {
  const p = needProject(scope);
  if (p.error) return p.error;
  const query = await scopedListQuery(table(),
    `select=${COLUMNS}&project_id=eq.${encodeURIComponent(p.projectId)}&applied_at=is.null&order=requested_at.asc&limit=${MAX_ROWS}`, scope);
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return explain(res);
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(toRequest).filter((r) => r.editId) };
}

/**
 * The Mini's write: the request is over. `soundSourceId` when it was done,
 * `error` when it could not be. Guarded on `requested_at`, so a newer press
 * made while this one ran is not marked done by mistake.
 */
async function settleRequest(editId, { soundSourceId = '', error = '', requestedAt = '' } = {}, scope = null) {
  const p = needProject(scope);
  if (p.error) return p.error;
  if (!error && !soundSourceId) return { ok: false, status: 400, error: 'a settled request needs soundSourceId or an error' };
  const guard = requestedAt ? `&requested_at=eq.${encodeURIComponent(requestedAt)}` : '';
  const query = await scopedListQuery(table(),
    `edit_id=eq.${encodeURIComponent(String(editId || ''))}&project_id=eq.${encodeURIComponent(p.projectId)}&applied_at=is.null${guard}&select=${COLUMNS}`, scope);
  const res = await sbQuery({
    method: 'PATCH',
    table: table(),
    query,
    headers: { Prefer: 'return=representation' },
    body: {
      applied_at: new Date().toISOString(),
      sound_source_id: error ? null : String(soundSourceId),
      error: error ? String(error).slice(0, 1000) : null,
    },
  });
  if (!res.ok) return explain(res);
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 409, error: 'The request was already settled, or a newer one replaced it' };
  return { ok: true, status: 200, data: toRequest(saved) };
}

module.exports = { requestSound, listRequests, listPending, settleRequest, toRequest, explain, SQL_NOT_RUN };
