'use strict';

/**
 * Word cloud Discovery, web pages (SC-1149).
 *
 *   POST /api/builder/word-cloud-pages   { addresses: ["https://example.org/a", ...] }
 *        -> { ok, data: { pages: [ { address, text, partial? } | { address, problem } ] } }
 *
 * One answer per address, in order; an address that could not be read is named
 * with its reason, never reported as a page with no words. Signed-in only: the
 * server opens addresses a caller typed, so it is never open to the public.
 * Private and local addresses are refused, redirects included, by
 * lib/safeFetchUrl.js. Nothing is stored. The reading is lib/wordCloudPageText.js.
 *
 * Its own module rather than a branch in routes/builder.js, per routes/CLAUDE.md
 * and the way SC-1148's route was made.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { requestProjectScope } = require('../lib/requestProjectScope');
const pageText = require('../lib/wordCloudPageText');

const manifest = {
  id: 'word-cloud-pages',
  label: 'Word cloud Discovery: read web pages',
  prefixes: ['/api/builder/word-cloud-pages'],
};

/** true when this module answered the request. */
async function handle(req, res, pathname, method, deps = {}) {
  if (pathname !== '/api/builder/word-cloud-pages') return false;
  if (String(method || '').toUpperCase() !== 'POST') {
    sendErr(res, 405, 'Use POST', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  if (!req.authUser || !req.authUser.id) {
    sendErr(res, 401, 'Sign in to read web pages.', { code: 'UNAUTHENTICATED' });
    return true;
  }
  if (!requestProjectScope(req).projectId) {
    sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
    return true;
  }
  // checkEndpointLimit returns true when it has ALREADY sent the 429 (landmine 11).
  if (checkEndpointLimit(req, res, 'builder.wordCloudPages')) return true;

  const read = pageText.readAddresses(await parseJsonBody(req).catch(() => ({})));
  if (read.problem) {
    sendErr(res, 400, read.problem, { code: 'VALIDATION_ERROR' });
    return true;
  }
  const readOne = deps.readWebPage || pageText.readWebPage;
  sendOk(res, 200, { pages: await Promise.all(read.addresses.map((a) => readOne(a))) });
  return true;
}

module.exports = { handle, manifest };
