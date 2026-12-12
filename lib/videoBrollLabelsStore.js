'use strict';

/**
 * video_broll_labels — a proposed name for a stretch of a recording (SC-996).
 * Table: docs/SQL/video_broll_labels_setup.sql. Rules: lib/brollLabels.js.
 *
 * Every function returns the `{ ok, status, data }` envelope and filters on the
 * project itself. A table that has not been created yet answers as an ordinary
 * failure: the Editor shows "Cutaway N" and the Mac Mini holds the job.
 */

const { sbQuery, tableConfig } = require('./supabase');

const COLUMNS = 'source_id,at_s,state,label,model,updated_at';
const table = () => tableConfig().videoBrollLabels;
const projectOf = (scope) => String(scope?.projectId || '').trim();
const userOf = (scope) => String(scope?.userId || '').trim();
const NO_PROJECT = { ok: false, status: 400, error: 'No active project' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function rowToLabel(row) {
  return {
    sourceId: row.source_id,
    atS: Number(row.at_s),
    state: row.state,
    label: row.label || '',
    model: row.model || '',
    updatedAt: row.updated_at || '',
  };
}

/** Every proposal this project has for the given recordings (all of them when none are named). */
async function listLabels(sourceIds, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const ids = [...new Set((sourceIds || []).map((x) => String(x || '').trim()).filter((x) => UUID_RE.test(x)))];
  if (Array.isArray(sourceIds) && !ids.length) return { ok: true, status: 200, data: [] };
  const filter = ids.length ? `&source_id=in.(${ids.join(',')})` : '';
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query: `project_id=eq.${encodeURIComponent(projectOf(scope))}${filter}&select=${COLUMNS}&limit=5000`,
  });
  if (!res.ok) return res;
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(rowToLabel) };
}

/**
 * Keep one proposal. Merges when the stretch already has a row (the database
 * is asked to: on_conflict alone only names the column, CLAUDE.md landmine
 * 15), and reads the row back.
 */
async function saveLabel({ sourceId, atS, state, label = '', model = '' }, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(sourceId || ''))) return { ok: false, status: 400, error: 'sourceId must be a recording id' };
  if (!Number.isInteger(atS) || atS < 0) return { ok: false, status: 400, error: 'atS must be a whole number of seconds' };
  if (!['read', 'nothing'].includes(state)) return { ok: false, status: 400, error: 'state must be read or nothing' };
  if (state === 'read' && !String(label).trim()) return { ok: false, status: 400, error: 'a read proposal needs its words' };
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: 'on_conflict=project_id,source_id,at_s&select=' + COLUMNS,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [{
      project_id: projectOf(scope),
      owner_user_id: userOf(scope) || null,
      source_id: sourceId,
      at_s: atS,
      state,
      label: state === 'read' ? String(label).trim() : '',
      model: String(model || '') || null,
      updated_at: new Date().toISOString(),
    }],
  });
  if (!res.ok) return res;
  const saved = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!saved) return { ok: false, status: 502, error: 'The database accepted the proposal but returned no row' };
  return { ok: true, status: 200, data: rowToLabel(saved) };
}

module.exports = { listLabels, saveLabel, rowToLabel };
