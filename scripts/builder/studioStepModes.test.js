'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-967: Auto or Manual for each paid Reel Spinner step. On Manual the
 * watchers queue a job only for a subject whose button was pressed, delete the
 * request once queued, and a second press queues nothing twice. On Auto (or a
 * catalog that has never heard of modes) nothing changes. An unreadable mode
 * counts as Manual.
 */

const { openQueue } = require('../../workers/studio/queue.js');
const { watchRescores, STAGE_MOMENTS } = require('../../workers/studio/momentsPass.js');
const { watchSentBack, STAGE_RECUT } = require('../../workers/studio/recutPass.js');
const { watchYoutubeCopy, STAGE_YOUTUBE_COPY } = require('../../workers/studio/youtubeCopyPass.js');
const { toModes, explain } = require('../../lib/videoStudioStepModesStore.js');

const ENV = { STUDIO_PROJECT_ID: 'proj_studio' };
const SRC = '11111111-1111-4111-8111-111111111111';
const EDIT = 'e1000000-0000-4000-8000-000000000001';

function tmpQueue(t) {
  const q = openQueue(':memory:');
  t.after(() => q.close());
  return q;
}

/** A catalog's mode and request half, backed by plain variables. */
function modeCatalog({ modes, requests = [] }) {
  const state = { requests: [...requests], cleared: [], marked: [] };
  return {
    state,
    getStepModes: async () => (modes.error ? { ok: false, status: 500, error: modes.error } : { ok: true, status: 200, data: { moments: 'auto', recut: 'auto', youtube_copy: 'auto', ...modes } }),
    listStepRequests: async (step) => ({ ok: true, status: 200, data: state.requests.filter((r) => r.step === step) }),
    markStepQueued: async ({ step, subjectId }) => {
      state.marked.push(`${step}:${subjectId}`);
      for (const r of state.requests) if (r.step === step && r.subjectId === subjectId) r.queuedAt = new Date().toISOString();
      return { ok: true, status: 204 };
    },
    clearStepRequest: async ({ step, subjectId }) => {
      state.cleared.push(`${step}:${subjectId}`);
      state.requests = state.requests.filter((r) => !(r.step === step && r.subjectId === subjectId));
      return { ok: true, status: 204 };
    },
  };
}

const press = (step, subjectId) => ({ step, subjectId, requestedAt: new Date().toISOString(), queuedAt: '' });

/** What the screen shows: waiting for Dane = no request on file at all. */
const waitingForDane = (modes, step, subjectId) => !modes.state.requests.some((r) => r.step === step && r.subjectId === subjectId);

/** Finish every live job for a stage, as the worker does when a run succeeds. */
function settleJobs(q, stage) {
  for (const j of q.listJobs({ stage })) {
    if (j.state === 'pending' || j.state === 'running') q.db.prepare("UPDATE jobs SET state = 'done' WHERE id = ?").run(j.id);
  }
}

// ── re-cut ────────────────────────────────────────────────────────────────

function recutCatalog(extra) {
  return {
    listEditsByStatus: async () => ({ ok: true, status: 200, data: [{ id: EDIT, updatedAt: '2026-12-09T10:00:00Z' }] }),
    ...extra,
  };
}

test('re-cut Auto: a sent-back edit is queued by itself, exactly as before', async (t) => {
  const q = tmpQueue(t);
  const catalog = recutCatalog(modeCatalog({ modes: { recut: 'auto' } }));
  const r = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.equal(r.processed.length, 1);
  assert.equal(q.listJobs({ stage: STAGE_RECUT }).length, 1);
});

test('re-cut with a catalog that knows no modes: Auto, as before', async (t) => {
  const q = tmpQueue(t);
  const r = await watchSentBack({ queue: q, env: ENV, catalog: recutCatalog({}) });
  assert.equal(r.processed.length, 1);
});

test('re-cut Manual: nothing queued until Re-cut now is pressed; then ONE job; a second press queues none', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { recut: 'manual' } });
  const catalog = recutCatalog(modes);
  const idle = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.equal(idle.processed.length, 0);
  assert.equal(idle.waitingForDane, 1);
  assert.equal(q.listJobs({ stage: STAGE_RECUT }).length, 0);

  modes.state.requests.push(press('recut', EDIT));
  const first = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.deepEqual(first.processed.map((p) => p.editId), [EDIT]);
  assert.deepEqual(modes.state.marked, [`recut:${EDIT}`], 'the answered request is marked queued, not deleted');

  modes.state.requests.push(press('recut', EDIT));
  const second = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.equal(second.processed.length, 0);
  assert.match(second.skipped[0].why, /already waiting/);
  assert.equal(q.listJobs({ stage: STAGE_RECUT }).length, 1);
});

