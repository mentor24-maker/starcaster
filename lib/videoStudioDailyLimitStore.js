'use strict';

/**
 * Where Reel Spinner's daily AI limit lives and how today's spend is read
 * (SC-968). The limit is two columns on the Pause AI row
 * (docs/SQL/video_studio_daily_limit.sql); the spend is today's rows in
 * observe_usage_logs. The arithmetic is lib/studioDailyLimit.js.
 *
 * "Never set", or the SQL file not run yet, means the DEFAULT limit ($1.00,
 * 20 calls): a limit still applies. Any other failed read is `ok: false`,
 * which the worker counts as OVER the limit, never as $0.
 *
 * Every function returns the `{ ok, status, data }` envelope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedInsertRow } = require('./projectScope');
const limit = require('./studioDailyLimit');

const COLUMNS = 'daily_limit_usd,daily_limit_calls';
const SQL_NOT_RUN = 'The database file docs/SQL/video_studio_daily_limit.sql has not been run, so the limit cannot be changed yet';
const MAX_ROWS = 1000;

function table() { return tableConfig().videoStudioAiPause; }

function missingColumn(res) {
  const text = String(res.error || '');
  return /daily_limit_(usd|calls)/.test(text) && /does not exist|schema cache/.test(text);
}

function number(value, fallback) {
  const n = value == null || value === '' ? NaN : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toLimits(row, canSave = true) {
  return {
    limitUsd: number(row && row.daily_limit_usd, limit.DEFAULT_LIMIT_USD),
    limitCalls: number(row && row.daily_limit_calls, limit.DEFAULT_LIMIT_CALLS),
    canSave,
  };
}

async function getLimits(scope = null) {
  const projectId = String(scope?.projectId || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'A project is needed to read the daily AI limit' };
  const query = await scopedListQuery(table(), `select=${COLUMNS}&project_id=eq.${encodeURIComponent(projectId)}&limit=1`, scope);
  const res = await sbQuery({ method: 'GET', table: table(), query });
  if (!res.ok) return missingColumn(res) ? { ok: true, status: 200, data: toLimits(null, false) } : res;
  return { ok: true, status: 200, data: toLimits(Array.isArray(res.data) ? res.data[0] : null) };
}

async function setLimits({ limitUsd, limitCalls }, scope = null) {
  if (!(typeof limitUsd === 'number' && Number.isFinite(limitUsd) && limitUsd >= 0 && limitUsd <= 10000)) {
    return { ok: false, status: 400, error: 'The dollar limit must be a number from 0 to 10000' };
  }
  if (!(Number.isInteger(limitCalls) && limitCalls >= 0 && limitCalls <= MAX_ROWS - 1)) {
    return { ok: false, status: 400, error: `The call limit must be a whole number from 0 to ${MAX_ROWS - 1}` };
  }
  const row = await scopedInsertRow(table(), { daily_limit_usd: limitUsd, daily_limit_calls: limitCalls }, scope);
  if (!row.project_id) return { ok: false, status: 400, error: 'A project is needed to keep the daily AI limit' };
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: `on_conflict=project_id&select=${COLUMNS}`,
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: [row],
  });
  if (!res.ok) return missingColumn(res) ? { ...res, error: SQL_NOT_RUN } : res;
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved) return { ok: false, status: 502, error: 'The database accepted the limit but returned no row' };
  return { ok: true, status: 200, data: toLimits(saved) };
}

/** Today's Reel Spinner calls and dollars for one project. */
async function getTodaySpend(scope = null, { now = Date.now() } = {}) {
  const projectId = String(scope?.projectId || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'A project is needed to read today’s AI spend' };
  const { day, since } = limit.mountainDay(now);
  const usage = tableConfig().observeUsageLogs;
  const query = `select=provider,metadata,created_at&project_id=eq.${encodeURIComponent(projectId)}`
    + `&usage_type=eq.llm_tokens&created_at=gte.${encodeURIComponent(since)}`
    + `&metadata->>feature=in.(${limit.FEATURES.join(',')})&limit=${MAX_ROWS}`;
  const res = await sbQuery({ method: 'GET', table: usage, query, schema: 'public' });
  if (!res.ok) return res;
  if (!Array.isArray(res.data)) return { ok: false, status: 502, error: 'The usage log answered with something that is not a list' };
  if (res.data.length >= MAX_ROWS) return { ok: false, status: 502, error: `More than ${MAX_ROWS - 1} calls today, which is more than one read takes` };
  return { ok: true, status: 200, data: { day, ...limit.addUp(res.data) } };
}

module.exports = { getLimits, setLimits, getTodaySpend, toLimits, SQL_NOT_RUN };
