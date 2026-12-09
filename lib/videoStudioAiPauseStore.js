'use strict';

/**
 * video_studio_ai_pause: Reel Spinner's Pause AI switch, one row per project
 * (SC-965). Table: docs/SQL/video_studio_ai_pause.sql.
 *
 * "Never switched" is the ABSENCE of a row and reads as NOT paused (`data` has
 * `paused: false`). A failed read is `ok: false`, never "not paused": the
 * worker counts an unreadable switch as paused.
 *
 * Every function returns the `{ ok, status, data }` envelope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedInsertRow } = require('./projectScope');

const COLUMNS = 'id,project_id,ai_paused,paused_at,paused_by,waiting_jobs,waiting_seen_at,updated_at';

function table() {
  return tableConfig().videoStudioAiPause;
}

function toView(row) {
  if (!row) {
    return { paused: false, pausedAt: null, pausedBy: '', waitingJobs: 0, waitingSeenAt: null };
  }
  return {
    paused: row.ai_paused === true,
    pausedAt: row.paused_at || null,
    pausedBy: String(row.paused_by || ''),
    waitingJobs: Number(row.waiting_jobs) || 0,
    waitingSeenAt: row.waiting_seen_at || null,
  };
}

async function getAiPause(scope = null) {
  // Never an unfiltered read: with no project (or a tenant-column probe cached
  // as "none" before the SQL was run) `limit=1` would return ANY project's row.
  const projectId = String(scope?.projectId || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'A project is needed to read the Pause AI switch' };
  const query = await scopedListQuery(table(), `select=${COLUMNS}&project_id=eq.${encodeURIComponent(projectId)}&limit=1`, scope);
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : null;
  return { ok: true, status: 200, data: toView(row) };
}

async function upsert(fields, scope) {
  const row = await scopedInsertRow(table(), fields, scope);
  if (!row.project_id) {
    return { ok: false, status: 400, error: 'A project is needed to keep the Pause AI switch' };
  }
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: `on_conflict=project_id&select=${COLUMNS}`,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [row],
  });
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 502, error: 'The database accepted the switch but returned no row' };
  return { ok: true, status: 200, data: toView(saved) };
}

/** Flip the switch. `by` is who, as the screen should show it. */
async function setAiPause({ paused, by = '' }, scope = null) {
  if (typeof paused !== 'boolean') {
    return { ok: false, status: 400, error: 'paused must be true or false' };
  }
  return upsert({
    ai_paused: paused,
    paused_at: paused ? new Date().toISOString() : null,
    paused_by: paused ? String(by || '').slice(0, 200) : null,
    // A fresh pause starts its own count; never show the last one's.
    ...(paused ? {} : { waiting_jobs: 0, waiting_seen_at: null }),
  }, scope);
}

/** The worker's count of jobs the switch is holding back. */
async function recordWaiting(count, scope = null) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return upsert({ waiting_jobs: n, waiting_seen_at: new Date().toISOString() }, scope);
}

module.exports = { getAiPause, setAiPause, recordWaiting, toView };
