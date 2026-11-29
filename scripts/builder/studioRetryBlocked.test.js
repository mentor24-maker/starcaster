'use strict';

/**
 * SC-935: a blocked Studio job can be retried through the queue, and the
 * backfills stop counting a blocked job as "waiting".
 *
 * The incident: cut-marks job 193 blocked on 2026-11-09 because its transcript
 * read `failed`; sixteen minutes later the transcript was redone and saved
 * `done`, and job 206 found the recording's cuts. 193 stayed blocked for three
 * weeks with "delete this blocked job" as the only fix on offer, and read as
 * the reason the recording had no cuts — so retrying it must NOT re-run the
 * work 206 already finished.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openQueue, STATES, jobsBySubject, subjectJob } = require('../../workers/studio/queue.js');
const { STAGE_CUT_MARKS } = require('../../workers/studio/cutMarksPass.js');
const { STAGE_TRANSCRIBE } = require('../../workers/studio/transcribePass.js');
const retry = require('../studio_retry_blocked.cjs');
const cuts = require('../studio_backfill_cuts.cjs');
const transcripts = require('../studio_backfill_transcripts.cjs');
const align = require('../studio_backfill_align.cjs');

const SOURCE = '88a249f8-abb2-4f7c-8093-21b9302bbda2';

function blockedCutMarks(q, subjectId = SOURCE, reason = 'its transcript is failed. Fix: re-run its transcription') {
  return q.block({ stage: STAGE_CUT_MARKS, subjectKind: 'video_source', subjectId, reason }).job;
}

/** A cut_marks job for the same recording that ran to `done` — job 206's shape. */
function finishedCutMarks(q, subjectId = SOURCE) {
  q.enqueue({ stage: STAGE_CUT_MARKS, subjectKind: 'video_source', subjectId });
  const job = q.claim('w');
  q.complete(job.id, 'w');
  assert.equal(q.getJob(job.id).state, STATES.DONE, 'the fixture really finished');
  return job;
}

// ── queue.requeueBlocked ────────────────────────────────────────────────────

test('requeueBlocked puts a blocked job back to pending, claimable, with fresh counters and no stale reason', () => {
  let now = 1_000;
  const q = openQueue(':memory:', { clock: () => now, maxAttempts: 2 });
  q.enqueue({ stage: STAGE_CUT_MARKS, subjectKind: 'video_source', subjectId: SOURCE });
  // Run it out of attempts so it blocks the way a real failing job does.
  for (let i = 0; i < 2; i += 1) {
    const job = q.claim('w');
    q.fail(job.id, 'w', 'transcript failed');
    now += 10 * 60 * 60 * 1000;
  }
  const blocked = q.listJobs({ state: STATES.BLOCKED })[0];
  assert.ok(blocked, 'the job blocked after running out of attempts');
  assert.equal(q.claim('w'), null, 'a blocked job is not handed out');

  const res = q.requeueBlocked(blocked.id);
  assert.equal(res.outcome, 'requeued');
  assert.equal(res.job.id, blocked.id, 'the same row, so anyone tracing job 193 still finds it');
  assert.equal(res.job.state, STATES.PENDING);
  assert.equal(res.job.attempts, 0);
  assert.equal(res.job.recoveries, 0);
  assert.equal(res.job.lastError, '');
  assert.equal(res.job.runAfter, 0);

  const claimed = q.claim('w');
  assert.ok(claimed, 'the retried job is claimable at once');
  assert.equal(claimed.id, blocked.id);
  q.close();
});

test('requeueBlocked stands the blocked job down when the same work is already queued, instead of hitting the unique index', () => {
  const q = openQueue(':memory:');
  const blocked = blockedCutMarks(q);
  const live = q.enqueue({ stage: STAGE_CUT_MARKS, subjectKind: 'video_source', subjectId: SOURCE }).job;
  const res = q.requeueBlocked(blocked.id);
  assert.equal(res.outcome, 'superseded');
  assert.equal(res.liveJobId, live.id);
  assert.equal(q.getJob(blocked.id).state, STATES.DONE);
  assert.equal(q.listJobs({ state: STATES.PENDING }).length, 1, 'still one job for the work, not two');
  q.close();
});

