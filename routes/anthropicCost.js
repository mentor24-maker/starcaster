'use strict';

/**
 * The saved daily copy of Anthropic's cost report (SC-971). Logic: lib/anthropicBilling.js
 * (the read) and lib/anthropicCostStore.js (the table).
 *
 *   GET|POST /api/anthropic-cost/refresh  the daily pull — CRON ONLY
 *   GET      /api/anthropic-cost/daily    the saved rows, for Phoebe
 *
 * PUBLIC by necessity for /daily (Phoebe has no StarCaster login), so
 * routes/index.js exempts that ONE exact path, GET only. It grants nothing by
 * itself: the call must carry `Authorization: Bearer <ANTHROPIC_COST_READ_TOKEN>`
 * (or be a signed-in platform owner), and it refuses everything (503) while the
 * token is unset. The token opens this read and nothing else; the Admin key
 * that fills the table never leaves the server and is never in any answer.
 */

const crypto = require('crypto');
const { sendOk, sendErr, getUrlObj } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');

const PREFIX = '/api/anthropic-cost';
const DAILY_PATH = `${PREFIX}/daily`;
const REFRESH_PATH = `${PREFIX}/refresh`;
const manifest = { id: 'anthropicCost', label: 'Anthropic daily cost copy', prefixes: [PREFIX] };

/** True when the bearer token matches ANTHROPIC_COST_READ_TOKEN (compared in constant time). */
function hasReadToken(req) {
  const expected = String(process.env.ANTHROPIC_COST_READ_TOKEN || '').trim();
  const header = String(req?.headers?.authorization || '').trim();
  if (!expected || !/^Bearer\s/i.test(header)) return false;
  const given = header.replace(/^Bearer\s+/i, '').trim();
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function isOwner(req) {
  return String(req?.authUser?.role || '').trim().toLowerCase() === 'owner';
}

async function handle(req, res, pathname, method) {
  if (pathname !== DAILY_PATH && pathname !== REFRESH_PATH) return false;

  if (pathname === REFRESH_PATH) {
    if (method !== 'GET' && method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (!req.cronPublish) {
      return sendErr(res, 403, 'The Anthropic cost pull runs on a schedule only', { code: 'CRON_ONLY' }), true;
    }
    const { getAnthropicDailyRows } = require('../lib/anthropicBilling');
    const store = require('../lib/anthropicCostStore');
    const asked = Number(getUrlObj(req).searchParams.get('days'));
    const days = Number.isInteger(asked) && asked >= 1 ? Math.min(asked, 30) : 7;
    const read = await getAnthropicDailyRows({ days });
    if (!read.ok) {
      console.error(`[anthropic-cost] pull FAILED: ${read.error}`);
      return sendErr(res, 502, read.error, { code: 'COST_UNREADABLE' }), true;
    }
    if (read.data.status === 'not-connected') {
      console.error('[anthropic-cost] pull SKIPPED: ANTHROPIC_ADMIN_KEY is not set');
      return sendOk(res, 200, { status: 'not-connected', saved: 0 }), true;
    }
    const saved = await store.saveRows(read.data.rows, read.data.readAt);
    if (!saved.ok) {
      console.error(`[anthropic-cost] save FAILED: ${saved.error}`);
      return sendErr(res, 502, saved.error, { code: 'COST_NOT_SAVED' }), true;
    }
    const { byKeyError, keyNamesError } = read.data;
    const note = `${byKeyError ? ` byKeyError="${byKeyError}"` : ''}${keyNamesError ? ` keyNamesError="${keyNamesError}"` : ''}`;
    // A half-read night is logged as a failure so the job does not read as healthy.
    if (note) console.error(`[anthropic-cost] pull PARTIAL days=${days} rows=${saved.data.saved}${note}`);
    else console.log(`[anthropic-cost] pull days=${days} rows=${saved.data.saved}`);
    return sendOk(res, 200, { status: 'ok', days, saved: saved.data.saved, byKeyError, keyNamesError }), true;
  }

  // GET /api/anthropic-cost/daily
  if (method !== 'GET') return sendErr(res, 405, 'Only GET is accepted here', { code: 'METHOD_NOT_ALLOWED' }), true;
  if (checkEndpointLimit(req, res, 'anthropicCost.read')) return true;
  if (!isOwner(req)) {
    if (!String(process.env.ANTHROPIC_COST_READ_TOKEN || '').trim()) {
      return sendErr(res, 503, 'The Anthropic cost read token is not set up on this server', { code: 'TOKEN_NOT_CONFIGURED' }), true;
    }
    if (!hasReadToken(req)) return sendErr(res, 401, 'Not authenticated', { code: 'AUTH_REQUIRED' }), true;
  }
  const store = require('../lib/anthropicCostStore');
  const asked = getUrlObj(req).searchParams.get('days');
  const result = await store.listRows(asked || 30);
  if (!result.ok) return sendErr(res, result.status || 502, result.error, { code: 'COST_READ_FAILED' }), true;
  const { days, since, rows } = result.data;
  const latest = rows.reduce((m, r) => (r.read_at > m ? r.read_at : m), '');
  return sendOk(res, 200, {
    days,
    since,
    // `days` counts back from now, so the window runs from `since` (UTC midnight of that date) to today inclusive.
    window: `${since} to today (UTC), inclusive`,
    // Empty is said, not implied: the nightly pull has not saved anything in this window.
    note: rows.length ? '' : `No saved rows since ${since}: the daily pull has not run yet, or ANTHROPIC_ADMIN_KEY is not set.`,
    lastReadAt: latest || null,
    rows,
  }), true;
}

module.exports = { handle, manifest, hasReadToken, DAILY_PATH, REFRESH_PATH };
