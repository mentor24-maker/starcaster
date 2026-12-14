'use strict';

/**
 * SC-1011 — a scheduled post is sent from its own project's connected account,
 * never from StarCaster's shared keys; a project with no connection fails with
 * a named error and nothing is sent.
 *
 * The decision lives in lib/scheduledPostCredentials.js; the sender's
 * "every project, not only one" property is read from the store (listDuePosts
 * with the cron's empty scope) and the wiring from routes/engage.js.
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { planScheduledCredentials, shouldRetryScheduled, RETRY_WINDOW_MS } = require('../../lib/scheduledPostCredentials.js');

const ROOT = path.join(__dirname, '..', '..');

function deps({ source = 'connection', ok = true, status = 200, error = '', code = '' } = {}) {
  const calls = [];
  return {
    calls,
    resolveCredentials: async (provider, projectId, opts) => {
      calls.push({ provider, projectId, opts });
      if (!ok) return { ok: false, status, error, code };
      return { ok: true, status: 200, data: { source, values: {} } };
    },
    getProjectName: async () => 'Dane of Earth',
  };
}

test('a due post for a project with its own X connection uses that connection', async () => {
  const d = deps({ source: 'connection' });
  const plan = await planScheduledCredentials(
    { channel: 'x', projectId: 'p1', ownerUserId: 'u1' }, d);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.credOpts, { projectId: 'p1', userId: 'u1' });
  assert.equal(plan.credOpts.envOnly, undefined, 'the shared keys are not asked for');
  assert.deepEqual(d.calls, [{ provider: 'x', projectId: 'p1', opts: { userId: 'u1' } }]);
});

test('every connectable channel resolves its own provider key', async () => {
  const want = { x: 'x', facebook: 'facebook_page', instagram: 'instagram', threads: 'threads', bluesky: 'bluesky', buffer: 'buffer' };
  for (const [channel, provider] of Object.entries(want)) {
    const d = deps();
    const plan = await planScheduledCredentials({ channel, projectId: 'p1' }, d);
    assert.equal(plan.ok, true, channel);
    assert.equal(d.calls[0].provider, provider, channel);
  }
});

test('a due post for a project with no connection fails with a named error and sends nothing', async () => {
  const plan = await planScheduledCredentials(
    { channel: 'x', projectId: 'p1' }, deps({ source: 'environment' }));
  assert.equal(plan.ok, false);
  assert.match(plan.error, /Dane of Earth has no X account connected/);
  assert.match(plan.error, /NOT sent from StarCaster's own account/);
  assert.equal(plan.credOpts, undefined, 'no credentials handed on, so nothing can send');
});

test('the error names the channel it was for', async () => {
  const plan = await planScheduledCredentials(
    { channel: 'facebook', projectId: 'p1' }, deps({ source: 'environment' }));
  assert.match(plan.error, /has no Facebook account connected/);
});

test('a lookup that could not answer refuses (503) rather than falling back', async () => {
  const plan = await planScheduledCredentials(
    { channel: 'x', projectId: 'p1' }, deps({ ok: false, status: 503, error: 'lookup down' }));
  assert.equal(plan.ok, false);
  assert.equal(plan.status, 503);
  assert.match(plan.error, /lookup down/);
});

const DUE = '2026-12-21T12:00:00.000Z';
const dueMs = new Date(DUE).getTime();

test('a lookup that failed with ANY status (502, 500, 503) is retried, decided by code not number', async () => {
  for (const status of [502, 500, 503]) {
    const plan = await planScheduledCredentials({ channel: 'x', projectId: 'p1' },
      deps({ ok: false, status, error: 'down', code: 'CONNECTION_LOOKUP_FAILED' }));
    assert.equal(plan.code, 'CONNECTION_LOOKUP_FAILED');
    assert.equal(shouldRetryScheduled(plan, { scheduledFor: DUE }, dueMs + 60000), true, String(status));
  }
});

test('a 503 that is NOT a lookup failure or lapse is not retried', async () => {
  const plan = await planScheduledCredentials({ channel: 'x', projectId: 'p1' },
    deps({ ok: false, status: 503, error: 'half a credential', code: 'CONNECTION_INCOMPLETE' }));
  assert.equal(shouldRetryScheduled(plan, { scheduledFor: DUE }, dueMs + 60000), false);
});

test('a revoked/unusable connection is retried only inside the window, then failed for good', async () => {
  const plan = await planScheduledCredentials({ channel: 'x', projectId: 'p1' },
    deps({ ok: false, status: 503, error: 'revoked', code: 'CONNECTION_UNUSABLE' }));
  const post = { scheduledFor: DUE };
  assert.equal(shouldRetryScheduled(plan, post, dueMs + RETRY_WINDOW_MS - 1), true);
  assert.equal(shouldRetryScheduled(plan, post, dueMs + RETRY_WINDOW_MS + 1), false, 'a week late is never sent');
  assert.equal(shouldRetryScheduled(plan, post, dueMs + 7 * 24 * 3600 * 1000), false);
});

test('a no-connection refusal and a post with no due time are never retried', async () => {
  const none = await planScheduledCredentials({ channel: 'x', projectId: 'p1' }, deps({ source: 'environment' }));
  assert.equal(shouldRetryScheduled(none, { scheduledFor: DUE }, dueMs + 1000), false);
  const lapse = { ok: false, code: 'CONNECTION_UNUSABLE' };
  assert.equal(shouldRetryScheduled(lapse, { scheduledFor: '' }, dueMs), false);
});

test('a post with no project uses the shared keys, exactly as today, without looking anything up', async () => {
  const d = deps();
  const plan = await planScheduledCredentials({ channel: 'x', projectId: '' }, d);
  assert.deepEqual(plan, { ok: true, credOpts: { envOnly: true }, source: 'shared' });
  assert.equal(d.calls.length, 0);
});

test('a channel with no connection kind (telegram) keeps the shared keys', async () => {
  const d = deps();
  const plan = await planScheduledCredentials({ channel: 'telegram', projectId: 'p1' }, d);
  assert.deepEqual(plan.credOpts, { envOnly: true });
  assert.equal(d.calls.length, 0);
});

test('the sender reads due posts across every project, not one', () => {
  const store = fs.readFileSync(path.join(ROOT, 'lib', 'promoteSocialStore.js'), 'utf8');
  const route = fs.readFileSync(path.join(ROOT, 'routes', 'engage.js'), 'utf8');
  // The cron carries no signed-in user, so requestProjectScope gives an empty
  // scope, and scopedListQuery adds no project filter for an empty scope.
  const projectScope = fs.readFileSync(path.join(ROOT, 'lib', 'projectScope.js'), 'utf8');
  assert.match(projectScope, /if \(!projectId\) return String\(baseQuery/);
  assert.match(store, /async function listDuePosts\(scope = null/);
  assert.match(route, /listDuePosts\(scope\)/);
});

test('the route sends scheduled project posts through the plan, and fails them when refused', () => {
  const route = fs.readFileSync(path.join(ROOT, 'routes', 'engage.js'), 'utf8');
  assert.match(route, /planScheduledCredentials\(post/);
  assert.match(route, /shouldRetryScheduled\(scheduledPlan, post\)/);
  assert.doesNotMatch(route, /req\?\.cronPublish\s*\n\s*\? \{ envOnly: true \}/);
});
