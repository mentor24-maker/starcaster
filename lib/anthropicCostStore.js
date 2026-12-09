'use strict';

/**
 * The saved daily copy of Anthropic's cost report (SC-971). Table:
 * docs/SQL/anthropic_cost_daily.sql. Account-wide, not per project.
 *
 * Every function returns `{ ok, status, data }` / `{ ok: false, error }`.
 * No file fallback: when the database refuses, the caller hears it refused
 * (CLAUDE.md landmine 15) — a local file would vanish on Vercel and report
 * success.
 */

const CHUNK = 500;
const MAX_DAYS = 90;

function sbQuery(req) {
  return require('./supabase').sbQuery(req);
}
function table() {
  return require('./supabase').tableConfig().anthropicCostDaily;
}

function toDbRow(r, readAt) {
  return {
    day: r.day,
    source: r.source,
    model: r.model || '',
    api_key_id: r.apiKeyId || '',
    api_key_name: r.apiKeyName || '',
    cost_usd: r.costUsd,
    tokens: Math.round(Number(r.tokens) || 0),
    estimated_usd: r.estimatedUsd,
    finished: r.finished !== false,
    read_at: readAt,
  };
}

/** Upsert rows on (day, source, model, api_key_id): a re-read replaces, never duplicates. */
async function saveRows(rows, readAt = new Date().toISOString()) {
  let saved = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'on_conflict=day,source,model,api_key_id',
      body: rows.slice(i, i + CHUNK).map((r) => toDbRow(r, readAt)),
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    });
    if (!res.ok) {
      return { ok: false, status: res.status || 500, error: `Could not save the Anthropic cost rows (${saved} of ${rows.length} saved): ${res.error || res.status}` };
    }
    saved += Math.min(CHUNK, rows.length - i);
  }
  return { ok: true, status: 200, data: { saved } };
}

function clampDays(days) {
  const n = Math.floor(Number(days));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_DAYS) : 30;
}

/** The saved rows for the last `days` days, newest first. */
async function listRows(days = 30, now = Date.now()) {
  const span = clampDays(days);
  const since = new Date(now - span * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query: `select=*&day=gte.${encodeURIComponent(since)}&order=day.desc,source.asc,model.asc&limit=5000`,
  });
  if (!res.ok) return { ok: false, status: res.status || 500, error: `Could not read the saved Anthropic cost rows: ${res.error || res.status}` };
  return { ok: true, status: 200, data: { days: span, since, rows: Array.isArray(res.data) ? res.data : [] } };
}

module.exports = { saveRows, listRows, clampDays, toDbRow, MAX_DAYS };
