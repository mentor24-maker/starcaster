'use strict';

/**
 * "Start at" requests on a rough cut (SC-987). Table: docs/SQL/video_edits_start_at.sql.
 *
 * Dane types a time on a full edit waiting for review; the website writes ONE
 * row per edit here (a second request is the same row, set pending again). The
 * Mini reads the pending rows, re-renders the edit from that time without any
 * AI call, and settles the row: `applied_at` and `snapped_start_s` on success,
 * `applied_at` and `error` when it could not. Every function returns the
 * `{ ok, status, data }` envelope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedInsertRow } = require('./projectScope');
const { getEditById } = require('./videoEditsStore');

const SQL_NOT_RUN = 'The database file docs/SQL/video_edits_start_at.sql has not been run, so the Start at box cannot work yet';
const MAX_ROWS = 500;
const COLUMNS = 'edit_id,start_s,requested_at,applied_at,snapped_start_s,error';

function table() { return tableConfig().videoEditStartRequests; }

/** A missing table of ours means the SQL file was never run: say that, not the database's own words. */
function explain(res) {
  if (res.ok) return res;
  const text = String(res.error || '');
  return /video_edit_start_requests/.test(text) && /does not exist|schema cache/.test(text) ? { ...res, error: SQL_NOT_RUN } : res;
}

function toRequest(row) {
  const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    editId: String(row.edit_id || ''),
    startS: num(row.start_s),
    requestedAt: row.requested_at || '',
    appliedAt: row.applied_at || '',
    snappedStartS: num(row.snapped_start_s),
    error: String(row.error || ''),
  };
}

function needProject(scope) {
  const projectId = String(scope?.projectId || '').trim();
  return projectId ? { projectId } : { error: { ok: false, status: 400, error: 'A project is needed for start-at requests' } };
}

function clockText(seconds) {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The website's door. The edit must be a FULL edit waiting for review, and the
 * time must fall inside what it keeps: after it opens (earlier asks nothing
 * new — the Mini only moves the start later) and before it ends.
 */
async function requestStart(editId, startS, scope = null) {
  const p = needProject(scope);
  if (p.error) return p.error;
  if (typeof startS !== 'number' || !Number.isFinite(startS)) {
    return { ok: false, status: 400, error: 'startS must be a number of seconds' };
  }
  if (startS < 0) return { ok: false, status: 400, error: 'The start time cannot be before 0:00' };
  const found = await getEditById(editId, scope);
  if (!found.ok) return found;
  const edit = found.data;
  if (!edit) return { ok: false, status: 404, error: 'That edit does not exist in this project' };
  if (edit.kind !== 'full') return { ok: false, status: 409, error: 'Only a full edit can be restarted from a time; a short already starts at its moment' };
  if (edit.status !== 'review') return { ok: false, status: 409, error: `This rough cut is ${edit.status}, not waiting for review, so its start cannot be changed` };
  const ranges = Array.isArray(edit.keepRanges) ? edit.keepRanges : [];
  if (!ranges.length) return { ok: false, status: 409, error: 'This edit keeps nothing, so there is nothing to start from' };
  const first = Number(ranges[0].start_s);
  const last = Number(ranges[ranges.length - 1].end_s);
  if (startS >= last) return { ok: false, status: 400, error: `${clockText(startS)} is past the end of this edit, which ends at ${clockText(last)}` };
  if (startS <= first) {
    return { ok: false, status: 400, error: `This rough cut already starts at ${clockText(first)}; a start time must be later than that. To bring earlier speech back, send it back with a note.` };
  }
  const row = await scopedInsertRow(table(), {
    edit_id: edit.id,
    start_s: startS,
    requested_at: new Date().toISOString(),
    applied_at: null,
    snapped_start_s: null,
    error: null,
  }, scope);
  if (!row.project_id) return { ok: false, status: 400, error: 'A project is needed for start-at requests' };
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
 * The Mini's write: the request is over. `snappedStartS` when it was done,
 * `error` when it could not be. Guarded on `requested_at`, so a newer request
 * made while this one ran is not marked done by mistake.
 */
async function settleRequest(editId, { snappedStartS = null, error = '', requestedAt = '' } = {}, scope = null) {
  const p = needProject(scope);
  if (p.error) return p.error;
  if (!error && !(typeof snappedStartS === 'number' && Number.isFinite(snappedStartS))) {
    return { ok: false, status: 400, error: 'a settled request needs snappedStartS or an error' };
  }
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
      snapped_start_s: error ? null : snappedStartS,
      error: error ? String(error).slice(0, 1000) : null,
    },
  });
  if (!res.ok) return explain(res);
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 409, error: 'The request was already settled, or a newer one replaced it' };
  return { ok: true, status: 200, data: toRequest(saved) };
}

module.exports = { requestStart, listRequests, listPending, settleRequest, toRequest, explain, SQL_NOT_RUN };
