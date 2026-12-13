'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openQueue, STATES } = require('../../workers/studio/queue.js');
const daemon = require('../../workers/studio/daemon.js');
const {
  formatTick, rotateLog, openLogWriter, ownerId,
  resolveQueueFile, resolveLogFile, DEFAULT_LOG_KEEP,
} = daemon;
const { cursorResource, STAGE_WATCH } = require('../../workers/studio/drive.js');

// THE TESTS BELOW THE DRIVE SECTION ARE ABOUT STAGES, NOT DRIVE, so they run
// with no watchers. Left at the default, every one of them would call the real
// `watchDrive` with this process's environment — a blocked `drive.watch` row in
// each queue at best, and a live request to Google on a machine whose env
// happens to carry the folder ids at worst. The Drive tests pass their own
// watchers (and a fake Drive) explicitly, which overrides this.
const tickOnce = (opts) => daemon.tickOnce({ watchers: {}, ...opts });
const runDaemon = (opts) => daemon.runDaemon({ watchers: {}, ...opts });

// The Drive tests below are about the Drive watch, so they run it ALONE: the
// cache sweep (workers/studio/evict.js) is the other default watcher and has
// its own tests in studioEvict.test.js.
const DRIVE_ONLY = { [STAGE_WATCH]: daemon.WATCHERS[STAGE_WATCH] };

const OWNER = 'studio-test-1';

function tmpdir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `studio-daemon-${name}-`));
}

/** A stage runner that claims one job and settles it the way it was told to. */
function runnerThat(behaviour, stage = 'ingest') {
  return {
    [stage]: {
      label: stage,
      run: async ({ queue, owner }) => {
        const job = queue.claim(owner, { stages: [stage] });
        if (!job) return { claimed: null };
        if (behaviour === 'complete') { queue.complete(job.id, owner); return { claimed: job.id }; }
        if (behaviour === 'throw-after-claim') throw new Error('ffmpeg fell over');
        if (behaviour === 'throw-before-settle') throw new Error('the disk went away');
        return { claimed: job.id };
      },
    },
  };
}

// ── The Drive watch: the daemon is what makes anybody look at Drive ─────────
//
// 86bccuqpt. `watchDrive` was exported, tested, and called by nothing, and it is
// the only thing that queues an `ingest` job — so a file dropped into
// /Studio/Inbox/ was never noticed, and every tick truthfully said "nothing due".

const INBOX = 'folder_inbox';
const DRIVE_ENV = { STUDIO_DRIVE_INBOX_FOLDER_ID: INBOX };

/** A Drive with `files` sitting in Inbox on its first page, and nothing after. */
function fakeDrive({ files = [], token = null } = {}) {
  const calls = { listChanges: 0, getAccessToken: 0 };
  let served = false;
  return {
    calls,
    getAccessToken: async () => {
      calls.getAccessToken += 1;
      if (token) return typeof token === 'function' ? token() : token;
      return { ok: true, status: 200, data: { accessToken: 'tok' } };
    },
    getAccount: async () => ({ ok: true, status: 200, data: { user: { emailAddress: 'mentor24@gmail.com' } } }),
    getFolder: async (_t, id) => ({ ok: true, status: 200, data: { id, name: id } }),
    getStartPageToken: async () => ({ ok: true, status: 200, data: { startPageToken: 'START-1' } }),
    listChanges: async (_t, { pageToken }) => {
      calls.listChanges += 1;
      const changes = served ? [] : files.map((f) => ({
        fileId: f.id,
        file: { id: f.id, name: f.name, mimeType: 'video/quicktime', trashed: false, parents: [INBOX], size: '1024' },
      }));
      served = true;
      return { ok: true, status: 200, data: { changes, newStartPageToken: `${pageToken}+` } };
    },
  };
}

/** A queue that has watched before, so the next pass reads changes rather than starting from now. */
function watchedQueue() {
  const q = openQueue(':memory:');
  q.setCursor(cursorResource(''), 'CUR-1');
  return q;
}

/** The ingest runner, spied on, claiming nothing — so the queue keeps what the watch put there. */
function ingestSpy() {
  const calls = [];
  return { calls, runners: { ingest: { label: 'ingest', run: async () => { calls.push(1); return { ok: true }; } } } };
}

const ingestJobs = (q) => q.listJobs({ stage: 'ingest' });

test('a new video in Inbox becomes exactly ONE ingest job, and a quiet Drive adds none', async () => {
  const q = watchedQueue();
  const drive = fakeDrive({ files: [{ id: 'f1', name: 'wedding-wide.mov' }] });
  const spy = ingestSpy();

  const first = await daemon.tickOnce({ queue: q, owner: OWNER, env: DRIVE_ENV, drive, watchers: DRIVE_ONLY, runners: spy.runners });
  assert.equal(ingestJobs(q).length, 1, 'the file Drive reported is now on the queue for ingest');
  assert.equal(ingestJobs(q)[0].subjectId, 'f1');
  assert.equal(first.watched.length, 1);
  assert.equal(first.watched[0].stage, STAGE_WATCH);
  assert.match(formatTick(first), /drive watch OK: 1 new file\(s\) queued/,
    'and the tick line says so, the way it says a stage ran');

  const second = await daemon.tickOnce({ queue: q, owner: OWNER, env: DRIVE_ENV, drive, watchers: DRIVE_ONLY, runners: spy.runners });
  assert.equal(second.watched.length, 1, 'the watch ran again');
  assert.equal(ingestJobs(q).length, 1, 'and with nothing new in Drive it queued nothing');
  assert.equal(drive.calls.listChanges, 2);
  q.close();
});