test('re-cut with an unreadable mode counts as Manual: nothing queued, and it says why', async (t) => {
  const q = tmpQueue(t);
  const catalog = recutCatalog(modeCatalog({ modes: { error: 'column does not exist' } }));
  const r = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.equal(r.processed.length, 0);
  assert.match(r.note, /could not be read \(column does not exist\).*Manual/);
  assert.equal(q.listJobs({ stage: STAGE_RECUT }).length, 0);
});

// ── YouTube text ──────────────────────────────────────────────────────────

function youtubeCatalog(extra) {
  const edit = { id: EDIT, youtubeTitle: '', youtubeDescription: '', youtubeTags: [] };
  return {
    listEditsByStatus: async (limit, statuses) => ({ ok: true, status: 200, data: statuses.includes('review') ? [edit] : [] }),
    ...extra,
  };
}

test('YouTube text Auto: an edit with empty boxes is queued by itself, as before', async (t) => {
  const q = tmpQueue(t);
  const r = await watchYoutubeCopy({ queue: q, env: ENV, catalog: youtubeCatalog(modeCatalog({ modes: { youtube_copy: 'auto' } })) });
  assert.equal(r.processed.length, 1);
  assert.equal(q.listJobs({ stage: STAGE_YOUTUBE_COPY }).length, 1);
});

test('YouTube text Manual: nothing queued until Write YouTube text is pressed; then ONE job; a second press queues none', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { youtube_copy: 'manual' } });
  const catalog = youtubeCatalog(modes);
  const idle = await watchYoutubeCopy({ queue: q, env: ENV, catalog });
  assert.equal(idle.processed.length, 0);
  assert.equal(idle.waitingForDane, 1);
  assert.equal(q.listJobs({ stage: STAGE_YOUTUBE_COPY }).length, 0);

  modes.state.requests.push(press('youtube_copy', EDIT));
  const first = await watchYoutubeCopy({ queue: q, env: ENV, catalog });
  assert.deepEqual(first.processed.map((p) => p.editId), [EDIT]);
  assert.deepEqual(modes.state.marked, [`youtube_copy:${EDIT}`]);

  modes.state.requests.push(press('youtube_copy', EDIT));
  const second = await watchYoutubeCopy({ queue: q, env: ENV, catalog });
  assert.equal(second.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_YOUTUBE_COPY }).length, 1);
});

test('YouTube text Manual but the boxes are already full: a press changes nothing', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { youtube_copy: 'manual' }, requests: [press('youtube_copy', EDIT)] });
  const full = { id: EDIT, youtubeTitle: 'T', youtubeDescription: 'D', youtubeTags: ['x'] };
  const r = await watchYoutubeCopy({ queue: q, env: ENV, catalog: { ...modes, listEditsByStatus: async (l, s) => ({ ok: true, status: 200, data: s.includes('review') ? [full] : [] }) } });
  assert.equal(r.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_YOUTUBE_COPY }).length, 0);
});

// ── moments ───────────────────────────────────────────────────────────────

function momentsCatalog(extra) {
  return { listRescoreRequests: async () => ({ ok: true, status: 200, data: [] }), ...extra };
}

test('moments Manual: Score moments queues ONE scoring job and deletes the request; a second press queues none', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { moments: 'manual' }, requests: [press('moments', SRC)] });
  const catalog = momentsCatalog(modes);
  const first = await watchRescores({ queue: q, env: ENV, catalog });
  assert.deepEqual(first.processed.map((p) => p.sourceId), [SRC]);
  assert.deepEqual(modes.state.marked, [`moments:${SRC}`]);
  modes.state.requests.push(press('moments', SRC));
  const second = await watchRescores({ queue: q, env: ENV, catalog });
  assert.equal(second.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_MOMENTS }).length, 1);
});

test('moments Manual with no press: the watcher queues nothing', async (t) => {
  const q = tmpQueue(t);
  const r = await watchRescores({ queue: q, env: ENV, catalog: momentsCatalog(modeCatalog({ modes: { moments: 'manual' } })) });
  assert.equal(r.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_MOMENTS }).length, 0);
});

test('moments Auto: a rescore Dane asked for still queues as before', async (t) => {
  const q = tmpQueue(t);
  const catalog = momentsCatalog({
    ...modeCatalog({ modes: { moments: 'auto' } }),
    listRescoreRequests: async () => ({ ok: true, status: 200, data: [{ sourceId: SRC, rescoreRequestedAt: '2026-12-09T10:00:00Z' }] }),
  });
  const r = await watchRescores({ queue: q, env: ENV, catalog });
  assert.equal(r.processed.length, 1);
});

