'use strict';

/**
 * Which machine is allowed to run which job — the whole answer, in one place.
 *
 * WHY THIS EXISTS (NODES Slice C, principle P3)
 * Slices A and B make this system able to run on more than one machine. That
 * is only an improvement if it is also SAFE to, and three of our jobs are not
 * safe to run twice at once. Each breaks differently:
 *
 *   bus-relay   — dedup correctness. Two machines can both read "this comment
 *                 has not been relayed yet" in the same minute and both post
 *                 it before either writes the marker back. The operator sees
 *                 his own message twice on the bus.
 *   db-refresh  — one shared physical budget. Six runs in a single day
 *                 exhausted Supabase's disk IO and took every client site
 *                 down for two and a half hours on 2026-08-17
 *                 (docs/DOCTRINE.md §1.5). It does not matter which machine
 *                 spent it; there is only one meter.
 *   loop-build  — claim races. Claiming a ticket is check-then-act (a GET, a
 *                 comparison, a PUT) because ClickUp has no compare-and-set.
 *                 That is sound with exactly one claimant and unsound with
 *                 two, so "exactly one claimant" has to be guaranteed
 *                 somewhere. It is guaranteed here.
 *
 * Until now all three were enforced by a person remembering a rule before
 * typing a command. That works right up until the day it doesn't, and the day
 * it doesn't is the day there are two machines.
 *
 * ONE IMPLEMENTATION, ON PURPOSE
 * Every exclusive job asks THIS module and nothing else. The same reasoning
 * put `db:use`, the admin banner and the dev-server guard behind
 * lib/environmentBanner.js: two copies of a safety rule are two rules, and
 * they disagree quietly. If you are adding a fourth exclusive job, add a row
 * to ROLES below and call `checkRole()` — do not write a second check.
 *
 * WHY THE TABLE LIVES IN THIS REPO
 * It was a real question (NODES §9 Q2) and the operator answered it on
 * 2026-08-22: the registry lives in starcaster, referenced from canon, rather
 * than in the vault. A guard that read the vault at runtime would couple two
 * repositories on the hot path of every ops command, which is exactly the
 * coupling the ecosystem work has avoided everywhere else. Canon describes
 * the arrangement; this file IS the arrangement.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * The file that names this machine. A short name, one line, nothing else:
 *
 *   echo mac-mini > ~/.alphire-node
 *
 * It is not in the repo and never will be — a committed file that names a
 * machine is correct on exactly one machine (NODES principle P1, Slice A).
 */
const IDENTITY_FILENAME = '.alphire-node';

/** A role that genuinely may run anywhere. Not a wildcard for "unsure". */
const ANY = 'any';

/**
 * The machines this system knows about. A name outside this list is not a
 * "different node", it is a machine that has not been told who it is — and
 * those two cases must never be treated the same way. See `checkRole()`.
 */
const KNOWN_NODES = ['macbook-pro', 'mac-mini'];

/**
 * THE REGISTRY — role -> the one machine that runs it.
 *
 * Ratified on the bus 2026-08-20 as the "review-first" cutover sequence: the
 * Mac Mini's first job is draining the review lane (the measured bottleneck),
 * and everything else moves over later, one row at a time.
 *
 * To hand a job to another machine, change its `owner` here and commit. That
 * is the entire cutover procedure, and it is deliberately a reviewable commit
 * rather than a setting someone can flip on one machine at 2am.
 *
 * "Always on" is not the only reason a job sits where it sits, so the Mini does
 * not automatically inherit every scheduled job. `db-refresh` stays on the
 * laptop ON PURPOSE: it spends production disk IO and wants a person nearby
 * when it does. What moves to the Mini is work that stalls when a lid closes.
 */
