'use strict';

/**
 * routes/activityLog.js
 * API endpoints for the Activity Log.
 *
 * #9 — Standardized API Response Envelope: sendOk() / sendErr() throughout.
 *
 * GET  /api/activity-log   → list entries (paginated, filterable)
 * Entries are written only by the server (lib/activityLog.js). There is no
 * browser write: a caller could record an entry under anyone's name.
 */

const { sendOk, sendErr } = require('./http');
const { listActivityLog } = require('../lib/activityLog');
const { isPlatformAdmin } = require('../lib/platformRole');

const PREFIX = '/api/activity-log';

const manifest = {
  id:       'activityLog',
  label:    'Activity Log',
  prefixes: [PREFIX]
};

async function handle(req, res, pathname, method) {
  if (!pathname.startsWith(PREFIX)) return false;

  // GET /api/activity-log
  if (method === 'GET' && pathname === PREFIX) {
    const url        = new URL(req.url, 'http://localhost');
    const limit      = url.searchParams.get('limit');
    const offset     = url.searchParams.get('offset');
    const entityType = url.searchParams.get('entity_type') || undefined;
    const action     = url.searchParams.get('action')      || undefined;

    const result = await listActivityLog({
      limit, offset, entityType, action,
      projectId: req?.projectContext?.project?.id || '',
      all: isPlatformAdmin(req),
    });
    if (!result.ok) {
      return sendErr(res, 500, `Could not read the activity log: ${result.error}`, { code: 'ACTIVITY_LOG_READ_FAILED' }), true;
    }
    const entries = result.entries || [];
    return sendOk(res, 200, entries, { entries }, { total: result.total || entries.length }), true;
  }

  return false;
}

module.exports = { handle, manifest };
