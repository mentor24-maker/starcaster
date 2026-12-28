'use strict';

/**
 * Save rows into an Acquire YouTube table so that the natural key (a video's
 * id, a comment's id) is unique PER PROJECT, not across every project.
 *
 * The database moves from "unique on video_record_id" to "unique on
 * (project_id, video_record_id)" when docs/SQL/acquire_youtube_project_scope.sql
 * is run, and this code ships BEFORE that file is run, so it must work in both
 * worlds:
 *   - before the file: the table has no project_id, scopedInsertRow stamps
 *     nothing, and the conflict target is the key alone (the old rule);
 *   - after the file: rows carry project_id and the conflict target is
 *     (project_id, key), so a second project saving the same video gets its
 *     own row and the first project's row is left alone.
 * The two in-between states are handled rather than hoped away: columns
 * present but the new unique index missing (fall back to the key alone), and a
 * long-lived process that cached "no project columns" before the file ran
 * (forget the answer, ask again, retry once).
 */

const { sbQuery } = require('../supabase');
const { scopedInsertRow, forgetProjectColumnProbe } = require('../projectScope');

function noConflictTarget(res) {
  if (!res || res.ok) return false;
  const text = `${res.error || ''} ${JSON.stringify(res.raw || {})}`;
  return /no unique or exclusion constraint/i.test(text) || /42P10/.test(text);
}

async function stamp(table, rows, scope) {
  const out = [];
  for (const row of rows) out.push(await scopedInsertRow(table, row, scope));
  return out;
}

async function scopedUpsert({ table, rows, key, scope = null, select = true, returnRows = true }) {
  const send = (body, conflict) => sbQuery({
    method: 'POST',
    table,
    query: `on_conflict=${conflict}${select ? '&select=*' : ''}`,
    headers: { Prefer: `resolution=merge-duplicates${returnRows ? ',return=representation' : ''}` },
    body,
  });

  const body = await stamp(table, rows, scope);
  const scoped = body.some((row) => row.project_id);
  let res = await send(body, scoped ? `project_id,${key}` : key);
  if (!noConflictTarget(res)) return res;

  if (scoped) {
    // Columns exist but the per-project rule does not (yet): the old rule still applies.
    return send(body, key);
  }
  // The row carried no project, yet the database no longer has the old rule.
  // Either the caller has no project (refused below) or this process cached
  // "no project columns" before the SQL ran. Ask again once.
  forgetProjectColumnProbe(table);
  const again = await stamp(table, rows, scope);
  if (again.some((row) => row.project_id)) return send(again, `project_id,${key}`);
  return res;
}

module.exports = { scopedUpsert, noConflictTarget };
