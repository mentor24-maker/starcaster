'use strict';

const { sbQuery } = require('./supabase');

const SUPPORT_CACHE = new Map();
// A "no tenant columns" answer is only true until somebody runs the SQL that
// adds them, and a server already running when that happens would otherwise
// go on answering "no" until restarted: lists unfiltered, inserts written with
// a blank project_id. So a "no" expires and the database is asked again.
// A "yes" never needs to (columns are not dropped).
const NEGATIVE_CACHE_MS = 60 * 1000;
const NEGATIVE_AT = new Map();

function safeText(value) {
  return String(value || '').trim();
}

function appendQuery(baseQuery, fragment) {
  const base = String(baseQuery || '').trim();
  const frag = String(fragment || '').trim();
  if (!frag) return base;
  if (!base) return frag.replace(/^&+/, '');
  return `${base}${frag.startsWith('&') ? '' : '&'}${frag}`;
}

function isMissingProjectColumnError(errorInput) {
  const text = String(errorInput || '').toLowerCase();
  return (
    text.includes('project_id') ||
    text.includes('owner_user_id') ||
    text.includes('column') ||
    text.includes('schema cache')
  );
}

/**
 * Ask whether a table carries the tenant columns. Three answers, not two:
 * true (it does), false (the database said it does not), and null (the
 * question never got an answer: a timeout, a 502, a cold start). Only a
 * definite false may let a query run without its project filter.
 */
async function probeProjectColumns(table) {
  const tableName = safeText(table);
  if (!tableName) return false;
  if (SUPPORT_CACHE.has(tableName)) {
    const cached = SUPPORT_CACHE.get(tableName);
    const at = NEGATIVE_AT.get(tableName) || 0;
    if (cached !== false || Date.now() - at < NEGATIVE_CACHE_MS) return cached;
    SUPPORT_CACHE.delete(tableName);
    NEGATIVE_AT.delete(tableName);
  }

  const probe = await sbQuery({
    table: tableName,
    query: 'select=project_id,owner_user_id&limit=1',
  });
  if (probe.ok) {
    SUPPORT_CACHE.set(tableName, true);
    return true;
  }
  // A failed probe means one of two very different things, and only one of
  // them is a fact about the table. A 400 naming the column (or a 404 for the
  // relation) is Postgres answering the question: the tenant columns are not
  // there, and that answer can be cached. A 502, a cold start or a dropped
  // connection is the question never arriving. Caching THAT as "no tenant
  // columns" once turned every scoped query in the process into an unfiltered
  // one for its whole life; answering "no" for the single call is the same
  // mistake for one request. So: cache nothing and answer null.
  const definitive = probe.status === 400 || probe.status === 404
    || isMissingProjectColumnError(probe.error);
  if (definitive) {
    SUPPORT_CACHE.set(tableName, false);
    NEGATIVE_AT.set(tableName, Date.now());
    return false;
  }
  return null;
}

// Forget a cached answer so the next call asks the database again. For a
// process that cached "no tenant columns" and then had them added under it.
function forgetProjectColumnProbe(table) {
  SUPPORT_CACHE.delete(safeText(table));
  NEGATIVE_AT.delete(safeText(table));
}

// Boolean view for callers that already refuse on their own (the outreach
// stores): anything but a definite yes counts as no.
async function supportsProjectColumns(table) {
  return (await probeProjectColumns(table)) === true;
}

// The scoped helpers below cannot tell "no tenant columns" from "could not
// find out", and guessing the first means running unfiltered. They refuse.
async function requireProbeAnswer(table) {
  const answer = await probeProjectColumns(table);
  if (answer === null) {
    const error = new Error(
      'The database did not answer in time, so this request was stopped rather than run without its client filter. Please try again.'
    );
    error.status = 503;
    error.code = 'SCOPE_UNAVAILABLE';
    throw error;
  }
  return answer;
}

function getScopeValues(scope) {
  return {
    projectId: safeText(scope?.projectId || scope?.project_id),
    userId: safeText(scope?.userId || scope?.user_id),
  };
}

function isStrictProjectScope() {
  const raw = String(process.env.STRICT_PROJECT_SCOPE || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

function projectCompatOr(projectId, userId) {
  const pid = encodeURIComponent(projectId);
  if (isStrictProjectScope()) {
    // PostgREST or= requires parenthesized conditions; bare or=project_id.eq.*
    // is parsed as column "orproject_id" (see contacts list after STRICT_PROJECT_SCOPE).
    return `(project_id.eq.${pid})`;
  }
  const uid = encodeURIComponent(userId || '');
  if (uid) {
    // Backward compatibility (disable via STRICT_PROJECT_SCOPE=true after backfill):
    // - include selected project rows
    // - include legacy rows with null project_id owned by the current user
    //   (or without owner_user_id set from pre-project migrations)
    return `(project_id.eq.${pid},and(project_id.is.null,or(owner_user_id.eq.${uid},owner_user_id.is.null)))`;
  }
  return `(project_id.eq.${pid},project_id.is.null)`;
}

async function scopedListQuery(table, baseQuery, scope) {
  const { projectId, userId } = getScopeValues(scope);
  if (!projectId) return String(baseQuery || '');
  const supports = await requireProbeAnswer(table);
  if (!supports) return String(baseQuery || '');
  return appendQuery(baseQuery, `or=${projectCompatOr(projectId, userId)}`);
}

async function scopedIdQuery(table, idQuery, scope) {
  const { projectId, userId } = getScopeValues(scope);
  if (!projectId) return String(idQuery || '');
  const supports = await requireProbeAnswer(table);
  if (!supports) return String(idQuery || '');
  return appendQuery(idQuery, `or=${projectCompatOr(projectId, userId)}`);
}

async function scopedInsertRow(table, rowInput, scope) {
  const row = rowInput && typeof rowInput === 'object' ? { ...rowInput } : {};
  const { projectId, userId } = getScopeValues(scope);
  if (!projectId) return row;
  const supports = await requireProbeAnswer(table);
  if (!supports) return row;
  row.project_id = projectId;
  if (userId) row.owner_user_id = userId;
  return row;
}

async function scopedPatchRow(table, patchInput, scope) {
  const patch = patchInput && typeof patchInput === 'object' ? { ...patchInput } : {};
  const { userId } = getScopeValues(scope);
  const supports = await requireProbeAnswer(table);
  if (!supports) return patch;
  if (userId && !('owner_user_id' in patch)) patch.owner_user_id = userId;
  return patch;
}

module.exports = {
  isStrictProjectScope,
  supportsProjectColumns,
  forgetProjectColumnProbe,
  scopedListQuery,
  scopedIdQuery,
  scopedInsertRow,
  scopedPatchRow,
};
