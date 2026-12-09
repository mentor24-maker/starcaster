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
// Supabase answers at most 1,000 rows per request whatever limit is asked for.
const PAGE = 1000;
const MAX_PAGES = 50;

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
    // null/undefined = name unknown: leave the column out so a re-read never wipes a saved name.
    ...(r.apiKeyName ? { api_key_name: r.apiKeyName } : r.apiKeyName === '' ? { api_key_name: '' } : {}),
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
  // Two uniform groups, because a bulk upsert fills a missing column for some rows.
  const dbRows = rows.map((r) => toDbRow(r, readAt));
  const groups = [dbRows.filter((r) => 'api_key_name' in r), dbRows.filter((r) => !('api_key_name' in r))];
  for (const group of groups) {
    for (let i = 0; i < group.length; i += CHUNK) {
      const res = await sbQuery({
        method: 'POST',
        table: table(),
        query: 'on_conflict=day,source,model,api_key_id',
        body: group.slice(i, i + CHUNK),
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      });
      if (!res.ok) {
        return { ok: false, status: res.status || 500, error: `Could not save the Anthropic cost rows (${saved} of ${rows.length} saved): ${res.error || res.status}` };
      }
      saved += Math.min(CHUNK, group.length - i);
    }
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
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await sbQuery({
      method: 'GET',
      table: table(),
      // The order ends on the whole unique key so pages never overlap or skip.
      query: `select=*&day=gte.${encodeURIComponent(since)}&order=day.desc,source.asc,model.asc,api_key_id.asc&limit=${PAGE}&offset=${page * PAGE}`,
    });
    if (!res.ok) return { ok: false, status: res.status || 500, error: `Could not read the saved Anthropic cost rows: ${res.error || res.status}` };
    const got = Array.isArray(res.data) ? res.data : [];
    rows.push(...got);
    if (got.length < PAGE) return { ok: true, status: 200, data: { days: span, since, rows } };
  }
  return { ok: false, status: 502, error: `The saved Anthropic cost rows ran past ${MAX_PAGES * PAGE}; ask for fewer days.` };
}

module.exports = { saveRows, listRows, clampDays, toDbRow, MAX_DAYS, PAGE };