test('toModes: no row or a missing column reads as Auto; only "manual" is Manual', () => {
  assert.deepEqual(toModes(null), { moments: 'auto', recut: 'auto', youtube_copy: 'auto' });
  assert.deepEqual(toModes({ moments_mode: 'manual', recut_mode: 'junk' }), { moments: 'manual', recut: 'auto', youtube_copy: 'auto' });
});

// ── the send-back: a pressed button must not flip back to "waiting for you" ──

test('re-cut: press, tick, tick — the subject is never waiting for Dane while its job is pending', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { recut: 'manual' }, requests: [press('recut', EDIT)] });
  const catalog = recutCatalog(modes);
  await watchSentBack({ queue: q, env: ENV, catalog });
  assert.equal(waitingForDane(modes, 'recut', EDIT), false, 'after tick 1');
  const second = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.equal(waitingForDane(modes, 'recut', EDIT), false, 'after tick 2, the job is still pending');
  assert.equal(second.processed.length, 0);
  assert.equal(second.waitingForDane, 0, 'pressed and queued is not waiting for him');
  assert.equal(q.listJobs({ stage: STAGE_RECUT }).length, 1);
});

test('re-cut: once the job has finished the request is deleted, and the finished job is never re-queued', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { recut: 'manual' }, requests: [press('recut', EDIT)] });
  const catalog = recutCatalog(modes);
  await watchSentBack({ queue: q, env: ENV, catalog });
  settleJobs(q, STAGE_RECUT);
  // The edit is no longer sent back in real life; here it still is, to prove no second job appears.
  const after = await watchSentBack({ queue: q, env: ENV, catalog });
  assert.deepEqual(modes.state.cleared, [`recut:${EDIT}`]);
  assert.equal(after.processed.length, 0);
  assert.equal(after.waitingForDane, 1);
});

test('YouTube text: press, tick, tick — still not waiting for Dane; deleted only after the job settles', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { youtube_copy: 'manual' }, requests: [press('youtube_copy', EDIT)] });
  const catalog = youtubeCatalog(modes);
  await watchYoutubeCopy({ queue: q, env: ENV, catalog });
  const second = await watchYoutubeCopy({ queue: q, env: ENV, catalog });
  assert.equal(second.waitingForDane, 0, 'pressed and queued is not waiting for him');
  assert.equal(waitingForDane(modes, 'youtube_copy', EDIT), false);
  assert.equal(q.listJobs({ stage: STAGE_YOUTUBE_COPY }).length, 1);
  settleJobs(q, STAGE_YOUTUBE_COPY);
  await watchYoutubeCopy({ queue: q, env: ENV, catalog });
  assert.deepEqual(modes.state.cleared, [`youtube_copy:${EDIT}`]);
});

test('moments: press, tick, tick — still not waiting for Dane; deleted only after the job settles', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { moments: 'manual' }, requests: [press('moments', SRC)] });
  const catalog = momentsCatalog(modes);
  await watchRescores({ queue: q, env: ENV, catalog });
  const second = await watchRescores({ queue: q, env: ENV, catalog });
  assert.equal(waitingForDane(modes, 'moments', SRC), false);
  assert.equal(second.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_MOMENTS }).length, 1);
  settleJobs(q, STAGE_MOMENTS);
  const third = await watchRescores({ queue: q, env: ENV, catalog });
  assert.deepEqual(modes.state.cleared, [`moments:${SRC}`]);
  assert.equal(third.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_MOMENTS }).length, 1, 'no second scoring job');
});

test('a second press while the job is live resets the request, queues nothing, and marks it queued again', async (t) => {
  const q = tmpQueue(t);
  const modes = modeCatalog({ modes: { moments: 'manual' }, requests: [press('moments', SRC)] });
  const catalog = momentsCatalog(modes);
  await watchRescores({ queue: q, env: ENV, catalog });
  modes.state.requests[0].queuedAt = ''; // what the route's upsert does
  const again = await watchRescores({ queue: q, env: ENV, catalog });
  assert.equal(again.processed.length, 0);
  assert.equal(q.listJobs({ stage: STAGE_MOMENTS }).length, 1);
  assert.ok(modes.state.requests[0].queuedAt);
});

test('a SQL file nobody ran is named, and any other refusal keeps its own words', () => {
  const missing = explain({ ok: false, status: 400, error: 'column video_studio_ai_pause.moments_mode does not exist' });
  assert.match(missing.error, /docs\/SQL\/video_studio_step_modes\.sql has not been run, so every paid step is held/);
  const table = explain({ ok: false, status: 404, error: "Could not find the table 'public.video_studio_step_requests' in the schema cache" });
  assert.match(table.error, /has not been run/);
  assert.equal(explain({ ok: false, status: 500, error: 'Could not reach Supabase' }).error, 'Could not reach Supabase');
});
