#!/usr/bin/env node
'use strict';

/**
 * npm run studio:retry-blocked [-- --stage S] [--subject ID] [--job N] [--apply]
 *
 * SC-935. A Studio job that hits something it cannot get past goes `blocked`
 * and keeps its reason. Until this command, the only way out was the one every
 * reason spelled out — "delete this blocked job" — which meant editing a live
 * program's work list by hand. So nobody did: the 106-minute Zoom recording of
 * 2026-11-01 had cut-marks job 193 block on a transcript that was redone
 * sixteen minutes later. A fresh job (206) then found its cuts, but 193 sat
 * blocked for three weeks, and read as the reason the recording had none.
 *
 * A blocked job whose work a NEWER job already finished is not retried: the
 * dry run says ALREADY DONE and names that job, and --apply marks it done
 * rather than running finished work a second time.
 *
 * WITHOUT --apply it lists every blocked job — stage, recording, reason, and
 * when it blocked — and writes nothing. The filters narrow the list.
 *
 * WITH --apply it puts the chosen jobs back on the queue through
 * `requeueBlocked` in workers/studio/queue.js, never by raw SQL. It refuses an
 * --apply that names no filter: some stages make a paid AI call per job, and
 * "retry everything that ever blocked" should be a decision, not a default.
 * Fix the reason first — a job retried with its cause still there just blocks
 * again, with the same reason, which is harmless but tells you nothing new.
 *
 * It refuses anywhere but the Studio worker's machine, and when the queue file
 * is not already there — the same refusal, from the same function, as the
 * backfill scripts, for the same reason.
 *
 * Exit 0 ran (whatever it found), 1 could not open the queue, 2 cannot tell
 * which machine this is / no queue file here / --apply with nothing chosen,
 * 3 another machine owns studio-worker (lib/nodeRoles.js).
 */

const fs = require('node:fs');
const path = require('node:path');

const { checkRole } = require('../lib/nodeRoles.js');
const { openQueue, STATES, finishedSiblings } = require('../workers/studio/queue.js');
const { resolveQueueFile, ROLE } = require('../workers/studio/daemon.js');
const { refuseHere } = require('./studio_backfill_transcripts.cjs');

function text(value) {
  return String(value == null ? '' : value).trim();
}

/** Parse the flags. Pure, so the refusal for a bare --apply is tested. */
function parseArgs(argv) {
  const opts = { apply: false, stage: '', subject: '', job: null, errors: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined || String(value).startsWith('--')) {
        opts.errors.push(`${arg} needs a value`);
        return '';
      }
      i += 1;
      return text(value);
    };
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--stage') opts.stage = next();
    else if (arg === '--subject') opts.subject = next();
    else if (arg === '--job') {
      const value = next();
      if (value && !/^\d+$/.test(value)) opts.errors.push(`--job takes a job number, not "${value}"`);
      else if (value) opts.job = Number(value);
    } else opts.errors.push(`unknown option ${arg}`);
  }
  if (opts.apply && !opts.stage && !opts.subject && opts.job === null) {
    opts.errors.push('--apply needs --stage, --subject or --job: say which blocked jobs to retry '
      + '(run without --apply first to see them)');
  }
  return opts;
}

/** The blocked jobs a run is about, oldest first. */
function chooseBlocked(queue, { stage = '', subject = '', job = null } = {}) {
  return queue.listJobs({ state: STATES.BLOCKED, stage: stage || null })
    .filter((j) => !subject || text(j.subjectId).toLowerCase() === subject.toLowerCase())
    .filter((j) => job === null || j.id === job);
}

/** Mountain time, the way the operator reads a clock. */
function mountain(ms) {
  if (!ms) return 'at an unrecorded time';
  return new Date(ms).toLocaleString('en-US', {
    timeZone: 'America/Denver', year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  });
}

