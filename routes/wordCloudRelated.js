'use strict';

/**
 * Word cloud Discovery "Search the web for related words" (SC-1150).
 *
 *   POST /api/builder/word-cloud-related   { words: ["tennis", ...], count: 20 }
 *        -> { ok, data: { terms: ["junior tennis", ...], searches: 2 } }   most related first
 *
 * Signed-in only, scoped to the active project, and rate limited because every
 * call is billed: up to 3 web searches plus the text the model reads. The call
 * goes through the AI door (lib/aiClient.js) so it is metered and priced under
 * the project. Nothing is saved here: the panel only lists what came back.
 * When no search actually ran, nothing is suggested. The words and the answer
 * rules are lib/wordCloudRelated.js.
 *
 * Its own module rather than a branch in routes/builder.js, per routes/CLAUDE.md.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { requestProjectScope } = require('../lib/requestProjectScope');
const cloud = require('../lib/wordCloudRelated');

const manifest = {
  id: 'word-cloud-related',
  label: 'Word cloud: search the web for related words',
  prefixes: ['/api/builder/word-cloud-related'],
};

/** true when this module answered the request. */
async function handle(req, res, pathname, method, deps = {}) {
  if (pathname !== '/api/builder/word-cloud-related') return false;
  if (String(method || '').toUpperCase() !== 'POST') {
    sendErr(res, 405, 'Use POST', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  if (!req.authUser || !req.authUser.id) {
    sendErr(res, 401, 'Sign in to search the web for related words.', { code: 'UNAUTHENTICATED' });
    return true;
  }
  const scope = requestProjectScope(req);
  // Without a project the spend would be metered against nobody and escape the daily cap.
  if (!scope.projectId) {
    sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
    return true;
  }
  // checkEndpointLimit returns true when it has ALREADY sent the 429 (landmine 11).
  if (checkEndpointLimit(req, res, 'builder.wordCloudRelated')) return true;

  const body = await parseJsonBody(req).catch(() => ({}));
  const read = cloud.readWords(body);
  if (read.problem) {
    sendErr(res, 400, read.problem.replace('so there is something to weigh', 'so there is something to search for'), { code: 'VALIDATION_ERROR' });
    return true;
  }
  const count = cloud.readCount(body);
  const q = cloud.relatedPrompt(read.words, count);
  const generate = deps.generate || require('../lib/aiClient').generate;
  const aiRes = await generate({
    feature: cloud.FEATURE,
    tier: 'fast',
    system: q.system,
    messages: q.user,
    webSearch: { maxUses: cloud.SEARCHES_MAX },
    maxTokens: 4096,
    timeoutMs: cloud.TIMEOUT_MS,
    scope: { projectId: scope.projectId, userId: scope.userId, projectIds: scope.projectIds },
  });
  if (!aiRes.ok) {
    const status = require('../lib/aiDoorStatus').doorFailureStatus(aiRes);
    sendErr(res, status, `${cloud.failureMessage(aiRes)} Nothing was changed.`);
    return true;
  }
  // Never words from the model's memory: an answer counts only when a search ran.
  const ran = aiRes.searches && aiRes.searches.ran;
  if (!(ran > 0)) {
    sendErr(res, 502, `${cloud.failureMessage({ code: 'search_not_run' })} Nothing was changed.`, { code: 'SEARCH_NOT_RUN' });
    return true;
  }
  const terms = cloud.readRelated(aiRes.text, read.words);
  if (terms.problem) {
    sendErr(res, 502, terms.problem, { code: 'BAD_ANSWER' });
    return true;
  }
  sendOk(res, 200, { terms: terms.terms.slice(0, count + 10), searches: ran });
  return true;
}

module.exports = { handle, manifest };
