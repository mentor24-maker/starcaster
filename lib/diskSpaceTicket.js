'use strict';

/**
 * The "Mac Mini disk space" tracker ticket — what it says, when to rewrite it,
 * and when to text Dane (SC-989, slice 2 of SC-988).
 *
 * SC-988's disk keeper (scripts/disk_keeper.mjs) thins local snapshots so the
 * Mini stays above Reel Spinner's floor. When it ends below the floor anyway,
 * or cannot read the disk, somebody has to be told where they LOOK: the bus
 * reaches agent sessions, not Dane. So ONE ticket is rewritten in place, with
 * Dane assigned exactly while the disk is below the floor, and one "ALARM:" bus
 * line (which the tracker texts) goes out at most once per 6 hours.
 *
 * Pure functions only: the disk reads and the tracker writes are the script's.
 * A disk that could not be read says CANNOT TELL, never OK (DOCTRINE 3.11).
 */

const { mountainTime, assigneeChange } = require('./unappliedSql');

const TASK_NAME = 'Mac Mini disk space';
const GIB = 1024 * 1024 * 1024;
const ALARM_EVERY_MS = 6 * 60 * 60 * 1000;
const TICKET_REFRESH_MS = 60 * 60 * 1000;

const gb = (n) => (n / GIB).toFixed(1);

/**
 * Bytes from `du -sk` output, or null. A folder du could not read exits 1 with
 * EMPTY output, and Number('') is 0, so only text that starts with a number counts.
 */
function parseDuKb(stdout) {
  const m = /^\s*(\d+)\b/.exec(String(stdout || ''));
  return m ? Number(m[1]) * 1024 : null;
}

/** Size of a folder in bytes, or null when it could not be measured (missing, unreadable, timed out). */
function measureKb(target, run = require('node:child_process').spawnSync) {
  const r = run('du', ['-sk', target], { encoding: 'utf8', timeout: 60000 });
  return r.status === 0 ? parseDuKb(r.stdout) : null;
}

/** 'below' | 'ok' | 'cannot-tell' from one reading. */
function verdictOf({ freeBytes, floorBytes }) {
  if (typeof freeBytes !== 'number' || !Number.isFinite(freeBytes) || freeBytes < 0) return 'cannot-tell';
  if (typeof floorBytes !== 'number' || !Number.isFinite(floorBytes) || floorBytes < 0) return 'cannot-tell';
  return freeBytes >= floorBytes ? 'ok' : 'below';
}

/**
 * The doctor:node line: 'PASS' at or above floor + margin, 'WARN' between the
 * floor and that, 'FAIL' below the floor, 'CANNOT TELL' when unreadable.
 */
function diskState({ freeBytes, floorBytes, marginBytes = 20 * GIB }) {
  const v = verdictOf({ freeBytes, floorBytes });
  if (v === 'cannot-tell') return 'CANNOT TELL';
  if (v === 'below') return 'FAIL';
  return freeBytes >= floorBytes + marginBytes ? 'PASS' : 'WARN';
}

function waitingLine(waiting) {
  if (waiting === null || waiting === undefined) {
    return 'Recordings waiting in Reel Spinner: could not be counted (its queue could not be read).';
  }
  if (waiting === 0) return 'Recordings waiting in Reel Spinner: none.';
  return `Recordings waiting in Reel Spinner: ${waiting} (each one is refused until space is free).`;
}

function usageLines(usage) {
  if (!usage || !usage.length) return [];
  return [
    '## What is taking the space',
    '',
    ...usage.map((u) => {
      if (u.note) return `- ${u.label}: ${u.note}`;
      return typeof u.bytes === 'number' ? `- ${u.label}: ${gb(u.bytes)} GB` : `- ${u.label}: could not be measured`;
    }),
    '',
  ];
}

function footer() {
  return [
    '---',
    `The **${TASK_NAME}** ticket. Do not build this, do not close it, do not delete it.`,
    'It is rewritten in place by `npm run disk-keeper` on the Mini (SC-989), and Dane is assigned exactly while the '
      + 'Mini has less free space than Reel Spinner\'s floor. It clears itself on the next run that finds enough space.',
  ].join('\n');
}

/**
 * What the ticket says, from one reading.
 *   freeBytes / floorBytes — null freeBytes means the disk could not be read
 *   thinned   — plain words for what the keeper did this run ('' if nothing)
 *   usage     — [{ label, bytes|null }]
 *   waiting   — recordings waiting, or null when it could not be counted
 *   why       — why the reading failed, for cannot-tell
 * Returns { verdict, body, fingerprint, assign } (assign null = leave alone).
 */