test('requeueBlocked does NOT re-run a blocked job whose work a newer job already finished (jobs 193 and 206)', () => {
  const q = openQueue(':memory:');
  const blocked = blockedCutMarks(q);          // 193: blocked on a failed transcript
  const finished = finishedCutMarks(q);        // 206: queued once the transcript was redone, ran to done
  assert.ok(finished.id > blocked.id);
  const res = q.requeueBlocked(blocked.id);
  assert.equal(res.outcome, 'superseded');
  assert.equal(res.doneJobId, finished.id, 'it names the job that did the work');
  assert.equal(res.liveJobId, undefined);
  assert.equal(q.getJob(blocked.id).state, STATES.DONE, 'stood down, not put back to pending');
  assert.equal(q.claim('w'), null, 'nothing is handed out to run the finished work again');
  q.close();
});

test('requeueBlocked still retries a blocked job when the only finished job for it is OLDER', () => {
  const q = openQueue(':memory:');
  finishedCutMarks(q);                          // an earlier run, done
  const blocked = blockedCutMarks(q);           // a later job for it blocked: that is new work
  assert.equal(q.requeueBlocked(blocked.id).outcome, 'requeued');
  assert.equal(q.getJob(blocked.id).state, STATES.PENDING);
  q.close();
});

test('requeueBlocked leaves a job that is not blocked alone, and says so', () => {
  const q = openQueue(':memory:');
  const pending = q.enqueue({ stage: STAGE_CUT_MARKS, subjectKind: 'video_source', subjectId: SOURCE }).job;
  assert.equal(q.requeueBlocked(pending.id).outcome, 'not-blocked');
  assert.equal(q.requeueBlocked(9999).outcome, 'missing');
  assert.equal(q.getJob(pending.id).state, STATES.PENDING);
  q.close();
});

// ── the command ─────────────────────────────────────────────────────────────

test('parseArgs refuses a bare --apply, so retrying every blocked job is never the default', () => {
  assert.match(retry.parseArgs(['--apply']).errors.join(' '), /--apply needs --stage, --subject or --job/);
  assert.deepEqual(retry.parseArgs(['--apply', '--job', '193']).errors, []);
  assert.equal(retry.parseArgs(['--job', '193']).job, 193);
  assert.match(retry.parseArgs(['--job', 'abc']).errors.join(' '), /job number/);
  assert.match(retry.parseArgs(['--stage']).errors.join(' '), /needs a value/);
  assert.match(retry.parseArgs(['--bogus']).errors.join(' '), /unknown option/);
});

test('a dry run lists blocked jobs with stage, recording, reason and when, and writes nothing', () => {
  const q = openQueue(':memory:', { clock: () => Date.UTC(2026, 10, 9, 1, 56) });
  const job = blockedCutMarks(q);
  q.block({ stage: STAGE_TRANSCRIBE, subjectKind: 'video_source', subjectId: 'other', reason: 'drive said 403' });
  const opts = retry.parseArgs([]);
  const result = retry.runRetry(q, opts);
  const text = retry.report(result, opts);
  assert.equal(result.chosen.length, 2);
  assert.match(text, new RegExp(`job ${job.id} · cut_marks · video_source ${SOURCE}`));
  assert.match(text, /reason: its transcript is failed/);
  assert.match(text, /Nov 8, 2026.*M[SD]T/, 'the time is shown in Mountain time');
  assert.match(text, /Dry run — nothing was written/);
  assert.equal(q.counts().blocked, 2, 'nothing moved');
  q.close();
});

test('a dry run marks a blocked job ALREADY DONE when a newer job finished its work, and --apply does not re-run it', () => {
  const q = openQueue(':memory:');
  const blocked = blockedCutMarks(q);
  const finished = finishedCutMarks(q);
  const dry = retry.parseArgs(['--job', String(blocked.id)]);
  const text = retry.report(retry.runRetry(q, dry), dry);
  assert.match(text, new RegExp(`ALREADY DONE: job ${finished.id} did the same work`));
  assert.equal(q.getJob(blocked.id).state, STATES.BLOCKED, 'the dry run wrote nothing');

  const apply = retry.parseArgs(['--job', String(blocked.id), '--apply']);
  const said = retry.report(retry.runRetry(q, apply), apply);
  assert.match(said, /Retried 0 · not needed 1 · skipped 0/);
  assert.match(said, new RegExp(`NOT NEEDED job ${blocked.id} [^\\n]*job ${finished.id} already finished the same work`));
  assert.equal(q.claim('w'), null);
  q.close();
});