test('the file the watch finds is picked up by ingest IN THE SAME TICK, not an idle sleep later', async () => {
  const q = watchedQueue();
  const drive = fakeDrive({ files: [{ id: 'f1', name: 'a.mov' }] });
  const report = await daemon.tickOnce({ queue: q, owner: OWNER, env: DRIVE_ENV, drive, watchers: DRIVE_ONLY, runners: runnerThat('complete') });
  assert.equal(report.stage, 'ingest');
  assert.equal(report.worked, true);
  assert.equal(q.counts().done, 1);
  q.close();
});

test('a Drive that refuses the sign-in is REPORTED, and the ingest runner still runs that tick', async () => {
  const q = watchedQueue();
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'already-waiting' });
  const drive = fakeDrive({ token: { ok: false, status: 401, error: 'invalid_grant' } });

  const report = await daemon.tickOnce({ queue: q, owner: OWNER, env: DRIVE_ENV, drive, watchers: DRIVE_ONLY, runners: runnerThat('complete') });

  assert.ok(report.watched[0].result.blocked, 'the watch says it is blocked');
  assert.equal(report.watched[0].result.blocked.kind, 'auth');
  const line = formatTick(report);
  assert.match(line, /drive watch BLOCKED \(auth\)/);
  assert.match(line, /re-mint the refresh token/, 'with the errand in it, not just a status code');
  assert.equal(report.stage, 'ingest', 'and the ingest runner was not held up by it');
  assert.equal(report.worked, true);
  assert.equal(q.listJobs({ stage: STAGE_WATCH })[0].state, STATES.BLOCKED,
    'the blocked drive.watch row is drive.js\'s own report, untouched');
  q.close();
});

test('a watch that THROWS is reported and the ingest runner still runs that tick', async () => {
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'already-waiting' });
  const watchers = { [STAGE_WATCH]: { label: 'drive watch', everyMs: 60_000, run: async () => { throw new Error('socket hang up'); } } };

  const report = await daemon.tickOnce({ queue: q, owner: OWNER, watchers, runners: runnerThat('complete') });

  assert.match(report.watched[0].error.message, /socket hang up/);
  assert.match(formatTick(report), /drive watch THREW: socket hang up — the stages still ran/);
  assert.equal(report.error, null, 'a watch failure is not a stage failure');
  assert.equal(report.worked, true);
  q.close();
});

test('the watch runs no more often than its cadence — injected clock, no timers', async () => {
  const q = watchedQueue();
  const drive = fakeDrive();
  const watchedAt = {};
  const every = daemon.DEFAULT_DRIVE_WATCH_EVERY_MS;
  const start = 7_000_000;
  const tick = (now) => daemon.tickOnce({ queue: q, owner: OWNER, env: DRIVE_ENV, drive, watchers: DRIVE_ONLY, runners: {}, watchedAt, now });

  assert.equal((await tick(start)).watched.length, 1, 'the first tick watches');
  assert.equal((await tick(start + 1_000)).watched.length, 0);
  assert.equal((await tick(start + every - 1)).watched.length, 0, 'one millisecond early is still early');
  assert.equal((await tick(start + every)).watched.length, 1, 'and on the dot it watches again');
  assert.equal(drive.calls.getAccessToken, 2, 'two passes at Google, not four');
  q.close();
});

test('a watch that keeps FAILING is still held to its cadence — no retry storm on a dead sign-in', async () => {
  const q = watchedQueue();
  const drive = fakeDrive({ token: { ok: false, status: 401, error: 'invalid_grant' } });
  const watchedAt = {};
  for (let i = 0; i < 10; i += 1) {
    await daemon.tickOnce({ queue: q, owner: OWNER, env: DRIVE_ENV, drive, watchers: DRIVE_ONLY, runners: {}, watchedAt, now: 7_000_000 + i * 1000 });
  }
  assert.equal(drive.calls.getAccessToken, 1, 'ten ticks in ten seconds ask Google once');
  assert.equal(q.listJobs({ stage: STAGE_WATCH }).length, 1, 'and there is one blocked row, not ten');
  q.close();
});

