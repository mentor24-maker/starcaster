'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * SC-968: Reel Spinner's daily AI limit. At or over it (or with a spend that
 * cannot be read) a paid job is put back with no attempt used and no AI call;
 * the day turns over at midnight Mountain time; the bus hears once a day.
 */

const { openQueue } = require('../../workers/studio/queue.js');
const momentsPass = require('../../workers/studio/momentsPass.js');
const recutPass = require('../../workers/studio/recutPass.js');
const copyPass = require('../../workers/studio/youtubeCopyPass.js');
const { dailyLimitState, dailyLimitGate, TICK_CACHE_MS } = require('../../workers/studio/dailyLimit.js');
const rules = require('../../lib/studioDailyLimit.js');
const { toLimits } = require('../../lib/videoStudioDailyLimitStore.js');

const PROJECT = 'proj_studio';
const ENV = { STUDIO_PROJECT_ID: PROJECT };
const SCOPE = { projectId: PROJECT };
const SRC = '11111111-1111-4111-8111-111111111111';
const T0 = Date.parse('2026-12-09T20:00:00Z');

function tmpQueue(t, clock = () => T0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-limit-'));
  const queue = openQueue(path.join(dir, 'queue.sqlite'), { clock });
  t.after(() => { queue.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return queue;
}

const row = (model, prompt, completion, provider = 'anthropic') => ({
  provider, created_at: '2026-12-09T18:00:00Z', metadata: { model, prompt_tokens: prompt, completion_tokens: completion },
});
// Sonnet 5.5 is $2 in / $10 out per million: this row is exactly $0.30.
const THIRTY_CENTS = row('claude-sonnet-5-5', 100000, 10000);

function catalog(rows, limits = { daily_limit_usd: 1, daily_limit_calls: 20 }) {
  return {
    getDailyLimits: async () => ({ ok: true, data: toLimits(limits) }),
    getDailySpend: async () => ({ ok: true, data: { day: '2026-12-09', ...rules.addUp(rows) } }),
  };
}

test('under the limit nothing is held; at the dollar limit it is', async () => {
  const under = await dailyLimitState({ scope: SCOPE, catalog: catalog([THIRTY_CENTS, THIRTY_CENTS, THIRTY_CENTS]) });
  assert.equal(under.held, false);
  const at = await dailyLimitState({ scope: SCOPE, catalog: catalog([THIRTY_CENTS], { daily_limit_usd: 0.3, daily_limit_calls: 20 }) });
  assert.equal(at.held, true);
  assert.equal(at.which, 'usd');
  assert.match(at.reason, /\$0\.30/);
  assert.match(at.reason, /until tomorrow/);
});

test('the call count limit stops the day even when the dollars are tiny', async () => {
  const cheap = row('claude-haiku-5-5', 10, 10);
  const s = await dailyLimitState({ scope: SCOPE, catalog: catalog([cheap, cheap], { daily_limit_usd: 1, daily_limit_calls: 2 }) });
  assert.equal(s.held, true);
  assert.equal(s.which, 'calls');
});

test('a spend that cannot be read counts as over, and says so rather than $0', async () => {
  for (const getDailySpend of [async () => ({ ok: false, error: 'relation does not exist' }), async () => { throw new Error('socket hang up'); }]) {
    const s = await dailyLimitState({ scope: SCOPE, catalog: { ...catalog([]), getDailySpend } });
    assert.equal(s.held, true);
    assert.equal(s.unreadable, true);
    assert.match(s.reason, /could not be read/);
    assert.doesNotMatch(s.reason, /\$0/);
  }
});

test('an unpriced model counts toward the call limit and is named, not priced at $0 silently', async () => {
  const other = row('gpt-9', 100, 100, 'openai');
  const sum = rules.addUp([other, THIRTY_CENTS]);
  assert.equal(sum.calls, 2);
  assert.equal(sum.unpricedCalls, 1);
  const s = await dailyLimitState({ scope: SCOPE, catalog: catalog([other, other], { daily_limit_usd: 1, daily_limit_calls: 2 }) });
  assert.equal(s.held, true);
  assert.match(s.reason, /2 of them unpriced \(gpt-9\)/);
});

test('the day turns over at midnight Mountain time, winter and summer', () => {
  assert.deepEqual(rules.mountainDay(Date.parse('2026-12-10T06:59:59Z')), { day: '2026-12-09', since: '2026-12-09T07:00:00.000Z' });
  assert.deepEqual(rules.mountainDay(Date.parse('2026-12-10T07:00:00Z')), { day: '2026-12-10', since: '2026-12-10T07:00:00.000Z' });
  assert.equal(rules.mountainDay(Date.parse('2027-07-01T12:00:00Z')).since, '2027-07-01T06:00:00.000Z');
  // The days the clocks change.
  assert.equal(rules.mountainDay(Date.parse('2027-03-14T20:00:00Z')).since, '2027-03-14T07:00:00.000Z');
  assert.equal(rules.mountainDay(Date.parse('2027-11-07T20:00:00Z')).since, '2027-11-07T06:00:00.000Z');
});

const boom = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => { throw new Error(`reached ${String(k)}`); }) });

