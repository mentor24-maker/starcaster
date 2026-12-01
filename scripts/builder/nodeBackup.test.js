'use strict';

/**
 * Tests for lib/nodeBackup.js — the node backup inventory and its verdicts.
 *
 * Everything under test is a pure function over data the caller read, so these
 * drive every branch with no machine, no clock, no network and no token.
 *
 * The tests that matter most here are the REFUSALS. A backup tool's dangerous
 * failure is not crashing — it is answering "fine" about a machine it did not
 * look at, or letting a credential into an archive. Both are graded below.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  BACKUP_REPO,
  CAPTURE,
  EXCLUDED,
  STALE_AFTER_MS,
  PUSH_FAILURE_ALARM_AFTER,
  backupDue,
  classifyPushFailure,
  freshnessReport,
  humanBytes,
  nodeFolder,
  pushFailureAlarmDue,
  pushRetryDelayMs,
  pushRetryWait,
  recordPushFailure,
  renderManifest,
  scanForSecrets,
  tailWithNotice,
} = require('../../lib/nodeBackup.js');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// --- the inventory itself ---------------------------------------------------

test('every capture item states why it cannot simply be rebuilt', () => {
  // The `why` field is the whole gate on this list growing. An item that cannot
  // say why it is irreplaceable belongs in GitHub, Doppler or Supabase, and
  // adding it here instead is how a backup grows until nobody reads its
  // manifest — which is the same as not having one.
  for (const item of CAPTURE) {
    assert.ok(item.id, 'every item needs an id');
    assert.ok(item.title, `${item.id} needs a title a person can read`);
    assert.ok(item.why && item.why.length > 60, `${item.id} needs a real reason it is irreplaceable`);
  }
});

test('every capture item that matches by pattern also says so in plain words', () => {
  // A manifest that prints a regular expression at a reader has stopped
  // explaining itself. The operator is the reader.
  for (const item of CAPTURE.filter((i) => i.kind === 'glob')) {
    assert.ok(item.matchText, `${item.id} matches by pattern and must describe it in words`);
    assert.ok(!/[\\^$*+?()[\]{}|]/.test(item.matchText), `${item.id}'s description reads like a pattern, not a sentence`);
  }
});

test('every excluded credential names the command that replaces it', () => {
  // The cost of the secrets boundary is four logins somebody types. That cost
  // is only acceptable if the archive SAYS which four — a known gap is a plan,
  // an unstated one is a surprise on the worst morning.
  for (const e of EXCLUDED) {
    assert.ok(e.what, 'every exclusion names what is missing');
    assert.ok(e.instead, `${e.id} must say what to do instead`);
    assert.ok(e.why && e.why.length > 30, `${e.id} must say why it is not carried`);
  }
});

test('each machine gets its own folder, so two machines can never collide', () => {
  assert.equal(nodeFolder('mac-mini'), 'nodes/mac-mini');
  assert.notEqual(nodeFolder('mac-mini'), nodeFolder('macbook-pro'));
  assert.ok(BACKUP_REPO.includes('/'), 'the backup repo is an owner/name pair');
});

// --- the secret scan --------------------------------------------------------

test('the scan catches the credential shapes that actually exist in this system', () => {
  const cases = [
    ['-----BEGIN OPENSSH PRIVATE KEY-----\nabc', 'a private key block'],
    ['export ANTHROPIC_API_KEY=sk-ant-api03-AAAAbbbbCCCCdddd', 'an Anthropic API key'],
    ['GH_TOKEN=ghp_AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'a GitHub token'],
    ['token: dp.pt.AbCdEfGhIjKlMnOp', 'a Doppler token'],
    ['SUPABASE_KEY=eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig', 'a JSON web token'],
    ['xoxb-1234567890-abcdefghij', 'a Slack token'],
    ['key=AIzaSyA1234567890abcdefghijklmnopqrstuv', 'a Google API key'],
  ];
  for (const [text, expected] of cases) {
    const hits = scanForSecrets(text);
    assert.ok(hits.length, `should have caught ${expected} in ${JSON.stringify(text.slice(0, 40))}`);
    assert.ok(hits.some((h) => h.name === expected), `expected ${expected}, got ${hits.map((h) => h.name).join(', ')}`);
  }
});

test('the scan never reproduces the secret it found', () => {
  // A finding that quotes the value has moved the value into a log, a manifest
  // and an agent session's transcript. Position only, deliberately.
  const secret = 'ghp_AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const hits = scanForSecrets(`GH_TOKEN=${secret}`);
  assert.ok(hits.length);
  const serialized = JSON.stringify(hits);
  assert.ok(!serialized.includes(secret), 'the matched text must never leave the scanner');
});

test('the scan does not fire on the shapes that are NOT secrets', () => {
  // False positives cost a line in the manifest and a person's attention, and a
  // scan that cries wolf gets routed around. These are the ones that came up
  // while building it.
  const clean = [
    'SUPABASE_SERVICE_KEY=',                                   // an empty .env.example line
    'export PATH="/opt/homebrew/bin:$PATH"',
    '# set your API_KEY in Doppler, never here',
    'const TOKEN_RE = /token/;',
    'SESSION_SECRET: process.env.SESSION_SECRET',              // a reference, not a value
  ];
  for (const text of clean) {
    assert.deepEqual(scanForSecrets(text), [], `should not have fired on ${JSON.stringify(text)}`);
  }
});

test('the scan handles nothing at all without throwing', () => {
  assert.deepEqual(scanForSecrets(''), []);
  assert.deepEqual(scanForSecrets(null), []);
  assert.deepEqual(scanForSecrets(undefined), []);
});

// --- freshness: three states, never two -------------------------------------

test('a machine that has never been backed up says so', () => {
  const r = freshnessReport({ stamp: null, node: 'mac-mini' });
  assert.equal(r.state, 'NEVER');
  assert.ok(r.fix);
});

test('a recent backup is FRESH', () => {
  const now = Date.now();
  const r = freshnessReport({ stamp: { node: 'mac-mini', at: new Date(now - 2 * HOUR).toISOString(), items: 9 }, now, node: 'mac-mini' });
  assert.equal(r.state, 'FRESH');
});

test('one missed nightly run is NOT an alarm, three are', () => {
  const now = Date.now();
  const stampAt = (ms) => ({ node: 'mac-mini', at: new Date(now - ms).toISOString() });
  // A single missed run is ordinary — a machine asleep, a network blip — and an
  // alarm on the ordinary case is one that gets filtered.
  assert.equal(freshnessReport({ stamp: stampAt(30 * HOUR), now, node: 'mac-mini' }).state, 'FRESH');
  assert.equal(freshnessReport({ stamp: stampAt(STALE_AFTER_MS + HOUR), now, node: 'mac-mini' }).state, 'STALE');
});

test('an unreadable stamp is CANNOT TELL — not fresh, and not an alarm either', () => {
  const r = freshnessReport({ stamp: { node: 'mac-mini', at: 'whenever' }, node: 'mac-mini' });
  assert.equal(r.state, 'CANNOT TELL');
});

test("another machine's stamp says nothing about this machine", () => {
  // The likeliest way a stamp is sitting here at all is a folder copied between
  // Macs. lib/nodeRebootTest.js refuses that record for the same reason.
  const now = Date.now();
  const r = freshnessReport({ stamp: { node: 'macbook-pro', at: new Date(now).toISOString() }, now, node: 'mac-mini' });
  assert.equal(r.state, 'CANNOT TELL');
  assert.ok(r.text.includes('macbook-pro'));
});

test('a stamp that does not say whose it is gets the same refusal', () => {
  // Less claim on this machine than one naming the wrong machine, not more.
  const now = Date.now();
  const r = freshnessReport({ stamp: { at: new Date(now).toISOString() }, now, node: 'mac-mini' });
  assert.equal(r.state, 'CANNOT TELL');
});

test('an unidentified machine gets no verdict at all', () => {
  const now = Date.now();
  const r = freshnessReport({ stamp: { node: 'kitchen-imac', at: new Date(now).toISOString() }, now, node: 'kitchen-imac' });
  assert.equal(r.state, 'CANNOT TELL');
  assert.ok(r.fix.includes('.alphire-node'));
});

test('freshness never answers FRESH for a reading it could not take', () => {
  // The property, stated once over every bad input, because this is the failure
  // that matters: a backup tool reporting health it did not measure.
  const bad = [
    { stamp: null },
    { stamp: {} },
    { stamp: { at: 'nonsense' } },
    { stamp: { node: 'macbook-pro', at: new Date().toISOString() } },
  ];
  for (const input of bad) {
    assert.notEqual(freshnessReport({ ...input, node: 'mac-mini' }).state, 'FRESH');
  }
});

// --- the daily throttle -----------------------------------------------------

test('never backed up is always due', () => {
  assert.equal(backupDue({ lastAt: null }).due, true);
});

test('the relay wakes every ten minutes and the backup runs once a day', () => {
  const now = Date.now();
  assert.equal(backupDue({ lastAt: new Date(now - 10 * 60 * 1000).toISOString(), now }).due, false);
  assert.equal(backupDue({ lastAt: new Date(now - 21 * HOUR).toISOString(), now }).due, true);
});

test('an unreadable last-run stamp is treated as absent, so the backup happens', () => {
  // Failing toward "take a backup" rather than "skip it": a needless backup
  // costs a commit, a skipped one costs the machine.
  assert.equal(backupDue({ lastAt: 'not a date' }).due, true);
});

test('a stamp from the future does not cause a backup on every wake', () => {
  const now = Date.now();
  const r = backupDue({ lastAt: new Date(now + DAY).toISOString(), now });
  assert.equal(r.due, false);
  assert.ok(r.why.includes('clock'));
});

// --- the manifest -----------------------------------------------------------

test('the manifest states what was NOT captured, with a reason, above what was', () => {
  // A sweep that reports only its successes reads as a pass while covering
  // nothing (docs/DOCTRINE.md §3.11). The ordering is part of the contract:
  // the gaps are the part a reader must not scroll past.
  const md = renderManifest({
    node: 'mac-mini',
    takenAt: '2026-09-15T20:00:00.000Z',
    captured: [{ title: 'The machine identity file', files: 1, bytes: 12 }],
    skipped: [{ title: 'The loops’ own logs (recent)', why: 'the folder is not on this machine' }],
    totalBytes: 12,
  });
  assert.ok(md.indexOf('## Not captured, and why') < md.indexOf('## Captured'));
  assert.ok(md.includes('the folder is not on this machine'));
});

test('a manifest with no gaps still has the gaps heading, answered', () => {
  // Otherwise "no skipped section" is ambiguous between nothing missed and the
  // check not having run.
  const md = renderManifest({ node: 'mac-mini', takenAt: 'now', captured: [], skipped: [], totalBytes: 0 });
  assert.ok(md.includes('## Not captured, and why'));
  assert.ok(md.includes('Nothing on the inventory was missed'));
});

test('the manifest always lists the credentials it deliberately does not hold', () => {
  const md = renderManifest({ node: 'mac-mini', takenAt: 'now', captured: [], totalBytes: 0 });
  for (const e of EXCLUDED) assert.ok(md.includes(e.what), `${e.id} must appear in every manifest`);
});

test('the manifest names branches whose commits were on one disk only', () => {
  const md = renderManifest({
    node: 'mac-mini',
    takenAt: 'now',
    captured: [],
    totalBytes: 0,
    gitBundles: [{ repo: 'starcaster', branch: 'studio-drive-watcher', commits: 8 }],
  });
  assert.ok(md.includes('studio-drive-watcher'));
  assert.ok(md.includes('8 commits'));
});

// --- sizes ------------------------------------------------------------------

test('an unmeasured size says so rather than claiming zero', () => {
  // A dry run does not write the git bundles, so it has no size for them. The
  // first version printed that as "0 B", which is not "unmeasured" — it is a
  // specific and wrong claim that there is nothing there.
  assert.equal(humanBytes(null), 'size not measured');
  assert.equal(humanBytes(undefined), 'size not measured');
  assert.equal(humanBytes(0), '0 B');
  assert.equal(humanBytes(1536), '1.5 KB');
});

// --- keeping the backup repo cloneable -------------------------------------

test('a file under the cap is kept whole and is not labelled', () => {
  const r = tailWithNotice('a short log\n', 1024, { name: 'x.log' });
  assert.equal(r.truncated, false);
  assert.equal(r.text, 'a short log\n');
});

test('a file over the cap keeps its RECENT end, not its start', () => {
  // The value in these logs is entirely in the recent end — check A1 of
  // `npm run pulse` reads the last few passes, not the last few months.
  const body = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
  const r = tailWithNotice(body, 2048, { name: 'loop-build.log' });
  assert.equal(r.truncated, true);
  assert.ok(r.text.includes('line 4999'), 'the newest line must survive');
  assert.ok(!r.text.includes('\nline 0\n'), 'the oldest lines are the ones dropped');
});

test('a truncated file SAYS it is truncated, and says how big the original was', () => {
  // A truncated log that looks like a whole log misleads its reader about what
  // they are holding — they scroll to the top and conclude the job started
  // there. Same defect class as a check that could not run reporting a pass.
  const body = 'x'.repeat(200000);
  const r = tailWithNotice(body, 1024, { name: 'loop-review.log' });
  assert.ok(r.truncated);
  assert.ok(r.text.startsWith('***'), 'the notice must be the first thing a reader sees');
  assert.ok(r.text.includes('NOT THE WHOLE FILE'));
  assert.ok(r.text.includes('loop-review.log'), 'the notice names the file');
  assert.ok(/195(\.\d)? KB/.test(r.text), `the notice states the original size, got: ${r.text.slice(0, 300)}`);
});

test('the surviving text starts at a line boundary', () => {
  const body = Array.from({ length: 500 }, (_, i) => `a line of log number ${i}`).join('\n');
  const r = tailWithNotice(body, 300, { name: 'x.log' });
  const firstRealLine = r.text.split('\n').find((l) => !l.startsWith('***') && l.length);
  assert.ok(/^a line of log number \d+$/.test(firstRealLine), `got a mid-line start: ${JSON.stringify(firstRealLine)}`);
});

test('the log item declares a cap, because an uncapped one grows the repo without limit', () => {
  // loop-build.log and loop-review.log are appended to and never rotated. A
  // nightly whole-file copy stores a new multi-megabyte blob every night — about
  // 1.8 GB a year — in the repo whose job is to be cloned quickly onto a
  // replacement Mac. A backup that makes its own recovery slower every day is
  // working against itself.
  const logs = CAPTURE.find((c) => c.id === 'loop-logs');
  assert.ok(logs.tailBytes > 0, 'the loop-logs item must cap what it captures');
  assert.ok(logs.tailBytes <= 1024 * 1024, 'the cap has to actually bound nightly growth');
});

test('tailWithNotice survives nothing at all', () => {
  assert.equal(tailWithNotice(null, 100).text, '');
  assert.equal(tailWithNotice('', 100).truncated, false);
  assert.equal(tailWithNotice('abc', 0).truncated, false);
});

// --- the staging folder and the disk (SC-949) ---------------------------------
//
// On 12/1 a backup push failed overnight, every ten-minute retry left a 580 MB
// staging copy in the temp folder, and 58 of them filled the Mini's disk. These
// grade the two pure rules that stop it: which leftovers get swept, and when a
// backup refuses to start for lack of room.

{
  const {
    DEFAULT_BACKUP_BYTES,
    LEFTOVER_STAGING_AGE_MS,
    MIN_FREE_BYTES,
    STAGING_PREFIX,
    diskRoomVerdict,
    leftoverStagingFolders,
    minFreeBytesFromEnv,
  } = require('../../lib/nodeBackup.js');
  const GB = 1024 * 1024 * 1024;
  const now = Date.parse('2026-12-01T18:00:00Z');

  test('leftover sweep: only prefixed folders older than an hour are taken', () => {
    const entries = [
      { name: `${STAGING_PREFIX}old1`, mtimeMs: now - 2 * HOUR },
      { name: `${STAGING_PREFIX}fresh`, mtimeMs: now - 5 * 60 * 1000 },        // a run still going
      { name: `${STAGING_PREFIX}edge`, mtimeMs: now - LEFTOVER_STAGING_AGE_MS },
      { name: 'some-other-tool-tmp', mtimeMs: now - 10 * DAY },                // never ours
      { name: `x${STAGING_PREFIX}old`, mtimeMs: now - 10 * DAY },             // prefix must START the name
      { name: STAGING_PREFIX, mtimeMs: now - 10 * DAY },                       // the bare prefix is not a staging folder
      { name: `${STAGING_PREFIX}nomtime`, mtimeMs: NaN },
      null,
    ];
    const names = leftoverStagingFolders(entries, { now }).map((e) => e.name);
    assert.deepEqual(names, [`${STAGING_PREFIX}old1`, `${STAGING_PREFIX}edge`]);
  });

  test('leftover sweep: nothing listed means nothing swept', () => {
    assert.deepEqual(leftoverStagingFolders([], { now }), []);
    assert.deepEqual(leftoverStagingFolders(undefined, { now }), []);
  });

  test('disk room: refuses when the backup would leave less than the margin', () => {
    // 12/1 shape: the disk nearly full.
    const v = diskRoomVerdict({ freeBytes: 116 * 1024 * 1024, lastBackupBytes: 580 * 1024 * 1024 });
    assert.equal(v.ok, false);
    assert.match(v.why, /must stay free/);
    // Just under: free = needed + margin - 1 byte.
    const last = 3 * GB;
    const under = diskRoomVerdict({ freeBytes: 2 * last + MIN_FREE_BYTES - 1, lastBackupBytes: last });
    assert.equal(under.ok, false);
  });

  test('disk room: allows when the margin survives, counting the backup twice', () => {
    const last = 3 * GB;
    const exact = diskRoomVerdict({ freeBytes: 2 * last + MIN_FREE_BYTES, lastBackupBytes: last });
    assert.equal(exact.ok, true);
    assert.equal(exact.needed, 2 * last);
    const roomy = diskRoomVerdict({ freeBytes: 32 * GB, lastBackupBytes: last });
    assert.equal(roomy.ok, true);
  });

  test('disk room: the estimate never drops below the floor', () => {
    const v = diskRoomVerdict({ freeBytes: 100 * GB, lastBackupBytes: null });
    assert.equal(v.expected, DEFAULT_BACKUP_BYTES);
    // 12/1: the stamp said 28 MB while the real staging copy was 605 MB.
    const small = diskRoomVerdict({ freeBytes: 100 * GB, lastBackupBytes: 28 * 1024 * 1024 });
    assert.equal(small.expected, DEFAULT_BACKUP_BYTES);
    const bad = diskRoomVerdict({ freeBytes: 100 * GB, lastBackupBytes: -5 });
    assert.equal(bad.expected, DEFAULT_BACKUP_BYTES);
  });

  test('disk room: an unreadable free space is "could not tell", never "ok"', () => {
    for (const freeBytes of [null, undefined, NaN, 'lots']) {
      const v = diskRoomVerdict({ freeBytes, lastBackupBytes: GB });
      assert.equal(v.ok, null, `freeBytes=${String(freeBytes)}`);
    }
  });

  test('disk room: a raised margin refuses a disk that would otherwise pass', () => {
    const v = diskRoomVerdict({ freeBytes: 32 * GB, lastBackupBytes: GB, marginBytes: 100000 * GB });
    assert.equal(v.ok, false);
  });

  test('BACKUP_MIN_FREE_GB: a positive number overrides; anything else keeps the default', () => {
    assert.equal(minFreeBytesFromEnv({ BACKUP_MIN_FREE_GB: '100000' }), 100000 * GB);
    assert.equal(minFreeBytesFromEnv({ BACKUP_MIN_FREE_GB: '0.5' }), 0.5 * GB);
    for (const bad of [undefined, '', '  ', '0', '-3', 'ten', 'NaN']) {
      assert.equal(minFreeBytesFromEnv({ BACKUP_MIN_FREE_GB: bad }), MIN_FREE_BYTES, `value ${JSON.stringify(bad)}`);
    }
    assert.equal(minFreeBytesFromEnv({}), MIN_FREE_BYTES);
    assert.equal(MIN_FREE_BYTES, 10 * GB);
  });
}

// --- a push that failed (SC-950) --------------------------------------------

test('a failed push backs off 1h, 2h, 4h, then never longer than 6h', () => {
  assert.equal(pushRetryDelayMs(0), 0);
  assert.equal(pushRetryDelayMs(1), 1 * HOUR);
  assert.equal(pushRetryDelayMs(2), 2 * HOUR);
  assert.equal(pushRetryDelayMs(3), 4 * HOUR);
  assert.equal(pushRetryDelayMs(4), 6 * HOUR);
  assert.equal(pushRetryDelayMs(40), 6 * HOUR);
  assert.equal(pushRetryDelayMs('nonsense'), 0);
});

test('a scheduled run ten minutes after a failed push is NOT due, and says when it will be', () => {
  // 11/30: every ten-minute wake retried for eleven hours, because the success
  // stamp was old and nothing remembered the push had just failed.
  const now = Date.now();
  const failure = { count: 1, lastAt: new Date(now - 10 * 60 * 1000).toISOString(), reason: 'too large — x is 560 MB' };
  const r = backupDue({ lastAt: new Date(now - 30 * HOUR).toISOString(), now, failure });
  assert.equal(r.due, false);
  assert.ok(r.why.startsWith('last push failed at'), r.why);
  assert.ok(r.why.includes('too large'), 'the reason is named');
  assert.ok(r.why.includes('next try after'), 'a wait always names its end');
  assert.equal(r.nextAt, Date.parse(failure.lastAt) + HOUR);
});

test('once the back-off has passed, a stale backup is due again', () => {
  const now = Date.now();
  const failure = { count: 1, lastAt: new Date(now - 61 * 60 * 1000).toISOString(), reason: 'r' };
  assert.equal(backupDue({ lastAt: new Date(now - 30 * HOUR).toISOString(), now, failure }).due, true);
});

test('an unreadable failure record is ignored, never obeyed forever', () => {
  const now = Date.now();
  assert.equal(pushRetryWait({ failure: { count: 2, lastAt: 'garbage' }, now }), null);
  assert.equal(pushRetryWait({ failure: { lastAt: new Date(now).toISOString() }, now }), null);
  assert.equal(backupDue({ lastAt: null, now, failure: 'not an object' }).due, true);
});

test('a failure stamped in the future is ignored, so a clock jump cannot park the backup', () => {
  const now = Date.now();
  const failure = { count: 3, lastAt: new Date(now + 4 * DAY).toISOString(), reason: 'r' };
  // The review's reproduction: at +0h, +4h, +24h and +96h the old code said
  // WAIT, with a "next try after" that slid forward each time. (At +96h the
  // stamp is simply "now", and waiting after a real failure is right.)
  for (const later of [0, 4 * HOUR, 24 * HOUR, 95 * HOUR]) {
    assert.equal(pushRetryWait({ failure, now: now + later }), null, `may run at +${later / HOUR}h`);
  }
  assert.equal(backupDue({ lastAt: null, now, failure }).due, true);
});

test('the wait it prints is the wait it keeps: due again one minute after "next try after"', () => {
  const now = Date.now();
  const failure = { count: 2, lastAt: new Date(now - 30 * 60 * 1000).toISOString(), reason: 'r' };
  const w = pushRetryWait({ failure, now });
  assert.ok(w, 'still inside the back-off');
  assert.equal(w.nextAt, now - 30 * 60 * 1000 + 2 * HOUR);
  assert.equal(pushRetryWait({ failure, now: w.nextAt - 60 * 1000 }) !== null, true, 'waits until then');
  assert.equal(pushRetryWait({ failure, now: w.nextAt + 60 * 1000 }), null, 'runs after');
});

test('failures count up in a row and keep when the run of them began', () => {
  const a = recordPushFailure(null, { at: '2026-12-01T01:00:00Z', code: 'too-large', reason: 'r1' });
  assert.equal(a.count, 1);
  const b = recordPushFailure(a, { at: '2026-12-01T02:00:00Z', code: 'auth', reason: 'r2' });
  const c = recordPushFailure(b, { at: '2026-12-01T04:00:00Z', code: 'auth', reason: 'r3' });
  assert.equal(c.count, 3);
  assert.equal(c.firstAt, '2026-12-01T01:00:00Z');
  assert.equal(c.lastAt, '2026-12-01T04:00:00Z');
  assert.equal(c.reason, 'r3', 'the newest reason is the one reported');
});

test('the bus hears about it at the third failure in a row, not before', () => {
  assert.equal(PUSH_FAILURE_ALARM_AFTER, 3);
  assert.equal(pushFailureAlarmDue(null), false);
  assert.equal(pushFailureAlarmDue({ count: 2 }), false);
  assert.equal(pushFailureAlarmDue({ count: 3 }), true);
  assert.equal(pushFailureAlarmDue({ count: 4 }), true);
});

test("GitHub's file-size refusal is named as too large, with the file — not as the remote moving", () => {
  // The real 12/1 message: it ALSO contains "failed to push some refs", which
  // alone would read as "rejected"; the specific shape has to win.
  const stderr = [
    'remote: error: Trace: 0123abcd',
    'remote: error: See https://gh.io/lfs for more information.',
    'remote: error: File nodes/mac-mini/files/loop-logs/spirality-tracker.log is 560.69 MB; this exceeds GitHub\'s file size limit of 100.00 MB',
    'remote: error: GH001: Large files detected.',
    ' ! [remote rejected] HEAD -> main (pre-receive hook declined)',
    "error: failed to push some refs to 'https://github.com/x/y.git'",
  ].join('\n');
  const r = classifyPushFailure(stderr);
  assert.equal(r.code, 'too-large');
  assert.ok(r.reason.includes('spirality-tracker.log'));
  assert.ok(r.reason.includes('560.69 MB'));
});

test('the other ways a push fails each get their own plain reason', () => {
  assert.equal(classifyPushFailure("remote: Repository not found.\nfatal: repository 'https://github.com/does-not-exist/nope.git/' not found").code, 'not-found');
  assert.equal(classifyPushFailure('fatal: could not read Username for \'https://github.com\': terminal prompts disabled').code, 'auth');
  assert.equal(classifyPushFailure('fatal: unable to access \'https://github.com/x/y.git/\': Could not resolve host: github.com').code, 'unreachable');
  assert.equal(classifyPushFailure(' ! [rejected]        HEAD -> main (fetch first)\nerror: failed to push some refs').code, 'rejected');
  assert.equal(classifyPushFailure('', { timedOut: true }).code, 'timed-out');
});

test("an unrecognised failure quotes git's own words rather than guessing", () => {
  const r = classifyPushFailure('\nfatal: something nobody has seen before\nmore detail\n');
  assert.equal(r.code, 'unknown');
  assert.ok(r.reason.includes('fatal: something nobody has seen before'));
  assert.ok(classifyPushFailure('').reason.includes('nothing at all'));
});

test('a text that is already only the END of a big file is labelled with the real size', () => {
  // backup_node.mjs now reads just the last bytes of a big log (a 560 MB file
  // cannot be read into one string at all); the notice must still say how big
  // the original was, and the cut must still start on a line.
  const tail = 'partial line\nline A\nline B\n';
  const r = tailWithNotice(tail, Buffer.byteLength(tail), { name: 'big.log', originalBytes: 560 * 1024 * 1024 });
  assert.equal(r.truncated, true);
  assert.equal(r.originalBytes, 560 * 1024 * 1024);
  assert.ok(r.text.includes('560'), r.text.slice(0, 200));
  assert.ok(!r.text.includes('partial line'), 'the torn first line is dropped');
  assert.ok(r.text.includes('line B'));
});