const ROLES = {
  'bus-relay': {
    owner: 'mac-mini',
    why: 'Two relays can both decide a comment is unrelayed and post it twice, so it '
      + 'stays on exactly one machine. That machine is the Mini because the Mini is '
      + 'awake: on 2026-08-23 Dane answered two tickets at 06:19 and both were still '
      + 'sitting in "Needs your input" nine hours later, one of them fully unblocked '
      + 'the whole time, because the relay lives where the lid closes. A build loop on '
      + 'a sleeping machine stops building; a RELAY on a sleeping machine stops the '
      + "operator's own instructions from being heard, which is worse — he has already "
      + 'spent the attention and reasonably believes the thing is moving.',
  },
  'db-refresh': {
    owner: 'macbook-pro',
    why: "Supabase disk IO is one budget for the whole company; spending it twice took every client site down on 2026-08-17.",
  },
  /*
   * BOTH LOOP LANES LIVE ON THE MINI. The reason has never been disputed: a
   * laptop closes, and a build loop on a sleeping machine is a queue that
   * stops moving overnight. They sat on the MacBook from 2026-09-20 to
   * 2026-10-03 (86bc3wn1v, 86bcca513, 86bccb60q) only because the Mini could
   * not sign in to Claude at all.
   *
   * That outage is worth keeping, because it has a shape that will recur: the
   * Mini's sign-in expired on 2026-09-18 and every pass exited in about a
   * second with "OAuth session expired and could not be refreshed" (278
   * consecutive failures by 09-20). Repairing it needed a shell on the
   * machine, and there was no route to one — Dane was travelling and the
   * Mini's Tailscale had gone offline on 2026-09-10. Powered on, on the
   * internet, running its other jobs, and unreachable.
   *
   * Then it failed TWICE MORE in the same place, which is the part to
   * remember. The sign-in was restored over ssh on 2026-10-02 and PR #747
   * moved both lanes home on that evidence — and the SCHEDULED passes went on
   * failing, because a launchd job runs in the desktop session and does not
   * read what an ssh shell wrote. PR #748 moved them straight back the same
   * night. So "an ssh shell can sign in" is not evidence that the lane works;
   * the only evidence is a scheduled pass in ~/loop-logs/loop-build.log that
   * read the queue.
   *
   * By that test they work: the last authentication failure on the Mini was
   * 2026-10-03 01:55:35 MDT, and every pass from 02:05 onward authenticates
   * and reads the queue. The cure was the one 86bccb60q prescribed — Dane
   * deleted the stale `Claude Code-credentials` login-keychain entry, so the
   * CLI stopped trying it and fell through to the credential the ssh sign-in
   * had written to ~/.claude/.credentials.json.
   *
   * ONE TRAP, worth the four lines, because this pass walked into it: that
   * keychain entry EXISTS AGAIN. Checked 2026-10-03 at 10:30am MDT it is
   * present, which reads exactly like "the fix was never done" — and it is
   * not the stale one. Its cdat/mdat print as `20261003114706Z` — the raw
   * value the command below shows, which is UTC — and that is 5:47am MDT on
   * 2026-10-03, three hours AFTER the lanes came back at 02:05am MDT. Both
   * forms are written out on purpose: the log you compare it against is in
   * Mountain time, so a reader holding only the `Z` value reads 11:47 and a
   * reader holding only the local one cannot match what the command printed.
   * So the CLI wrote itself a fresh valid entry once it had a good
   * credential. Presence proves nothing either way: ask
   * `security find-generic-password -s "Claude Code-credentials"` for the
   * DATE, convert it from UTC to Mountain time, and compare it against the
   * first passing run in the log.
   *
   * The claim race is why this is a COMMIT and not a setting: check-then-act
   * is sound with exactly one claimant and unsound with two. Both owners move
   * together, in one edit, or two machines claim the same tickets.
   */
  'loop-build': {
    owner: 'mac-mini',
    why: 'Claiming a ticket is check-then-act, which is only safe with a single claimant. '
      + 'The Mini owns it because the Mini is the machine that is awake: the laptop closes, '
      + 'and a build loop on a sleeping machine is a queue that stops moving overnight with '
      + 'nothing to show for it. It sat on the MacBook 2026-09-20 to 2026-10-03 (86bc3wn1v, '
      + '86bcca513, 86bccb60q) while the Mini could not sign in to Claude. It came home on the '
      + 'only evidence that counts for a scheduled job: its own passes authenticate and read the '
      + 'queue again from 2026-10-03 02:05 MDT, after Dane deleted the stale login-keychain '
      + 'entry. That entry is present again and is a FRESH one — read the comment above before '
      + 'concluding anything from its existence.',
  },

  'loop-review': {
    owner: 'mac-mini',
    why: 'Same claim race as loop-build. The Mini runs both loops (2026-08-22): it is the '
      + 'always-on machine, and review is the lane that backs up. Moved with loop-build both '
      + 'ways in 2026-09/10 — the two belong on one machine.',
  },

  'weekly-report': {
    owner: 'mac-mini',
    why: 'It uploads the week\'s edition to a shared Google Drive folder. Two machines '
      + 'holding the schedule would race to write the same three filenames there every '
      + 'week, and the duplicate is only visible after both have already written. The Mini '
      + 'owns it for the same reason it owns the relay: a Monday-morning job on a laptop '
      + 'that spent the weekend closed does not run at all, and a report nobody notices '
      + 'is missing is worse than no report.',
  },
  'channel-steward': {
    owner: 'mac-mini',
    why: 'One of the two Pulse pipelines. Scheduled pipelines double-post if two machines both '
      + 'hold the schedule, so it belongs to exactly one. THE MINI, since 2026-09-07 at Dane\'s '
      + 'request, for the reason the relay moved there: these are launchd StartInterval jobs, and '
      + 'on a LAPTOP they stop whenever the lid closes and resume on wake. Measured that day, '
      + 'channel-steward ran at 10:30 and not again until 12:17 — an hour and three-quarters dark '
      + 'with nothing reporting the gap. The move needed pulse PR #4 first: every path in that repo '
      + 'was written as /Users/mentor, and the Mini\'s home is /Users/daneofearth, so the '
      + 'schedules would have failed silently — launchd runs a job whose program does not exist and '
      + 'logs it where nobody looks. Its bin/install-launchd.sh now GENERATES each plist from the '
      + 'machine it runs on. '
      + 'NOTHING ENFORCES THIS ROW AT RUN TIME: pulse has no nodeRoles check of its own, so the '
      + 'guard against double-posting is that the schedule is installed on exactly one machine. It '
      + 'was uninstalled from the MacBook the same day, before being installed here, and '
      + '`bin/install-launchd.sh --status` is how you check.',
  },
  'librarian-sweep': {
    owner: 'mac-mini',
    why: 'The other Pulse pipeline, and it sits here for exactly the reasons channel-steward does — '
      + 'see that row for the cutover and for why nothing enforces this at run time. It is listed '
      + 'separately rather than folded in with it because the two run at wildly different cadences '
      + '(15 minutes against 24 hours), and one row could only carry one of them. That is not '
      + 'bookkeeping: the roll call sizes each role\'s overdue window from its own cadence, so a '
      + 'single shared row would have judged a daily job against a quarter-hourly one and reported '
      + 'it dead six times a day while it was perfectly healthy.',
  },
  'pipeline-pulse': {
    owner: 'mac-mini',
    why: 'Not the same thing as the two Pulse pipelines above, despite the name — this is `npm run pulse`, '
      + 'the read-only diagnostic over THIS pipeline, and mixing the two up is part of why nobody '
      + 'noticed it had never run (task 86bbqz7rg). Two machines both holding the schedule would '
      + 'both rewrite the same durable ticket and both post the same alarm, which is what this '
      + 'table exists to prevent. THE MINI, for a reason no other row has: check A1 reads the build '
      + "loop's own log at ~/loop-logs/loop-build.log, which exists only where the loops run — "
      + 'anywhere else that check is a permanent CANNOT TELL, which is exactly what a hand-run on '
      + 'the MacBook produced on 2026-08-31. The obvious objection is the heartbeat lesson: a '
      + 'watchdog on the machine it watches cannot see that machine switched off. That is true and '
      + 'it is answered rather than ignored — pipeline-pulse is a beat emitter '
      + '(lib/nodeHeartbeat.js), so a dead Mini shows up as a missing beat read by whichever '
      + 'machine is awake. Splitting the checks across two machines (A1 here, A2/B1 anywhere) '
      + 'was considered and rejected as more machinery than the difference is worth today.',
  },
  'disk-keeper': {
    owner: 'mac-mini',
    why: 'Thins the hourly local Time Machine snapshots on the Mini when free space nears Reel '
      + 'Spinner\'s 50 GB floor (scripts/disk_keeper.mjs, SC-988). It belongs to the machine whose '
      + 'disk it protects: tmutil acts on the local volume, so a copy on another machine would thin '
      + 'that machine\'s snapshots and leave the Mini filling. Measured 2026-12-11: three snapshots '
      + 'held 14.9 GiB, and the Mini was hand-cleared three times in one day.',
  },
  'studio-worker': {
    owner: 'mac-mini',
    why: 'The Studio pipeline\'s long-running daemon (workers/studio/daemon.js). It claims one job '
      + 'at a time from a LOCAL sqlite queue on the machine it runs on, so a second copy on another '
      + 'machine is not a spare — it is a second queue, holding different work, invisible to the '
      + 'first. Worse, the two failures that matter are both silent: the cache folder and every '
      + 'downloaded file live on one disk (~/Studio), so a daemon elsewhere re-downloads footage the '
      + 'first one already has and re-encodes proxies that already exist, while the disk-floor alarm '
      + 'on each machine reads a disk the other one is not filling. THE MINI, and for the same reason '
      + 'youtube-media sits there: this work is measured in hours of ffmpeg over multi-gigabyte files '
      + 'and needs a machine whose lid does not close. It is also why none of it can live on Vercel — '
      + 'see .vercelignore and npm run check:vercel-bundle.',
  },
  'site-import-worker': {
    owner: 'mac-mini',
    why: 'The Site Import worker (scripts/site_import_worker.mjs --drain, scheduled every five minutes by '
      + 'scripts/install_site_import_worker.sh). Until 2026-10-27 no machine owned it and nothing ran it: an '
      + 'import of alphire.agency sat queued for 14 days and wavecenter.com for 15, never claimed, because the '
      + 'worker only ran when somebody started it by hand (ticket 86bctakm0). One machine because two would '
      + 'each open a browser on the same site — the job claim is atomic, so they would not import one job '
      + 'twice, but two schedules are two places to keep signed in to Doppler\'s production config and two '
      + 'logs to read when one fails. THE MINI because a capture runs Playwright for up to fifteen minutes '
      + 'and then downloads every asset, and needs a machine whose lid does not close; and because it cannot '
      + 'run on Vercel at all (the 300-second function ceiling).',
  },
  'youtube-media': {
    owner: 'mac-mini',
    why: 'A long-running service, not a scheduled pass, and the two ways it breaks when it '
      + 'runs twice are both silent. Settings > APIs holds ONE worker URL, so a second copy '
      + 'is not a spare — it is a machine holding the same shared secret and the same Blob '
      + 'write token, downloading the same video again and uploading over the first copy\'s '
      + 'files, with nothing in the answer to a poll saying which one replied. The Mini owns '
      + 'it for a reason no other row has: the ADDRESS. YouTube blocks datacenter IPs — that '
      + 'is why this work cannot live on Vercel at all — and the Mini reaches YouTube over an '
      + 'ordinary home connection, which is the exact kind that is not blocked. Dane chose the '
      + 'Mini over a rented box on 2026-08-24 (ticket 86bbjve6b), knowing the trade: while the '
      + 'Mini is asleep or the house internet is down, downloads wait.',
  },
  'browser-door': {
    owner: 'mac-mini',
    why: 'The sign-in window\'s door keeper (workers/browser-door, scripts/install_browser_door.sh): it opens '
      + 'each project\'s own Chrome profile and relays a live picture of it to Starcaster. The profiles — and so '
      + 'every sign-in made through the window — live on ONE disk (~/.starcaster/browsers), and Dane\'s project '
      + 'attaches to the Chrome OpenClaw already runs, so it must sit beside the `openclaw` row below. A second '
      + 'copy elsewhere is not a spare: it would hold a second, empty set of profiles, and it could not take the '
      + 'same Funnel address anyway. The Mini for the ADDRESS, as with youtube-media: Google is far less likely to '
      + 'challenge a sign-in from a home connection (docs/LIVE_BROWSER_VIEW.md §1).',
  },
  'youtube-outreach-worker': {
    owner: 'mac-mini',
    why: 'The posting worker (workers/youtube-outreach/poster.js): it takes comments Dane approved and '
      + 'posts them through the OpenClaw browser, so it must run where that browser and its sign-in '
      + 'live — the `openclaw` row below, on this same machine, at 127.0.0.1. A second copy elsewhere '
      + 'is not a spare: it has no signed-in browser to post with, and if it had one, two workers '
      + 'reading one queue is how a comment goes out twice under a real name. The database guards each '
      + 'row (a comment moves out of `approved` once), but the account limits are counted per pass, so '
      + 'two workers could both decide there was room for one more today. One worker serves every '
      + 'site (Substack Notes adds an adapter to it, not a second worker).',
  },
  'media-intake': {
    owner: 'macbook-pro',
    why: 'Sends new Zoom recordings to the Studio Inbox (scripts/media_intake.mjs, ticket 86bcfgyxp). '
      + 'THE MACBOOK, and it can be no other machine: Zoom saves into the iCloud Drive of the Apple ID '
      + 'daneofearth@gmail.com, which only the MacBook is signed in to — the Mini is on dane@alphire.agency '
      + 'and cannot see the folder at all (measured 2026-10-08). The lid is not the usual problem here: '
      + 'the MacBook stays awake on its charger (a caffeinate job since 2026-09-21), and a pass it sleeps '
      + 'through loses nothing, because each pass looks at everything since the cutover. One machine '
      + 'because two would race on the ledger and upload the same recording twice.',
  },
  'substack-notes-search': {
    owner: 'mac-mini',
    why: 'The six-hourly Substack Notes search (scripts/install_substack_notes_search.sh, Outreach wizard '
      + '14/19): one keyword\'s Notes search through the OpenClaw browser, then Miner Suggest. It reads '
      + 'Substack through the `openclaw` row\'s signed-in browser, so it must sit on that same machine. A '
      + 'second copy elsewhere is not a spare: it has no signed-in browser, and if it had one, two '
      + 'machines searching on Dane\'s real account would double the pattern a site notices.',
  },
  'reddit-watch': {
    owner: 'mac-mini',
    why: 'The four-hourly Reddit watch (scripts/install_reddit_watch.sh, Outreach wizard 18/19): two '
      + 'subreddits\' new and rising posts a pass, read through the OpenClaw browser, kept when they match '
      + 'Dane\'s keywords or canon. Reddit refuses its public JSON to anything not signed in, so it must sit '
      + 'on the machine with the `openclaw` row\'s signed-in browser. A second copy elsewhere has no signed-in '
      + 'browser, and if it had one, two machines reading on Dane\'s real account would double the pattern.',
  },
  'broken-links-check': {
    owner: 'mac-mini',
    why: 'The weekly check for links on client sites that point at a deleted page '
      + '(scripts/broken_links_check.mjs, ticket 86bcxn69z). It rewrites ONE ClickUp ticket, "Broken links '
      + 'on client sites", and sets who is assigned to it; two machines doing that would each read the other\'s '
      + 'write as stale and flip the assignee back and forth. THE MINI because it rides the bus relay\'s '
      + 'ten-minute wake, which runs there, and because it reads production through the read-only connection '
      + 'and the local Supabase container that wake already uses for `sql:unapplied`.',
  },
  openclaw: {
    owner: 'mac-mini',
    why: 'The OpenClaw gateway and the browser it drives (scripts/install_openclaw.sh), signed in '
      + 'to YouTube as Dane of Earth. The sign-in lives in ONE browser profile on ONE disk '
      + '(~/.openclaw), so a second copy elsewhere is not a spare — it is a second, logged-out '
      + 'browser that fails every task it is handed. The Mini because of the ADDRESS, as with '
      + 'youtube-media: a home internet connection is far less likely to be flagged by Google than '
      + 'a datacenter one. Local-only by design — the gateway binds to 127.0.0.1 and nothing from '
      + 'the internet or the LAN can reach it; the Mini-side worker calls it, never Starcaster '
      + '(YouTube outreach epic, 2026-10-05). Its model order follows the AI switch on Settings › APIs '
      + 'through scripts/openclaw_switch_sync.mjs, which rides the relay\'s wake and acts only where this '
      + 'role lives, because it rewrites this machine\'s ~/.openclaw and restarts its gateway (SC-874).',
  },
};