test('runDaemon watches Drive by default, on its own cadence across ticks', async () => {
  const q = watchedQueue();
  const drive = fakeDrive({ files: [{ id: 'f1', name: 'a.mov' }] });
  const lines = [];
  let now = 8_000_000;
  await daemon.runDaemon({
    queue: q,
    owner: OWNER,
    env: DRIVE_ENV,
    drive,
    watchers: DRIVE_ONLY,
    runners: {},
    stopAfterTicks: 3,
    clock: () => { now += 1000; return now; },
    sleep: async () => {},
    write: (l) => lines.push(l),
    recordBeat: () => {},
    logFile: path.join(tmpdir('watch'), 'daemon.log'),
  });
  assert.equal(drive.calls.getAccessToken, 1, 'three ticks a second apart are one watch');
  assert.equal(ingestJobs(q).length, 1);
  assert.ok(lines.some((l) => /drive watch OK: 1 new file/.test(l)));
  q.close();
});

test('the daemon\'s default watcher list is the Drive watch, the cache sweep, the rescore watch, the re-cut watch, the start-at watch, the sound watch, the YouTube-text watch, the finished-video watch, the hand-edit render watch, the cutaway-name watch, the hand-edit YouTube watch, then the upload watch', () => {
  assert.deepEqual(Object.keys(daemon.WATCHERS), [STAGE_WATCH, daemon.STAGE_CACHE_SWEEP, daemon.STAGE_RESCORE_WATCH, 'recut.watch', 'rough_cut.start_watch', 'rough_cut.sound_watch', 'youtube_copy.watch', 'final_render.watch', 'hand_edit_render.watch', 'broll_label.watch', 'hand_edit_upload.watch', 'upload.watch']);
  assert.equal(daemon.WATCHERS[STAGE_WATCH].everyMs, daemon.DEFAULT_DRIVE_WATCH_EVERY_MS);
  assert.equal(daemon.WATCHERS[daemon.STAGE_RESCORE_WATCH].everyMs, 60 * 1000);
});

test('scoring runs right after cut marks, behind every stage that makes a new recording usable', () => {
  const stages = Object.keys(daemon.STAGE_RUNNERS);
  assert.equal(stages.indexOf('moments'), stages.indexOf('cut_marks') + 1);
  for (const earlier of ['ingest', 'probe', 'proxy', 'transcribe']) {
    assert.ok(stages.indexOf(earlier) < stages.indexOf('moments'), `${earlier} before moments`);
  }
});

test('the rescore watch says OFF, COULD NOT TELL or OK in the tick line — never a quiet blank', () => {
  const line = (r) => daemon.formatWatch({ stage: daemon.STAGE_RESCORE_WATCH, label: 'rescore watch', result: r });
  assert.match(line({ ok: true, notConfigured: 'STUDIO_PROJECT_ID is not set' }), /rescore watch OFF: STUDIO_PROJECT_ID/);
  assert.match(line({ ok: false, error: 'rescore requests could not be read: 503' }), /COULD NOT TELL: rescore requests could not be read/);
  assert.match(line({ ok: true, processed: [{}], skipped: [] }), /OK: 1 rescore\(s\) queued, 0 already waiting/);
});

// ── The acceptance criterion: a stage throwing must not take the lane ───────

test('a stage that throws fails its job WITH A REASON and the daemon keeps going', async () => {
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });

  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('throw-after-claim') });

  assert.ok(report.error, 'the throw is reported, not swallowed');
  assert.match(report.error.message, /ffmpeg fell over/);
  assert.equal(report.failedJobs.length, 1, 'the job it was holding was failed');
  assert.match(report.failedJobs[0].reason, /ffmpeg fell over/,
    'and the reason names what actually happened — a blank last_error reads as "never tried"');

  // Failed, not left running: it is back in the queue on its own backoff, and
  // will reach `blocked` with that reason rather than sitting there forever.
  const job = q.getJob(report.failedJobs[0].id);
  assert.equal(job.state, STATES.PENDING);
  assert.equal(job.attempts, 1);
  assert.match(job.lastError, /ffmpeg fell over/);

  // And the daemon is still usable: the very next tick works normally.
  const after = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('complete') });
  assert.equal(after.error, null);
  q.close();
});

test('a throw never touches a job another daemon has since claimed', async () => {
  // The guard that matters: `fail` is conditioned on lease_owner, so a stale
  // daemon cannot reset work a live one is doing. This asserts the daemon
  // relies on that rather than failing everything it finds running.
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'mine' });
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'theirs' });
  const theirs = q.claim('another-daemon', { stages: ['ingest'] });

  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('throw-after-claim') });

  assert.equal(report.failedJobs.length, 1);
  assert.notEqual(report.failedJobs[0].id, theirs.id);
  assert.equal(q.getJob(theirs.id).state, STATES.RUNNING, 'the other daemon\'s job is untouched');
  q.close();
});

test('a throw with nothing left claimed says so rather than reporting a phantom failure', async () => {
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const runners = {
    ingest: {
      label: 'ingest',
      run: async ({ queue, owner }) => {
        const job = queue.claim(owner, { stages: ['ingest'] });
        queue.fail(job.id, owner, 'the pass settled this itself');
        throw new Error('and then threw on its way out');
      },
    },
  };
  const report = await tickOnce({ queue: q, owner: OWNER, runners });
  assert.ok(report.error);
  assert.equal(report.failedJobs.length, 0);
  assert.match(formatTick(report), /no job was left leased to this daemon/);
  assert.match(q.getJob(1).lastError, /the pass settled this itself/,
    'the pass\'s own reason survives — the daemon does not overwrite it');
  q.close();
});