/** The whole run against an open queue. Returns what it found and did. */
function runRetry(queue, opts) {
  const chosen = chooseBlocked(queue, opts);
  const results = [];
  if (opts.apply) {
    for (const job of chosen) results.push({ ...queue.requeueBlocked(job.id), before: job });
  }
  // Read BEFORE applying: once applied, the covered ones are `done` themselves.
  const covered = finishedSiblings(queue, chosen);
  return { apply: Boolean(opts.apply), chosen, covered, results, totalBlocked: queue.counts().blocked };
}

function describeJob(job) {
  return `job ${job.id} · ${job.stage} · ${job.subjectKind} ${job.subjectId} · blocked ${mountain(job.updatedAt)}\n`
    + `    reason: ${text(job.lastError) || 'no reason was recorded'}`;
}

function report(result, opts = {}) {
  const lines = [];
  const filtered = Boolean(opts.stage || opts.subject || opts.job !== null && opts.job !== undefined);
  if (!result.chosen.length) {
    lines.push(filtered
      ? `No blocked job matches (${result.totalBlocked} blocked in all). Run with no filter to see every one.`
      : 'No blocked jobs on this queue.');
    return lines.join('\n');
  }
  if (!result.apply) {
    lines.push(`${result.chosen.length} blocked job(s)${filtered ? ` matching (of ${result.totalBlocked} in all)` : ''}:`);
    const covered = result.covered || new Map();
    for (const job of result.chosen) {
      lines.push(`  ${describeJob(job)}`);
      if (covered.has(job.id)) {
        lines.push(`    ALREADY DONE: job ${covered.get(job.id)} did the same work after this one blocked. `
          + '--apply marks this one done; it does not run it again.');
      }
    }
    lines.push('Dry run — nothing was written. Fix the reason first, then add --apply with --stage, --subject '
      + 'or --job to put those back on the queue.');
    return lines.join('\n');
  }
  const counts = { requeued: 0, superseded: 0, other: 0 };
  for (const r of result.results) {
    if (r.outcome === 'requeued') {
      counts.requeued += 1;
      lines.push(`  RETRIED   ${describeJob(r.before)}`);
    } else if (r.outcome === 'superseded') {
      counts.superseded += 1;
      const why = r.doneJobId
        ? `job ${r.doneJobId} already finished the same work`
        : `job ${r.liveJobId} is already queued for the same work`;
      lines.push(`  NOT NEEDED job ${r.job.id} (${r.job.stage} · ${r.job.subjectId}): ${why}, `
        + 'so this one was marked done instead of run again.');
    } else {
      counts.other += 1;
      lines.push(`  SKIPPED   job ${r.job ? r.job.id : '?'}: ${r.outcome === 'missing' ? 'it is no longer on the queue' : `it is now ${r.job.state}, not blocked`}.`);
    }
  }
  lines.unshift(`Retried ${counts.requeued} · not needed ${counts.superseded} · skipped ${counts.other} `
    + `(of ${result.chosen.length} chosen):`);
  if (counts.requeued) lines.push('The Studio worker picks retried jobs up on its next pass.');
  return lines.join('\n');
}

function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseArgs(argv);
  if (opts.errors.length) {
    for (const e of opts.errors) console.error(`Refused: ${e}.`);
    return 2;
  }
  const queueFile = resolveQueueFile({}, env);
  const refused = refuseHere({ role: checkRole(ROLE), queueFile, queueExists: fs.existsSync(queueFile) });
  if (refused) {
    console.error(refused.message);
    return refused.code;
  }
  let queue;
  try {
    queue = openQueue(queueFile);
  } catch (err) {
    console.error(`The queue at ${queueFile} could not be opened: ${err.message}`);
    return 1;
  }
  try {
    console.log(`Queue: ${path.resolve(queueFile)}`);
    console.log(report(runRetry(queue, opts), opts));
    return 0;
  } finally {
    queue.close();
  }
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

module.exports = { parseArgs, chooseBlocked, runRetry, report, main };