/**
 * Reduce anything a machine or a person might write to a comparable short
 * name. `Danes-MacBook-Pro.local` and `mac mini` both become something this
 * module can match, and a trailing newline never costs an hour.
 */
function normalizeNodeName(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .toLowerCase()
    .replace(/\.local$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The path to the identity file, for messages and for tests. */
function identityFilePath(homedir) {
  return path.join(homedir || os.homedir(), IDENTITY_FILENAME);
}

/**
 * First meaningful line of the identity file, or null if there isn't one.
 * Blank lines and `#` comments are skipped so the file can explain itself.
 */
function readIdentityFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (_) {
    return null;
  }
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    return line;
  }
  return null;
}

/**
 * Who is this machine?
 *
 * The file wins over the hostname, always. A hostname is inferred, and it
 * changes the moment somebody renames a Mac in System Settings — at which
 * point every guard in this file would quietly stop recognising the machine.
 * The file is a statement; the hostname is a guess we accept when there is
 * no statement.
 *
 * Both `identityFile` and `hostname` can be supplied, which is how the tests
 * drive this without a real home folder.
 */
function thisNode({ identityFile, hostname, homedir } = {}) {
  const file = identityFile || identityFilePath(homedir);
  const declared = readIdentityFile(file);
  if (declared) {
    return { name: normalizeNodeName(declared), source: 'file', file, raw: declared };
  }
  const host = hostname === undefined ? os.hostname() : hostname;
  return { name: normalizeNodeName(host), source: 'hostname', file, raw: String(host || '') };
}