// ── Recovering from a kill -9: the lease, not a lock ────────────────────────

test('the tick reaps an expired lease, which is how a killed daemon\'s job comes back', async () => {
  let now = 1_000_000;
  const q = openQueue(':memory:', { clock: () => now, leaseMs: 60_000 });
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });

  // A daemon claims it and is killed — no complete, no fail, no release.
  const held = q.claim('daemon-that-died', { stages: ['ingest'] });
  assert.equal(q.getJob(held.id).state, STATES.RUNNING);

  now += 61_000; // the lease expires
  const report = await tickOnce({ queue: q, owner: OWNER, runners: {}, now });

  assert.equal(report.reaped.recovered, 1);
  const back = q.getJob(held.id);
  assert.equal(back.state, STATES.PENDING, 'reclaimed with no human involved');
  assert.equal(back.recoveries, 1);
  assert.equal(back.attempts, 0, 'a crash is not the job failing — its retry budget is intact');
  q.close();
});

test('reap is skipped on ticks between its interval, and the report says nothing rather than lying', async () => {
  const q = openQueue(':memory:');
  const report = await tickOnce({ queue: q, owner: OWNER, runners: {}, reap: false });
  assert.equal(report.reaped, null);
  q.close();
});

// ── Work nobody is doing must be reported, never ignored ────────────────────

test('a waiting job on a stage with no runner is NAMED, not silently skipped', async () => {
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'transcribe', subjectKind: 'clip', subjectId: 'c1' });
  q.enqueue({ stage: 'transcribe', subjectKind: 'clip', subjectId: 'c2' });

  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('complete') });

  assert.equal(report.worked, false);
  assert.equal(report.unhandled.length, 1, 'one line per stage, not one per job');
  assert.equal(report.unhandled[0].stage, 'transcribe');
  assert.match(formatTick(report), /WAITING WITH NOBODY ON IT: stage "transcribe"/);
  q.close();
});

test('a tick with nothing due says "nothing due" and claims nothing', async () => {
  const q = openQueue(':memory:');
  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('complete') });
  assert.equal(report.worked, false);
  assert.equal(report.stage, null);
  assert.match(formatTick(report), /nothing due/);
  q.close();
});

test('a job held off by backoff is not due, so no runner is started for it', async () => {
  let now = 1_000_000;
  const q = openQueue(':memory:', { clock: () => now });
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'later', runAfter: now + 60_000 });
  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('complete'), now });
  assert.equal(report.worked, false, 'a pass started for a job that cannot be claimed is a pass that does its whole preflight for nothing');
  q.close();
});

test('one unit of work per tick, even with a full queue', async () => {
  const q = openQueue(':memory:');
  for (const id of ['a', 'b', 'c']) q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: id });
  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('complete') });
  assert.equal(report.worked, true);
  assert.equal(q.counts().done, 1);
  q.close();
});

// ── Log rotation: a week of running must not fill the disk ──────────────────