for (const [name, run, enqueue, stage] of [
  ['moments', momentsPass.runMoments, (q) => momentsPass.enqueueMoments(q, { sourceId: SRC }), momentsPass.STAGE_MOMENTS],
  ['re-cut', recutPass.runRecut, (q) => recutPass.enqueueRecut(q, { editId: SRC }), recutPass.STAGE_RECUT],
  ['YouTube text', copyPass.runYoutubeCopy, (q) => copyPass.enqueueYoutubeCopy(q, { editId: SRC }), copyPass.STAGE_YOUTUBE_COPY],
]) {
  test(`${name}: over the limit, the job waits with no attempt used and nothing else touched`, async (t) => {
    const queue = tmpQueue(t);
    enqueue(queue);
    const posts = [];
    const report = await run({
      queue, owner: 'limit-test', env: ENV, log: () => {},
      readAiPause: async () => ({ ok: true, data: { paused: false } }),
      postBus: async (m) => { posts.push(m); return { ok: true }; },
      catalog: new Proxy(catalog([THIRTY_CENTS], { daily_limit_usd: 0.01 }), {
        get: (target, k) => (k in target ? target[k] : boom[k]),
      }),
    });
    assert.equal(report.paused.length, 1);
    assert.match(report.paused[0].reason, /daily|today's AI limit/i);
    assert.equal(report.failed.length + report.blocked.length, 0);
    const job = queue.listJobs({ stage })[0];
    assert.equal(job.state, 'pending');
    assert.equal(job.attempts, 0);
    assert.deepEqual(posts, ["Reel Spinner hit today's AI limit ($0.01): 1 job waiting until tomorrow."]);
  });
}

test('every real paid catalog carries the limit, so no pass can run without it', () => {
  for (const file of ['momentsPass.js', 'recutPass.js', 'youtubeCopyPass.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../../workers/studio', file), 'utf8');
    assert.match(source, /\.\.\.realLimitCatalog\(\)/, file);
    assert.match(source, /holdIfOverLimit\(\{[^\n]*catalog: options\.catalog \|\| realCatalog\(\)/, file);
  }
});

test('the daemon gate: bus once a day, not once per job or tick; runs again the next day', async (t) => {
  let at = T0;
  const queue = tmpQueue(t, () => at);
  momentsPass.enqueueMoments(queue, { sourceId: SRC });
  recutPass.enqueueRecut(queue, { editId: SRC });
  copyPass.enqueueYoutubeCopy(queue, { editId: SRC });
  const posts = [];
  let ok = false;
  let rows = Array.from({ length: 4 }, () => THIRTY_CENTS);
  const gate = dailyLimitGate({
    queue, scope: SCOPE, log: () => {}, clock: () => at,
    catalog: {
      ...catalog([]),
      getDailySpend: async (_scope, { now }) => ({ ok: true, data: { day: rules.mountainDay(now).day, ...rules.addUp(rows) } }),
    },
    post: async (m) => { if (!ok) return { ok: false, why: 'tracker down' }; posts.push(m); return { ok: true }; },
  });
  assert.equal((await gate()).paused, true);
  assert.equal(posts.length, 0, 'a refused post is not counted as sent');
  ok = true;
  at += 30000;
  await gate();
  at += TICK_CACHE_MS;
  await gate();
  assert.deepEqual(posts, ["Reel Spinner hit today's AI limit ($1.00): 3 jobs waiting until tomorrow."]);

  // Past Mountain midnight the new day's rows are empty: it runs on its own.
  rows = [];
  at = Date.parse('2026-12-10T07:00:05Z');
  assert.equal((await gate()).paused, false);
});