test('--apply retries only the chosen jobs', () => {
  const q = openQueue(':memory:');
  const job = blockedCutMarks(q);
  const other = q.block({ stage: STAGE_TRANSCRIBE, subjectKind: 'video_source', subjectId: 'other', reason: 'x' }).job;
  const opts = retry.parseArgs(['--stage', STAGE_CUT_MARKS, '--apply']);
  const result = retry.runRetry(q, opts);
  assert.equal(result.results.length, 1);
  assert.match(retry.report(result, opts), /Retried 1 · not needed 0 · skipped 0/);
  assert.match(retry.report(result, opts), /RETRIED   job \d+[^\n]*\n    reason: its transcript is failed/, 'it names what the job was blocked for');
  assert.equal(q.getJob(job.id).state, STATES.PENDING);
  assert.equal(q.getJob(other.id).state, STATES.BLOCKED, 'a job on another stage was not touched');

  const bySubject = retry.parseArgs(['--subject', 'OTHER', '--apply']);
  retry.runRetry(q, bySubject);
  assert.equal(q.getJob(other.id).state, STATES.PENDING, '--subject matches regardless of case');
  q.close();
});

test('main refuses a bare --apply before it touches any queue', () => {
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(String(line));
  try {
    assert.equal(retry.main(['--apply'], {}), 2);
  } finally {
    console.error = original;
  }
  assert.match(errors.join('\n'), /Refused: --apply needs/);
});

// ── the backfills report blocked jobs separately ────────────────────────────

test('jobsBySubject keeps a blocked job with its reason, and a live job outranks it', () => {
  const q = openQueue(':memory:');
  blockedCutMarks(q, 'a');
  blockedCutMarks(q, 'b');
  const live = q.enqueue({ stage: STAGE_CUT_MARKS, subjectKind: 'video_source', subjectId: 'b' }).job;
  const map = jobsBySubject(q, STAGE_CUT_MARKS);
  assert.equal(map.get('a').state, STATES.BLOCKED);
  assert.match(map.get('a').lastError, /transcript is failed/);
  assert.equal(map.get('b').state, STATES.PENDING);
  assert.equal(map.get('b').jobId, live.id);
  assert.equal(subjectJob(new Set(['x']), 'x').state, STATES.PENDING, 'a plain Set reads as live jobs');
  assert.equal(subjectJob(new Set(['x']), 'y'), null);
  q.close();
});

test('jobsBySubject leaves out a blocked job that a newer job has since finished', () => {
  const q = openQueue(':memory:');
  blockedCutMarks(q, 'a');
  finishedCutMarks(q, 'a');
  finishedCutMarks(q, 'b');
  blockedCutMarks(q, 'b');                      // blocked AFTER its last finish: still blocking
  const map = jobsBySubject(q, STAGE_CUT_MARKS);
  assert.equal(map.has('a'), false, 'the work is done, so nothing is blocking it');
  assert.equal(map.get('b').state, STATES.BLOCKED);
  q.close();
});

test('backfill-cuts lists a blocked job as BLOCKED with its reason, never as "waiting" (job 193)', async () => {
  const q = openQueue(':memory:');
  const job = blockedCutMarks(q);
  const catalog = {
    listSources: async () => ({ ok: true, data: [{ id: SOURCE, localPath: '/x/Zoom 2026-11-01 14.02.16.mp4' }] }),
    listTranscriptStates: async () => ({ ok: true, data: { [SOURCE]: { state: 'done' } } }),
    listCutMarkStates: async () => ({ ok: true, data: {} }),
  };
  const result = await cuts.runBackfill({ queue: q, catalog, scope: { projectId: 'p' } });
  assert.equal(result.plan.enqueue.length, 0, 'it is not queued twice');
  assert.equal(result.plan.skipped.length, 0, 'and it is not hidden under "waiting"');
  assert.equal(result.plan.blocked.length, 1);
  assert.equal(result.plan.blocked[0].jobId, job.id);
  const text = cuts.report(result);
  assert.match(text, /1 BLOCKED/);
  assert.match(text, /npm run studio:retry-blocked -- --job <job number> --apply/);
  assert.match(text, new RegExp(`job ${job.id}: its transcript is failed`));
  assert.doesNotMatch(text, /every finished transcript has cut marks or a job waiting/);
  assert.doesNotMatch(text, /already waiting/);
  q.close();
});