/** True if this system has heard of a machine by that name. */
function isKnownNode(name) {
  return KNOWN_NODES.includes(normalizeNodeName(name));
}

/**
 * Who owns a role, or null if the role is not in the registry at all.
 *
 * `roles` exists so the tests can drive this table's every branch — including
 * the `any` owner, which nothing in the real registry currently uses. An
 * untested branch is a branch that is broken the first time somebody needs it.
 */
function roleOwner(role, roles = ROLES) {
  const entry = roles[String(role || '').trim().toLowerCase()];
  return entry ? entry.owner : null;
}

/** Every role this machine is allowed to run, `any` roles included. */
function rolesOwnedBy(nodeName) {
  const name = normalizeNodeName(nodeName);
  return Object.keys(ROLES).filter((role) => {
    const owner = ROLES[role].owner;
    return owner === ANY || normalizeNodeName(owner) === name;
  });
}

/**
 * THE GUARD. Every exclusive job calls this before doing anything.
 *
 * It returns a verdict rather than exiting, because the right reaction is not
 * the same everywhere and each caller knows its own:
 *
 *   'owned'        run it.
 *   'other-node'   a NORMAL outcome, not an error — this job belongs to a
 *                  machine that is not this one. A background poller should
 *                  say so and exit 0; a command a person just typed should
 *                  refuse out loud, because they are standing there waiting.
 *   'unidentified' we do not know which machine this is, so we cannot know
 *                  whether it is the owner. This must NEVER be treated as
 *                  'other-node'. Silently skipping on an unrecognised machine
 *                  is how a relay stops relaying for a week without anyone
 *                  noticing — the failure has to be loud (DOCTRINE §3.11:
 *                  say what you could not check).
 *   'unknown-role' a caller asked about a role nobody registered. That is a
 *                  bug in the caller, and it fails loudly for the same reason.
 *
 * `message` is written for the operator, not for a log parser: it says what
 * happened, why, and what to type next.
 */