function renderDiskTicket({
  freeBytes = null, floorBytes = null, thinned = '', usage = [], waiting = null,
  why = '', now = Date.now(), node = '',
} = {}) {
  const verdict = verdictOf({ freeBytes, floorBytes });
  const at = `Last checked ${mountainTime(now)}${node ? ` from ${node}` : ''}.`;
  const ran = thinned ? ['', `What the keeper did: ${thinned}`] : [];

  if (verdict === 'cannot-tell') {
    return {
      verdict,
      body: [
        `# ⚠️ CANNOT TELL — ${freeBytes === null && floorBytes !== null ? 'the Mini\'s free space' : floorBytes === null && freeBytes !== null ? 'Reel Spinner\'s floor setting' : 'the Mini\'s free space and the floor'} could not be read`,
        '',
        '**This is not "enough space".** Until it can be read, a full disk would not show here.',
        why ? `Why: ${why}` : '',
        at,
        '', waitingLine(waiting), ...ran, '', footer(),
      ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n'),
      fingerprint: 'cannot-tell',
      assign: null,
    };
  }

  if (verdict === 'ok') {
    return {
      verdict,
      body: [`# OK — ${gb(freeBytes)} GB free`, '',
        `Reel Spinner's floor is ${gb(floorBytes)} GB, so it is taking in recordings.`, at, ...ran, '', footer()].join('\n'),
      fingerprint: 'ok',
      assign: false,
    };
  }

  return {
    verdict,
    body: [
      `# Below the floor — ${gb(freeBytes)} GB free, Reel Spinner needs ${gb(floorBytes)} GB`,
      '',
      'Reel Spinner is refusing new recordings until the Mini has more free space, and the automatic cleaner could not free enough.',
      at,
      ...ran,
      '',
      waitingLine(waiting),
      '',
      ...usageLines(usage),
      footer(),
    ].join('\n'),
    fingerprint: 'below',
    assign: true,
  };
}

/** Should this run rewrite the ticket? Changed verdict/assignment, or once an hour. */
function ticketDue({ rendered, state = {}, now = Date.now(), everyMs = TICKET_REFRESH_MS }) {
  if (!state || !state.writtenAt) return true;
  if (state.fingerprint !== rendered.fingerprint) return true;
  if (rendered.assign !== null && state.assign !== rendered.assign) return true;
  const then = Date.parse(state.writtenAt);
  return !(Number.isFinite(then) && now - then < everyMs);
}

/** The first line of the bus post is "ALARM:", which is what the tracker texts. */
function renderAlarm({ freeBytes, floorBytes, waiting, ticketUrl = '', node = '', now = Date.now() }) {
  return [
    `ALARM: The Mac Mini is below Reel Spinner's disk floor: ${gb(freeBytes)} GB free, needs ${gb(floorBytes)} GB.`,
    ticketUrl || `The steps are on "${TASK_NAME}".`,
    waiting ? `${waiting} recording${waiting === 1 ? '' : 's'} waiting.` : '',
    `Checked from ${node || 'the Mini'} at ${mountainTime(now)}.`,
  ].filter(Boolean).join('\n');
}

/**
 * Decide the alarm. `state.alarmedAt` is when the last one went out.
 * Returns { post, next } where next is the alarmedAt to remember: set when a
 * post goes out, cleared when the disk recovers, kept otherwise. A cannot-tell
 * reading changes nothing (it is neither a recovery nor a new alarm).
 */
function planAlarm({ verdict, state = {}, now = Date.now(), everyMs = ALARM_EVERY_MS }) {
  const previous = (state && state.alarmedAt) || '';
  if (verdict === 'ok') return { post: false, next: '' };
  if (verdict !== 'below') return { post: false, next: previous };
  const then = Date.parse(previous);
  if (Number.isFinite(then) && now - then < everyMs) return { post: false, next: previous };
  return { post: true, next: new Date(now).toISOString() };
}

module.exports = {
  TASK_NAME, GIB, ALARM_EVERY_MS, diskState, TICKET_REFRESH_MS, verdictOf, renderDiskTicket, ticketDue,
  renderAlarm, planAlarm, assigneeChange, parseDuKb, measureKb,
};