test('the log rotates at the size cap and keeps the configured number of copies', () => {
  const dir = tmpdir('rotate');
  const file = path.join(dir, 'daemon.log');
  fs.writeFileSync(file, 'x'.repeat(200));

  assert.equal(rotateLog(file, { maxBytes: 1000 }).rotated, false, 'under the cap, nothing moves');
  assert.ok(fs.existsSync(file));

  const first = rotateLog(file, { maxBytes: 100, keep: 3 });
  assert.equal(first.rotated, true);
  assert.match(first.why, /reached 200 bytes/);
  assert.equal(fs.existsSync(file), false, 'the live log was renamed out of the way');
  assert.equal(fs.readFileSync(path.join(dir, 'daemon.log.1'), 'utf8').length, 200);

  fs.writeFileSync(file, 'y'.repeat(200));
  rotateLog(file, { maxBytes: 100, keep: 3 });
  assert.equal(fs.readFileSync(path.join(dir, 'daemon.log.1'), 'utf8')[0], 'y');
  assert.equal(fs.readFileSync(path.join(dir, 'daemon.log.2'), 'utf8')[0], 'x', 'the older copy shifted along');

  // The cap is what bounds the disk: keep + 1 files, never more, however many
  // times it rolls. A job failing in a loop writing a megabyte a minute is what
  // this is for, and a daily rotation would let that run for 23 more hours.
  for (let i = 0; i < 10; i += 1) {
    fs.writeFileSync(file, 'z'.repeat(200));
    rotateLog(file, { maxBytes: 100, keep: 3 });
  }
  const left = fs.readdirSync(dir).filter((f) => f.startsWith('daemon.log'));
  assert.equal(left.length, 3, 'keep=3 means three old copies and no live log at this instant');
  assert.equal(fs.existsSync(path.join(dir, 'daemon.log.4')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── THE WIRING, which is what round 1 actually got wrong ────────────────────
//
// Every test above this line calls `rotateLog` on a file the test itself wrote,
// so they prove the arithmetic and say nothing about whether the daemon's own
// output ever reaches the file being rotated. It did not: `rotateLog` watched
// ~/Studio/logs/daemon.log while every line went to stdout and thence to the
// launchd log, so the capped file was never created and the growing one had no
// cap. Deleting the `rotateLog` call out of `runDaemon` left all 21 tests
// passing, which is how it shipped green. These four drive `runDaemon` itself.

test('runDaemon WRITES ITS LINES INTO THE FILE rotateLog WATCHES', async () => {
  const dir = tmpdir('wiring');
  const logFile = path.join(dir, 'daemon.log');
  const q = openQueue(':memory:');

  await runDaemon({
    queue: q,
    owner: OWNER,
    runners: {},
    stopAfterTicks: 2,
    sleep: async () => {},
    recordBeat: () => {},
    logFile,
    // No `write`: the default writer is the thing under test.
  });

  assert.ok(fs.existsSync(logFile),
    'the log directory and file are created by the daemon, not by a person remembering to');
  const body = fs.readFileSync(logFile, 'utf8');
  assert.match(body, /starting as studio-test-1/, 'the startup line landed in the file');
  assert.match(body, /nothing due/, 'and so did the tick lines');
  assert.match(body, /stopped after 2 tick\(s\)/, 'and the closing line');
  q.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('after a rotation the daemon REOPENS the log — the next line is not written into daemon.log.1', async () => {
  // The obvious fix — point launchd's StandardOutPath at daemon.log — fails
  // exactly here and fails quietly: the rename does not move the open handle,
  // so writing continues into daemon.log.1, which then grows with no cap, while
  // daemon.log never comes back so rotation reports "no log file yet" forever.
  // One rotation, then unbounded growth. This is the test for that.
  const dir = tmpdir('reopen');
  const logFile = path.join(dir, 'daemon.log');
  const q = openQueue(':memory:');

  await runDaemon({
    queue: q,
    owner: OWNER,
    runners: {},
    stopAfterTicks: 4,
    sleep: async () => {},
    recordBeat: () => {},
    logFile,
    logMaxBytes: 1,   // every tick is over the cap, so every tick rolls
    logKeep: 3,
  });

  assert.ok(fs.existsSync(logFile), 'a live daemon.log exists after rotating, not only rolled copies');
  const live = fs.readFileSync(logFile, 'utf8');
  assert.match(live, /stopped after 4 tick\(s\)/,
    'the LAST line written is in the live file — if the handle were stale it would be in daemon.log.1');
  assert.ok(fs.existsSync(path.join(dir, 'daemon.log.1')), 'and it really did rotate');
  q.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the writer does not echo to a non-TTY, so the launchd log is not a second uncapped copy', () => {
  const dir = tmpdir('tty');
  const seen = [];
  const writer = openLogWriter(path.join(dir, 'daemon.log'), {
    stdout: { isTTY: undefined, write: (l) => seen.push(l) },
  });
  writer.write('hello');
  writer.close();
  assert.equal(seen.length, 0, 'under launchd nothing is echoed — that file is the crash catcher only');
  assert.match(fs.readFileSync(path.join(dir, 'daemon.log'), 'utf8'), /hello/);

  // A terminal DOES get it, or a hand-run shows nothing and reads as hung.
  const tty = [];
  const w2 = openLogWriter(path.join(dir, 'other.log'), {
    stdout: { isTTY: true, write: (l) => tty.push(l) },
  });
  w2.write('visible');
  w2.close();
  assert.deepEqual(tty, ['visible\n']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a log file that cannot be opened degrades to stdout and SAYS SO', () => {
  // A daemon that refuses to work because it cannot write its diary is worse
  // than one whose diary is missing (DOCTRINE 3.3: degrade to silence, never to
  // a false negative). /dev/null/... can never be a directory.
  const seen = [];
  const writer = openLogWriter('/dev/null/nope/daemon.log', {
    stdout: { isTTY: undefined, write: (l) => seen.push(l) },
  });
  assert.ok(writer.problem, 'the failure is reported rather than swallowed');
  assert.match(writer.problem, /could not open the log/);
  writer.write('still working');
  assert.deepEqual(seen, ['still working\n'], 'and the line still gets out, via stdout');
  writer.close();
});

test('a log that does not exist yet is not a fault', () => {
  const dir = tmpdir('nolog');
  const out = rotateLog(path.join(dir, 'daemon.log'));
  assert.equal(out.rotated, false);
  assert.match(out.why, /no log file yet/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a rotation that throws is reported and swallowed — it must never stop the daemon', () => {
  // A full disk is precisely when rotation fails and precisely when the daemon
  // is most needed. It reports and carries on.
  const out = rotateLog('/anywhere/daemon.log', {
    maxBytes: 1,
    io: {
      statSync: () => ({ size: 999 }),
      renameSync: () => { throw new Error('read-only file system'); },
      unlinkSync: () => {},
    },
  });
  assert.equal(out.rotated, false);
  assert.match(out.why, /rotation failed: read-only file system/);
});

// ── Identity, paths and the beat ────────────────────────────────────────────

test('the owner id carries the pid, so a restart does not adopt the old life\'s job', () => {
  const before = ownerId({ node: 'mac-mini.local', pid: 100 });
  const after = ownerId({ node: 'mac-mini.local', pid: 101 });
  assert.equal(before, 'studio-mac-mini-100');
  assert.notEqual(before, after);
});

test('the queue file and log path are derived, and the env wins over the default', () => {
  // A real temp folder stands in for the home directory rather than a literal
  // one written down. The Mini's home is not this laptop's, and a committed
  // file that names a machine is correct on exactly one machine (vault
  // doctrine/NODES.md P1) — which `npm run check:paths` blocks at commit.
  const home = tmpdir('home');
  const elsewhere = tmpdir('elsewhere');
  assert.equal(resolveQueueFile({}, {}, home), path.join(home, 'Studio', 'queue.sqlite'));
  assert.equal(resolveLogFile({}, {}, home), path.join(home, 'Studio', 'logs', 'daemon.log'));

  const queueOverride = path.join(elsewhere, 'q.sqlite');
  assert.equal(resolveQueueFile({}, { STUDIO_QUEUE_FILE: queueOverride }, home), queueOverride);
  assert.equal(resolveLogFile({}, { STUDIO_LOG_DIR: elsewhere }, home), path.join(elsewhere, 'daemon.log'));

  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
});

test('the daemon beats on a tick that did nothing at all — liveness, not success', async () => {
  const q = openQueue(':memory:');
  const beats = [];
  let now = 5_000_000;
  const summary = await runDaemon({
    queue: q,
    owner: OWNER,
    runners: {},
    stopAfterTicks: 1,
    clock: () => now,
    sleep: async () => {},
    write: () => {},
    recordBeat: (b) => beats.push(b),
    node: 'mac-mini',
    logFile: path.join(tmpdir('beat'), 'daemon.log'),
  });
  assert.equal(summary.worked, 0, 'there was no work');
  assert.equal(beats.length, 1, 'and it beat anyway — an idle weekend is not a dead daemon');
  assert.equal(beats[0].role, 'studio-worker');
  assert.equal(beats[0].node, 'mac-mini');
  q.close();
});

test('the daemon beats after a tick whose stage THREW', async () => {
  // The beat means "the daemon is alive", so a run of failures must still beat.
  // A beat that only fired on success would go quiet during exactly the outage
  // a person most needs to see reported as a working daemon with failing work.
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const beats = [];
  await runDaemon({
    queue: q,
    owner: OWNER,
    runners: runnerThat('throw-after-claim'),
    stopAfterTicks: 1,
    clock: () => 5_000_000,
    sleep: async () => {},
    write: () => {},
    recordBeat: (b) => beats.push(b),
    logFile: path.join(tmpdir('beat2'), 'daemon.log'),
  });
  assert.equal(beats.length, 1);
  q.close();
});

test('a beat that cannot be written does not stop the work, and says so', async () => {
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const lines = [];
  const summary = await runDaemon({
    queue: q,
    owner: OWNER,
    runners: runnerThat('complete'),
    stopAfterTicks: 1,
    clock: () => 5_000_000,
    sleep: async () => {},
    write: (l) => lines.push(l),
    recordBeat: () => { throw new Error('the heartbeat folder is read-only'); },
    logFile: path.join(tmpdir('beat3'), 'daemon.log'),
  });
  assert.equal(summary.worked, 1, 'the job still ran');
  assert.ok(lines.some((l) => /could not record the heartbeat/.test(l)));
  assert.ok(lines.some((l) => /--stale-check/.test(l)), 'and it names where the silence will be reported');
  q.close();
});

test('the beat is throttled — twenty ticks in a minute do not write twenty stamps', async () => {
  const q = openQueue(':memory:');
  const beats = [];
  let now = 5_000_000;
  await runDaemon({
    queue: q,
    owner: OWNER,
    runners: {},
    stopAfterTicks: 20,
    beatEveryMs: 5 * 60 * 1000,
    clock: () => { now += 1000; return now; },
    sleep: async () => {},
    write: () => {},
    recordBeat: (b) => beats.push(b),
    logFile: path.join(tmpdir('beat4'), 'daemon.log'),
  });
  assert.equal(beats.length, 1, '20 seconds of ticks is one beat, not twenty');
  q.close();
});

test('studio-worker is a role and an EMITTER — never both an emitter and parked, never neither', () => {
  // Graduated 2026-10-05 (86bccuqq0), the day the worker was installed on the
  // Mini. Until then it sat in NOT_REPORTING_WHY with the reason; the guard
  // that matters is unchanged: one answer per role, never two and never none.
  const { ROLES } = require('../../lib/nodeRoles.js');
  const heartbeat = require('../../lib/nodeHeartbeat.js');
  assert.equal(ROLES['studio-worker'].owner, 'mac-mini');
  assert.ok(heartbeat.BEAT_EMITTERS['studio-worker'], 'an emitter now that it is installed');
  assert.equal(heartbeat.NOT_REPORTING_WHY['studio-worker'], undefined,
    'and no longer parked — both would make the roll call carry two answers for one role');
  assert.equal(heartbeat.BEAT_EMITTERS['studio-worker'].beatMeans, 'liveness');

  // Six hours of silence, the number Studio 7/8 asked for, derived from the
  // hourly cadence: the daemon beats every five minutes but cannot beat during
  // a synchronous encode, so the window must outlast a long one.
  assert.equal(heartbeat.quietAfterFor('studio-worker'), 6 * 60 * 60 * 1000);
});

test('the whole loop: claim, run, complete, beat, and report', async () => {
  const q = openQueue(':memory:');
  for (const id of ['a', 'b']) q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: id });
  const lines = [];
  let now = 9_000_000;
  const summary = await runDaemon({
    queue: q,
    owner: OWNER,
    runners: runnerThat('complete'),
    stopAfterTicks: 3,
    clock: () => { now += 1000; return now; },
    sleep: async () => {},
    write: (l) => lines.push(l),
    recordBeat: () => {},
    logFile: path.join(tmpdir('loop'), 'daemon.log'),
  });
  assert.equal(summary.ticks, 3);
  assert.equal(summary.worked, 2, 'two jobs, then nothing left to do');
  assert.equal(q.counts().done, 2);
  assert.ok(lines.some((l) => /ran one ingest job/.test(l)));
  assert.ok(lines.some((l) => /nothing due/.test(l)));
  q.close();
});

// ── A runner that returns having done nothing has NOT worked ────────────────
//
// `runIngest` has five early returns that file a health row and return a report
// without throwing — a missing STUDIO_PROJECT_ID is the likeliest one on a
// freshly installed Mini. The daemon read "returned without throwing" as "a job
// ran", logged "ran one ingest job", and slept the BUSY 250ms with the job
// still pending and still due: four ticks a second forever, a sqlite write each
// time, and a log history rolled away in minutes by lines claiming work that
// never happened. Round 2 of 86bbjv68y.

/** A runner in the shape `runIngest`'s early returns take: files a health row, claims nothing, throws nothing. */
function runnerThatDeclines(stage = 'ingest') {
  return {
    [stage]: {
      label: stage,
      run: async ({ queue }) => {
        // The health row goes under its own stage, exactly as `stopThePass` writes it.
        queue.block({
          stage: `${stage}_health`,
          subjectKind: `${stage}_health`,
          subjectId: '/tmp/studio-cache',
          reason: 'STUDIO_PROJECT_ID is not set, so nothing was ingested',
        });
        return { ok: false, ingested: [] };
      },
    },
  };
}

test('a runner that claims nothing did NOT work, so the daemon sleeps the IDLE interval', async () => {
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const sleeps = [];
  const lines = [];

  const summary = await runDaemon({
    queue: q,
    owner: OWNER,
    runners: runnerThatDeclines(),
    stopAfterTicks: 3,
    idleMs: 30_000,
    busyMs: 250,
    sleep: async (ms) => { sleeps.push(ms); },
    write: (l) => lines.push(l),
    recordBeat: () => {},
    logFile: path.join(tmpdir('hotloop'), 'daemon.log'),
  });

  assert.equal(summary.worked, 0,
    'three ticks, nothing claimed, nothing settled — no work happened and the summary must not say it did');
  // Two sleeps, not three: the loop breaks on the tick count BEFORE sleeping.
  assert.deepEqual(sleeps, [30_000, 30_000],
    'every sleep is the idle one; a 250ms busy sleep here is the hot loop, four ticks a second forever');

  // And the job really is exactly where it started, which is what makes the
  // busy sleep indefensible rather than merely optimistic.
  assert.equal(q.counts().pending, 1, 'the job it "ran" is still pending');
  assert.equal(q.counts().done, 0);
  q.close();
});

test('the tick line does not claim a job ran, and says how many are still due', async () => {
  const q = openQueue(':memory:');
  for (const id of ['a', 'b']) q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: id });
  const lines = [];

  await runDaemon({
    queue: q,
    owner: OWNER,
    runners: runnerThatDeclines(),
    stopAfterTicks: 1,
    sleep: async () => {},
    write: (l) => lines.push(l),
    recordBeat: () => {},
    logFile: path.join(tmpdir('hotline'), 'daemon.log'),
  });

  const tick = lines.find((l) => /studio-daemon\] 20/.test(l));
  assert.ok(tick, 'there is a tick line');
  assert.doesNotMatch(tick, /ran one ingest job/,
    'the lie: six of these a second, every one naming work that did not happen');
  // "nothing due" would be just as false — two jobs ARE due (DOCTRINE 5.31).
  assert.doesNotMatch(tick, /nothing due/,
    'and the opposite lie: the queue is not empty, the runner declined it');
  assert.match(tick, /claimed nothing/);
  assert.match(tick, /2 job\(s\) still due/, 'it names the number, so an empty reading says why it is not empty');
  q.close();
});

test('a job that IS claimed and completed still counts as work, and gets the busy sleep', async () => {
  // The other direction — the fix must not make a working daemon crawl. Without
  // this, "worked = false" always would pass the test above and be a worse bug.
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const sleeps = [];

  const summary = await runDaemon({
    queue: q,
    owner: OWNER,
    runners: runnerThat('complete'),
    // Two ticks so the sleep after the working one is actually taken — the loop
    // breaks on the count before sleeping, so a 1-tick run sleeps not at all.
    stopAfterTicks: 2,
    idleMs: 30_000,
    busyMs: 250,
    sleep: async (ms) => { sleeps.push(ms); },
    write: () => {},
    recordBeat: () => {},
    logFile: path.join(tmpdir('busy'), 'daemon.log'),
  });

  assert.equal(summary.worked, 1);
  assert.deepEqual(sleeps, [250], 'a real unit of work goes straight back round');
  assert.equal(q.counts().done, 1);
  q.close();
});

test('a job merely CLAIMED and left running is work too — the queue moved', async () => {
  // `runnerThat(undefined)` claims and returns without settling, which is what a
  // long job looks like from here. Fingerprinting only terminal states would
  // read this as idle and sleep 30s on a daemon that is mid-job.
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const report = await tickOnce({ queue: q, owner: OWNER, runners: runnerThat('leave-running') });
  assert.equal(report.worked, true, 'the job went pending -> running, which is a unit of work started');
  assert.equal(q.counts().running, 1);
  q.close();
});

// ── The two smaller things round 2 named ────────────────────────────────────

test('the queue runDaemon OPENED is the queue runDaemon closes — even with stopAfterTicks set', async () => {
  // `queue.close()` was nested inside `if (ownsSignals)`, and `ownsSignals` is
  // false whenever `stopAfterTicks` is set — so the hand-run smoke check this
  // file's own comment describes opened ~/Studio/queue.sqlite and walked away
  // from the handle.
  let closed = 0;
  const real = openQueue(':memory:');
  const watched = { ...real, close: () => { closed += 1; real.close(); } };

  await runDaemon({
    owner: OWNER,
    runners: {},
    stopAfterTicks: 1,
    open: () => watched,
    queueFile: path.join(tmpdir('close'), 'queue.sqlite'),
    sleep: async () => {},
    write: () => {},
    recordBeat: () => {},
    logFile: path.join(tmpdir('close2'), 'daemon.log'),
  });

  assert.equal(closed, 1, 'it opened the queue, so it closes the queue');
});

test('a queue passed IN is left alone — the caller owns what the caller opened', async () => {
  let closed = 0;
  const real = openQueue(':memory:');
  const passed = { ...real, close: () => { closed += 1; real.close(); } };
  await runDaemon({
    queue: passed,
    owner: OWNER,
    runners: {},
    stopAfterTicks: 1,
    sleep: async () => {},
    write: () => {},
    recordBeat: () => {},
    logFile: path.join(tmpdir('noclose'), 'daemon.log'),
  });
  assert.equal(closed, 0, 'closing a handle you were handed pulls it out from under its owner');
  real.close();
});

test('the beat is stamped AFTER the tick, so a long job cannot write an already-stale beat', async () => {
  // A two-hour encode is an ordinary Tuesday here. Stamping with the instant
  // the tick STARTED writes a beat that is already as old as the job that just
  // finished — which is the one reading a staleness check must never be given.
  const q = openQueue(':memory:');
  q.enqueue({ stage: 'ingest', subjectKind: 'drive_file', subjectId: 'file-a' });
  const beats = [];
  let now = 1_000_000;
  const TICK_MS = 2 * 60 * 60 * 1000; // the encode

  await runDaemon({
    queue: q,
    owner: OWNER,
    runners: {
      ingest: {
        label: 'ingest',
        run: async ({ queue, owner }) => {
          const job = queue.claim(owner, { stages: ['ingest'] });
          now += TICK_MS; // time passes INSIDE the job
          if (job) queue.complete(job.id, owner);
          return { claimed: job ? job.id : null };
        },
      },
    },
    stopAfterTicks: 1,
    clock: () => now,
    sleep: async () => {},
    write: () => {},
    recordBeat: (b) => beats.push(b),
    logFile: path.join(tmpdir('beatafter'), 'daemon.log'),
  });

  assert.equal(beats.length, 1);
  assert.equal(beats[0].at, new Date(1_000_000 + TICK_MS).toISOString(),
    'the beat carries the instant the tick FINISHED, not the instant it began');
  assert.notEqual(beats[0].at, new Date(1_000_000).toISOString(),
    'stamping the start would file a beat two hours old the moment it was written');
  q.close();
});

test('DEFAULT_LOG_KEEP is a number the installer and the daemon can both rely on', () => {
  assert.ok(Number.isInteger(DEFAULT_LOG_KEEP) && DEFAULT_LOG_KEEP > 0);
});
