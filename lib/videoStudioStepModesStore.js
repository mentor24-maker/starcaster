'use strict';

/**
 * Reel Spinner's Auto/Manual choice for each paid step, and the button presses
 * that start a Manual step (SC-967). Tables: docs/SQL/video_studio_step_modes.sql.
 *
 * Modes live as three columns on the Pause AI row (video_studio_ai_pause), one
 * row per project. "Never chosen" is the ABSENCE of a row, or the column
 * default, and reads as AUTO — exactly how Reel Spinner behaved before this
 * existed. A failed read is `ok: false`, never "auto": the worker counts an
 * unreadable mode as MANUAL (spending by mistake is worse than waiting).
 *
 * Button presses are rows in video_studio_step_requests, one per
 * (project, step, subject), so a second press is the same row.
 *
 * Every function returns the `{ ok, status, data }` envelope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedInsertRow } = require('./projectScope');

const STEPS = ['moments', 'recut', 'youtube_copy'];
const MODES = ['auto', 'manual'];
const MODE_COLUMN = { moments: 'moments_mode', recut: 'recut_mode', youtube_copy: 'youtube_copy_mode' };
const MODE_COLUMNS = Object.values(MODE_COLUMN).join(',');

const SQL_NOT_RUN = 'The database file docs/SQL/video_studio_step_modes.sql has not been run, so every paid step is held';

/** A missing column or table of ours means the SQL file was never run: say that, not the database's own words. */
function explain(res) {
  if (res.ok) return res;
  const text = String(res.error || '');
  const ours = /(moments_mode|recut_mode|youtube_copy_mode|queued_at|video_studio_step_requests)/.test(text);
  return ours && /does not exist|schema cache/.test(text) ? { ...res, error: SQL_NOT_RUN } : res;
}

function modesTable() { return tableConfig().videoStudioAiPause; }
function requestsTable() { return tableConfig().videoStudioStepRequests; }

function cleanMode(v) { return v === 'manual' ? 'manual' : 'auto'; }

function toModes(row) {
  return {
    moments: cleanMode(row && row.moments_mode),
    recut: cleanMode(row && row.recut_mode),
    youtube_copy: cleanMode(row && row.youtube_copy_mode),
  };
}

function needProject(scope, what) {
  const projectId = String(scope?.projectId || '').trim();
  return projectId ? { projectId } : { error: { ok: false, status: 400, error: `A project is needed to ${what}` } };
}

async function getStepModes(scope = null) {
  const p = needProject(scope, 'read the step modes');
  if (p.error) return p.error;
  const query = await scopedListQuery(modesTable(),
    `select=${MODE_COLUMNS}&project_id=eq.${encodeURIComponent(p.projectId)}&limit=1`, scope);
  const res = await sbQuery({ method: 'GET', table: modesTable(), query });
  if (!res.ok) return explain(res);
  const row = Array.isArray(res.data) ? res.data[0] : null;
  return { ok: true, status: 200, data: toModes(row) };
}

async function setStepMode({ step, mode }, scope = null) {
  if (!STEPS.includes(step)) return { ok: false, status: 400, error: `step must be one of ${STEPS.join(', ')}` };
  if (!MODES.includes(mode)) return { ok: false, status: 400, error: 'mode must be auto or manual' };
  const row = await scopedInsertRow(modesTable(), { [MODE_COLUMN[step]]: mode }, scope);
  if (!row.project_id) return { ok: false, status: 400, error: 'A project is needed to keep the step modes' };
  const res = await sbQuery({
    method: 'POST',
    table: modesTable(),
    query: `on_conflict=project_id&select=${MODE_COLUMNS}`,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [row],
  });
  if (!res.ok) return explain(res);
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 502, error: 'The database accepted the mode but returned no row' };
  return { ok: true, status: 200, data: toModes(saved) };
}

/** Press a button: record that Dane asked for this step on this subject. */
async function requestStep({ step, subjectId }, scope = null) {
  const subject = String(subjectId || '').trim();
  if (!STEPS.includes(step)) return { ok: false, status: 400, error: `step must be one of ${STEPS.join(', ')}` };
  if (!subject) return { ok: false, status: 400, error: 'subjectId is required' };
  const row = await scopedInsertRow(requestsTable(), { step, subject_id: subject, requested_at: new Date().toISOString(), queued_at: null }, scope);
  if (!row.project_id) return { ok: false, status: 400, error: 'A project is needed to ask for a step' };
  const res = await sbQuery({
    method: 'POST',
    table: requestsTable(),
    query: 'on_conflict=project_id,step,subject_id&select=step,subject_id,requested_at',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [row],
  });
  if (!res.ok) return explain(res);
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 502, error: 'The database accepted the request but returned no row' };
  return { ok: true, status: 200, data: { step: saved.step, subjectId: saved.subject_id, requestedAt: saved.requested_at } };
}

const MAX_REQUESTS = 500;

/** Every pending request for one step, oldest first: `[{ subjectId, requestedAt }]`. */
async function listStepRequests(step, scope = null) {
  const p = needProject(scope, 'read the step requests');
  if (p.error) return p.error;
  if (!STEPS.includes(step)) return { ok: false, status: 400, error: `step must be one of ${STEPS.join(', ')}` };
  const query = await scopedListQuery(requestsTable(),
    `select=subject_id,requested_at,queued_at&step=eq.${step}&project_id=eq.${encodeURIComponent(p.projectId)}`
      + `&order=requested_at.asc&limit=${MAX_REQUESTS}`, scope);
  const res = await sbQuery({ method: 'GET', table: requestsTable(), query });
  if (!res.ok) return explain(res);
  const rows = (Array.isArray(res.data) ? res.data : [])
    .map((r) => ({ subjectId: String(r.subject_id || ''), requestedAt: r.requested_at || '', queuedAt: r.queued_at || '' }))
    .filter((r) => r.subjectId);
  return { ok: true, status: 200, data: rows };
}

/** The worker has queued the job: mark the request, and keep it until the job settles. */
async function markStepQueued({ step, subjectId }, scope = null) {
  const p = needProject(scope, 'mark a step request queued');
  if (p.error) return p.error;
  const query = await scopedListQuery(requestsTable(),
    `step=eq.${step}&subject_id=eq.${encodeURIComponent(String(subjectId || ''))}&project_id=eq.${encodeURIComponent(p.projectId)}`, scope);
  return sbQuery({ method: 'PATCH', table: requestsTable(), query, headers: { Prefer: 'return=minimal' }, body: { queued_at: new Date().toISOString() } });
}

/** The request is over (blocked, or its job settled): delete it. */
async function clearStepRequest({ step, subjectId }, scope = null) {
  const p = needProject(scope, 'clear a step request');
  if (p.error) return p.error;
  const query = await scopedListQuery(requestsTable(),
    `step=eq.${step}&subject_id=eq.${encodeURIComponent(String(subjectId || ''))}&project_id=eq.${encodeURIComponent(p.projectId)}`, scope);
  return sbQuery({ method: 'DELETE', table: requestsTable(), query, headers: { Prefer: 'return=minimal' } });
}

module.exports = {
  STEPS, MODES, getStepModes, setStepMode, requestStep, listStepRequests, clearStepRequest, markStepQueued, toModes, explain,
};
