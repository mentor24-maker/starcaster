'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1184 review: POST /api/acquire/youtube-comments/assign called
 * requestScope(), which does not exist in routes/acquire.js, so the button threw
 * a ReferenceError every time. The store tests called the store directly and
 * stayed green. This one goes through the real route and checks the store is
 * handed the caller's project.
 */

const seen = [];
function stub(id, change) {
  const file = require.resolve(id);
  const real = require(file);
  require.cache[file].exports = { ...real, ...change(real) };
}
stub('../../lib/rateLimiter.js', () => ({ checkEndpointLimit: () => false }));
stub('../../lib/activityLog.js', () => ({ logActivity: () => {} }));
stub('../../lib/acquire/YoutubeCommentsStore.js', () => ({
  assignCommentsToCampaign: async (comments, campaignId, scope) => {
    seen.push({ comments, campaignId, scope });
    return { ok: true, status: 200, data: [] };
  },
}));

const route = require('../../routes/acquire.js');

test('assigning comments to a campaign reaches the store with the current project', async () => {
  const pathname = '/api/acquire/youtube-comments/assign';
  const req = {
    method: 'POST', url: pathname, headers: { host: 'localhost', 'content-type': 'application/json' },
    body: { campaignId: 'camp1', comments: [{ id: 'c1', video_id: 'abcdefghijk', text: 'hi' }] },
    authUser: { id: 'u1', role: 'owner' },
    projectContext: { project: { id: 'proj_a' }, membership: { role: 'owner' } },
  };
  const out = { status: 0, payload: null };
  const res = {
    set statusCode(v) { out.status = v; },
    get statusCode() { return out.status; },
    setHeader() {},
    writeHead(v) { out.status = v; },
    end(t) { out.payload = t ? JSON.parse(t) : null; },
  };
  assert.equal(await route.handle(req, res, pathname, 'POST'), true);
  assert.equal(out.status, 200, JSON.stringify(out.payload));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].scope.projectId, 'proj_a');
});