function checkRole(role, options = {}) {
  const key = String(role || '').trim().toLowerCase();
  const roles = options.roles || ROLES;
  const node = options.node || thisNode(options);
  const owner = roleOwner(key, roles);
  const base = { role: key, node, owner };

  if (!owner) {
    return {
      ...base,
      verdict: 'unknown-role',
      owned: false,
      message:
        `No machine is registered to run "${role}", so nothing may run it.\n` +
        `Known jobs: ${Object.keys(roles).join(', ')}.\n` +
        'Add it to the table in lib/nodeRoles.js if it is a real job.',
    };
  }

  if (owner === ANY) {
    return { ...base, verdict: 'owned', owned: true, message: `"${key}" may run on any machine.` };
  }

  if (!isKnownNode(node.name)) {
    const seen = node.name || '(nothing)';
    return {
      ...base,
      verdict: 'unidentified',
      owned: false,
      message:
        `This machine has not been told which node it is, so it cannot know whether it is allowed to run "${key}".\n` +
        `It called itself "${seen}" (from ${node.source === 'file' ? node.file : 'its hostname'}), which is not a machine this system knows.\n` +
        `Known machines: ${KNOWN_NODES.join(', ')}.\n` +
        `Fix it once, on this machine, and every job stops asking:\n` +
        `  echo ${KNOWN_NODES[0]} > ${node.file}      # or ${KNOWN_NODES.slice(1).join(', ')}`,
    };
  }

  if (normalizeNodeName(owner) === node.name) {
    return {
      ...base,
      verdict: 'owned',
      owned: true,
      message: `This machine (${node.name}) owns "${key}".`,
    };
  }

  return {
    ...base,
    verdict: 'other-node',
    owned: false,
    message:
      `"${key}" is owned by ${owner}. This machine is ${node.name}, so it did nothing.\n` +
      `Why only one machine: ${roles[key].why}\n` +
      `To move the job here, change its owner in lib/nodeRoles.js and commit.`,
  };
}

module.exports = {
  ANY,
  IDENTITY_FILENAME,
  KNOWN_NODES,
  ROLES,
  checkRole,
  identityFilePath,
  isKnownNode,
  normalizeNodeName,
  readIdentityFile,
  roleOwner,
  rolesOwnedBy,
  thisNode,
};
