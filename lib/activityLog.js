'use strict';

/**
 * lib/activityLog.js
 * Helpers for writing to and reading from the activity_log Supabase table.
 *
 * Usage (fire-and-forget — never awaited in hot paths):
 *   const { logActivity } = require('./activityLog');
 *   logActivity({ action: 'contact.created', entityType: 'contact',
 *                 entityId: id, summary: `Contact ${email} added` });
 *
 * The `log()` call is intentionally non-blocking and swallows errors so a
 * logging failure never breaks the primary operation.
 */

const { sbQuery, isConfigured } = require('./supabase');
const { currentScope } = require('./requestScopeContext');

const TABLE = 'activity_log';

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

/**
 * Log one activity entry.
 * @param {object} opts
 * @param {string}  opts.action      Dot-namespaced verb, e.g. 'contact.created'
 * @param {string}  [opts.actor]     Who triggered it (default: 'system')
 * @param {string}  [opts.entityType] e.g. 'contact', 'campaign', 'segment'
 * @param {string}  [opts.entityId]  ID of the affected record
 * @param {string}  opts.summary     Human-readable one-liner shown in the UI
 * @param {object}  [opts.meta]      Any additional JSON context
 * @param {string}  [opts.projectId] Project the entry belongs to. Defaults to the
 *                                   project of the request being handled.
 * @returns {Promise<void>}          Resolves once inserted (errors are swallowed)
 */
async function logActivity({ action, actor = 'system', entityType = null,
                              entityId = null, summary, meta = {}, projectId = '' }) {
  if (!isConfigured()) return;          // no Supabase config → skip silently
  if (!action || !summary) return;

  try {
    const scope = currentScope();
    const project = String(projectId || scope.projectId || '').trim();
    const row = {
      action,
      actor,
      entity_type: entityType,
      entity_id:   entityId ? String(entityId) : null,
      summary,
      meta
    };
    // Both columns, or neither (landmine 12).
    if (project) {
      row.project_id = project;
      if (scope.userId) row.owner_user_id = scope.userId;
    }
    const res = await sbQuery({ method: 'POST', table: TABLE, body: row });
    if (res && res.ok === false) {
      console.warn('[activityLog] write refused:', res.error || res.status);
    }
  } catch (err) {
    // Logging must never break the calling operation.
    console.warn('[activityLog] write failed:', err.message || err);
  }
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

const DEFAULT_LIMIT = 50;
const MAX_LIMIT     = 200;

/**
 * Fetch a page of activity log entries, newest first.
 * @param {object} [opts]
 * @param {number}  [opts.limit]      Max rows (default 50, cap 200)
 * @param {number}  [opts.offset]     Pagination offset (default 0)
 * @param {string}  [opts.entityType] Filter to one entity type
 * @param {string}  [opts.action]     Filter to one action prefix (e.g. 'contact')
 * @param {string}  [opts.projectId]  Only this project's entries
 * @param {boolean} [opts.all]        Platform owner/admin: every entry, including
 *                                    old ones that carry no project
 * @returns {Promise<{ ok: boolean, entries: object[], total: number|null, error?: string }>}
 *   `ok: false` means the read FAILED — never the same as an empty log.
 */
async function listActivityLog({ limit = DEFAULT_LIMIT, offset = 0,
                                  entityType, action, projectId = '', all = false } = {}) {
  if (!isConfigured()) return { ok: false, entries: [], total: 0, error: 'The database is not configured.' };

  const project = String(projectId || '').trim();
  // Never fall back to "everything" for a caller who is not allowed it.
  if (!all && !project) return { ok: true, entries: [], total: 0 };

  const safeLimit  = Math.min(Math.max(1, Number(limit)  || DEFAULT_LIMIT), MAX_LIMIT);
  const safeOffset = Math.max(0, Number(offset) || 0);

  let query = `select=*&order=created_at.desc&limit=${safeLimit}&offset=${safeOffset}`;
  if (!all) query += `&project_id=eq.${encodeURIComponent(project)}`;
  if (entityType) query += `&entity_type=eq.${encodeURIComponent(entityType)}`;
  if (action)     query += `&action=like.${encodeURIComponent(action + '%')}`;

  try {
    const res = await sbQuery({ method: 'GET', table: TABLE, query });
    if (!res || res.ok === false) {
      console.warn('[activityLog] read failed:', res && (res.error || res.status));
      return { ok: false, entries: [], total: 0, error: (res && res.error) || 'The activity log could not be read.' };
    }
    return { ok: true, entries: Array.isArray(res.data) ? res.data : [], total: null };
  } catch (err) {
    console.warn('[activityLog] read failed:', err.message || err);
    return { ok: false, entries: [], total: 0, error: err.message || 'The activity log could not be read.' };
  }
}

module.exports = { logActivity, listActivityLog };
