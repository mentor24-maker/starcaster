'use strict';

/**
 * Word cloud "Suggest weights with AI" (SC-1148).
 *
 *   POST /api/builder/word-cloud-weights   { words: ["Ideas", ...] }
 *        -> { ok, data: { weights: [7, 3, ...] } }   one whole weight 1..10 per word
 *
 * Signed-in only, scoped to the active project, and rate limited because every
 * call spends AI money. The call goes through the AI door (lib/aiClient.js) so
 * it is metered and billed under the project. Nothing is saved here: the panel
 * only fills its boxes. The words and the answer rules are lib/wordCloudWeights.js.
 *
 * Its own module rather than a branch in routes/builder.js, per routes/CLAUDE.md.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { requestProjectScope } = require('../lib/requestProjectScope');
const cloud = require('../lib/wordCloudWeights');

const manifest = {
  id: 'word-cloud-weights',
  label: 'Word cloud: suggest weights with AI',
  prefixes: ['/api/builder/word-cloud-weights'],
};

/** true when this module answered the request. */
async function handle(req, res, pathname, method, deps = {}) {
  if (pathname !== '/api/builder/word-cloud-weights') return false;
  if (String(method || '').toUpperCase() !== 'POST') {
    sendErr(res, 405, 'Use POST', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  if (!req.authUser || !req.authUser.id) {
    sendErr(res, 401, 'Sign in to use AI suggestions.', { code: 'UNAUTHENTICATED' });
    return true;
  }
  const scope = requestProjectScope(req);
  // Without a project the spend would be metered against nobody and escape the daily cap.
  if (!scope.projectId) {
    sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
    return true;
  }
  // checkEndpointLimit returns true when it has ALREADY sent the 429 (landmine 11).
  if (checkEndpointLimit(req, res, 'builder.wordCloudWeights')) return true;

  const read = cloud.readWords(await parseJsonBody(req).catch(() => ({})));
  if (read.problem) {
    sendErr(res, 400, read.problem, { code: 'VALIDATION_ERROR' });
    return true;
  }
  const q = cloud.weightPrompt(read.words);
  const generate = deps.generate || require('../lib/aiClient').generate;
  const aiRes = await generate({
    feature: cloud.FEATURE,
    tier: 'fast',
    system: q.system,
    messages: q.user,
    schema: cloud.WEIGHTS_SCHEMA,
    maxTokens: 1024,
    timeoutMs: 30000,
    scope: { projectId: scope.projectId, userId: scope.userId, projectIds: scope.projectIds },
  });
  if (!aiRes.ok) {
    const status = require('../lib/aiDoorStatus').doorFailureStatus(aiRes);
    sendErr(res, status, `The AI could not suggest weights, so they were left as they were. ${aiRes.error || ''}`.trim());
    return true;
  }
  const weights = cloud.readWeights(aiRes.json, read.words.length);
  if (weights.problem) {
    sendErr(res, 502, weights.problem, { code: 'BAD_ANSWER' });
    return true;
  }
  sendOk(res, 200, { weights: weights.weights });
  return true;
}

module.exports = { handle, manifest };