test('backfill-transcripts and backfill-align also keep blocked jobs out of "waiting"', () => {
  const blocked = new Map([['s1', { state: STATES.BLOCKED, jobId: 7, lastError: 'drive said 403' }]]);
  const tPlan = transcripts.planBackfill({
    sources: [{ id: 's1', state: 'ready', kind: 'iphone' }],
    transcribed: new Set(),
    queued: blocked,
  });
  assert.equal(tPlan.skipped.filter((s) => /on the queue/.test(s.why)).length, 0);
  assert.equal(tPlan.blocked.length, 1);
  assert.equal(tPlan.blocked[0].why, 'drive said 403');

  const T0 = Date.parse('2026-11-20T15:00:00Z');
  const pair = [
    { id: 'src_zoom', deviceLane: 'zoom', state: 'ready', durationS: 180, recordedAt: new Date(T0 + 210 * 1000).toISOString() },
    { id: 'src_iphone', deviceLane: 'iphone', state: 'ready', durationS: 140, recordedAt: new Date(T0 + 20 * 1000).toISOString() },
  ];
  const aBlocked = new Map([['src_zoom', { state: STATES.BLOCKED, jobId: 7, lastError: 'no WAV' }],
    ['src_iphone', { state: STATES.BLOCKED, jobId: 8, lastError: 'no WAV' }]]);
  const aPlan = align.planBackfill({ sources: pair, pairs: [], queued: aBlocked });
  assert.equal(aPlan.candidates.length, 1, 'the fixture is a real overlapping pair');
  assert.equal(aPlan.enqueue.length, 0);
  assert.equal(aPlan.skipped.length, 0, 'not counted as waiting');
  assert.equal(aPlan.blocked.length, 1);
  assert.match(align.report({ plan: aPlan, counts: align.tally(aPlan), apply: false, enqueued: [], rowsInTable: 0, readyPairable: 2 }),
    /1 BLOCKED[\s\S]*job \d+: no WAV/);
});

test('backfill-align: a live job on one recording of a pair outranks a blocked job on its partner', () => {
  const T0 = Date.parse('2026-11-20T15:00:00Z');
  const pair = [
    { id: 'src_zoom', deviceLane: 'zoom', state: 'ready', durationS: 180, recordedAt: new Date(T0 + 210 * 1000).toISOString() },
    { id: 'src_iphone', deviceLane: 'iphone', state: 'ready', durationS: 140, recordedAt: new Date(T0 + 20 * 1000).toISOString() },
  ];
  // Both orders, so the answer cannot come from which id the planner looks at first.
  for (const [blockedId, liveId] of [['src_zoom', 'src_iphone'], ['src_iphone', 'src_zoom']]) {
    const queued = new Map([[blockedId, { state: STATES.BLOCKED, jobId: 7, lastError: 'no WAV' }],
      [liveId, { state: STATES.PENDING, jobId: 9, lastError: '' }]]);
    const plan = align.planBackfill({ sources: pair, pairs: [], queued });
    assert.equal(plan.candidates.length, 1);
    assert.equal(plan.blocked.length, 0, `not BLOCKED: ${liveId}'s job will line the pair up`);
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.skipped[0].id, liveId);
    assert.equal(plan.enqueue.length, 0);
  }
});

// ── the fix texts ───────────────────────────────────────────────────────────

test('no Studio block reason tells the reader to delete the blocked job by hand any more', () => {
  const dir = path.join(__dirname, '..', '..', 'workers', 'studio');
  const offenders = [];
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(dir, name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\*|\/\/)/.test(line)) return; // comments may tell the history
      // Any instruction to delete a job by hand — "delete this blocked job",
      // "report it, then delete the job", "delete the job" — is the fix path
      // SC-935 retired. (Deleting a catalog ROW is a different thing and fine.)
      if (/delete\s+(this|the|that)\s+(blocked\s+)?job\b|and this blocked job/i.test(line)) {
        offenders.push(`${name}:${i + 1}`);
      }
    });
  }
  assert.deepEqual(offenders, [], 'every fix text points at npm run studio:retry-blocked instead');
});
