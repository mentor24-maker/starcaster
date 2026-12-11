'use strict';

/**
 * teleprompter_scripts — scripts saved from Assets › Teleprompter (SC-984).
 *
 * Table: docs/SQL/teleprompter_scripts_setup.sql. Every function needs a
 * project and filters on it itself, rather than relying only on the shared
 * tenant helpers (which return an UNFILTERED query when their probe of the
 * table fails). Rows are written with BOTH tenant columns.
 *
 * WHEN THE TABLE IS ABSENT (the SQL not run yet) a result says so: `notSetUp:
 * true`, status 503, and a sentence naming the file. That is the only case the
 * screen is allowed to treat as "keep working from the box". A database that
 * REFUSED a write comes back as an ordinary failure and is never softened into
 * success (CLAUDE.md landmine 15).
 *
 * Every function returns the `{ ok, status, data }` envelope (DOCTRINE 5.10);
 * list functions take the limit FIRST, then the scope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { resolveLimit } = require('./storeLimit');

const COLUMNS = 'id,project_id,owner_user_id,title,body,created_at,updated_at';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_TITLE_CHARS = 200;
/** A script is a few thousand words; this is far past any, and stops a runaway paste. */
const MAX_BODY_CHARS = 200000;
const UNTITLED = 'Untitled script';

const NO_PROJECT = { ok: false, status: 400, error: 'No active project' };
const NOT_FOUND = { ok: false, status: 404, error: 'That script does not exist in this project' };
const SQL_NOT_RUN = 'Saved scripts are not set up on this database yet — docs/SQL/teleprompter_scripts_setup.sql has not been run.';

function table() {
  return tableConfig().teleprompterScripts;
}

const projectOf = (scope) => String(scope?.projectId || '').trim();
const userOf = (scope) => String(scope?.userId || '').trim();
const inProject = (scope) => `project_id=eq.${encodeURIComponent(projectOf(scope))}`;
const firstRow = (data) => (Array.isArray(data) ? data[0] : data);

/** The database said OUR table is not there — as opposed to refusing a request. */
function explain(res) {
  if (res.ok) return res;
  const text = String(res.error || '');
  if (/teleprompter_scripts/.test(text) && /does not exist|schema cache|could not find the table/i.test(text)) {
    return { ok: false, status: 503, error: SQL_NOT_RUN, notSetUp: true };
  }
  return res;
}

function rowToScript(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    ownerUserId: row.owner_user_id || '',
    title: row.title || '',
    body: row.body || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

/**
 * What may be written, from whatever arrived. `partial` is a save of some
 * fields (rename, or a change to the words); a create must carry words.
 */
function checkInput(input, { partial }) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  if (src.title !== undefined || !partial) {
    if (src.title !== undefined && typeof src.title !== 'string') {
      return { ok: false, status: 400, error: 'title must be text' };
    }
    const title = String(src.title || '').trim();
    if (title.length > MAX_TITLE_CHARS) {
      return { ok: false, status: 400, error: `The title is ${title.length} characters; the most is ${MAX_TITLE_CHARS}` };
    }
    out.title = title || UNTITLED;
  }
  if (src.body !== undefined || !partial) {
    if (typeof src.body !== 'string') return { ok: false, status: 400, error: 'body must be the script text' };
    if (!src.body.trim()) return { ok: false, status: 400, error: 'There are no words in the script to save' };
    if (src.body.length > MAX_BODY_CHARS) {
      return { ok: false, status: 400, error: `The script is ${src.body.length.toLocaleString('en-US')} characters; the most is ${MAX_BODY_CHARS.toLocaleString('en-US')}` };
    }
    out.body = src.body;
  }
  if (partial && !Object.keys(out).length) {
    return { ok: false, status: 400, error: 'Nothing to change: send a title, a body, or both' };
  }
  return { ok: true, value: out };
}

/** This project's scripts, most recently changed first. */
async function listScripts(limit = 200, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const bounded = resolveLimit(limit);
  if (!bounded.ok) return { ok: false, status: 400, error: bounded.error };
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query: `${inProject(scope)}&select=${COLUMNS}&order=updated_at.desc&limit=${bounded.limit}`,
  });
  if (!res.ok) return explain(res);
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(rowToScript) };
}

async function getScript(id, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(id || ''))) return NOT_FOUND;
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query: `id=eq.${id}&${inProject(scope)}&select=${COLUMNS}&limit=1`,
  });
  if (!res.ok) return explain(res);
  const row = firstRow(res.data);
  return row ? { ok: true, status: 200, data: rowToScript(row) } : NOT_FOUND;
}

async function createScript(input, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  const checked = checkInput(input, { partial: false });
  if (!checked.ok) return checked;
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: `select=${COLUMNS}`,
    headers: { Prefer: 'return=representation' },
    body: [{ ...checked.value, project_id: projectOf(scope), owner_user_id: userOf(scope) || null }],
  });
  if (!res.ok) return explain(res);
  const saved = firstRow(res.data);
  return saved
    ? { ok: true, status: 200, data: rowToScript(saved) }
    : { ok: false, status: 502, error: 'The database accepted the script but returned no row' };
}

/** Change a script's title, its words, or both. */
async function updateScript(id, input, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(id || ''))) return NOT_FOUND;
  const checked = checkInput(input, { partial: true });
  if (!checked.ok) return checked;
  const patch = { ...checked.value };
  if (userOf(scope)) patch.owner_user_id = userOf(scope);
  const res = await sbQuery({
    method: 'PATCH',
    table: table(),
    query: `id=eq.${id}&${inProject(scope)}&select=${COLUMNS}`,
    headers: { Prefer: 'return=representation' },
    body: patch,
  });
  if (!res.ok) return explain(res);
  const saved = firstRow(res.data);
  return saved ? { ok: true, status: 200, data: rowToScript(saved) } : NOT_FOUND;
}

async function deleteScript(id, scope = null) {
  if (!projectOf(scope)) return NO_PROJECT;
  if (!UUID_RE.test(String(id || ''))) return NOT_FOUND;
  const res = await sbQuery({
    method: 'DELETE',
    table: table(),
    query: `id=eq.${id}&${inProject(scope)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return explain(res);
  return firstRow(res.data) ? { ok: true, status: 200, data: { id } } : NOT_FOUND;
}

module.exports = {
  listScripts, getScript, createScript, updateScript, deleteScript,
  MAX_TITLE_CHARS, MAX_BODY_CHARS, UNTITLED, SQL_NOT_RUN,
};
