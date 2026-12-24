#!/usr/bin/env node
'use strict';

/**
 * Every server file that opens a web address says which of three kinds it is:
 * the guard itself, a file that only talks to fixed provider hosts (the
 * ALLOWED list), or a file whose address can come from a user or a stored
 * record and is not guarded yet (the WAITING list). A file with a `fetch(` that
 * is on none of them fails.
 *
 * Why this is a gate: lib/safeFetchUrl.js refuses addresses that point inside
 * our own network (localhost, 10.x, the cloud metadata address, and so on).
 * Seven files use it; about fifty others call `fetch(` directly, and nothing
 * stopped the next one being written the same way. Opening an address a
 * visitor typed, without the guard, lets them make our server read things only
 * the server can reach.
 *
 * The judgement is made once, by reading each file, and recorded as the list
 * entry's one-line reason. This check does not trace where an address comes
 * from; it makes sure nobody adds a `fetch(` without that reading being done.
 *
 * It reads source, never data. Usage:
 *   node scripts/check_safe_fetch.cjs [--report] [--root <dir>]
 * (--root scans another tree; the tests use it so a planted file never lands
 * in the real lib/.)
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['lib', 'routes', 'api'];
// lib/builder-client runs in the visitor's browser, so its fetch( is the
// browser's own and never opens an address from our server.
// lib/site-import/dist is generated from lib/site-import/*.ts, which is scanned.
const SKIP_DIRS = new Set(['lib/site-import/dist', 'lib/builder-client']);
// Generated server bundles, skipped BY NAME (the same four check_ai_door.cjs
// skips); lib/builder also holds hand-written files that must stay scanned.
const SKIP_FILES = new Set([
  'lib/builder/template.js',
  'lib/builder/email-template.js',
  'lib/builder/template-frame.js',
  'lib/builder/email-render.js',
]);

/** The guard itself, and files whose every address is a fixed provider host. */
const ALLOWED = new Map([
  ['lib/safeFetchUrl.js', 'the guard itself: fetchPublic and checkPublicUrl'],
  ['lib/mailer.js', 'always api.resend.com/emails'],
  ['lib/vercelEnvAudit.js', 'always api.vercel.com'],
  ['lib/config.js', 'always api.vercel.com (reads the project env list)'],
  ['lib/webSearch.js', 'always api.search.brave.com and www.googleapis.com'],
  ['lib/googleDrive.js', 'always Google Drive: www.googleapis.com and its upload address'],
  ['lib/xClient.js', 'always api.x.com, upload.twitter.com and api.twitter.com'],
  ['lib/connections/adapters/x.js', 'always api.x.com (token, me and revoke addresses are constants)'],
  ['lib/redditClient.js', 'always www.reddit.com and oauth.reddit.com'],
  ['lib/redditPostReader.js', 'always www.reddit.com; the address is rebuilt from a parsed post id, never the pasted text'],
  ['lib/supabase.js', "the project's own Supabase URL, read from the server's environment, or from the saved setting (saved.url) when the environment value is a placeholder"],
  ['lib/googleCalendar.js', 'always Google: oauth2.googleapis.com, www.googleapis.com (userinfo and Calendar) and the revoke address; every address is a constant'],
  ['lib/anthropicBilling.js', 'always api.anthropic.com/v1/organizations (API_BASE is a constant)'],
  ['lib/browserDoorClient.js', "always the door keeper's address, BROWSER_DOOR_URL, read from the server's environment"],
  ['lib/trackerForward.js', "the ticket tracker's address, read from the server's environment or spirality.project.json"],
  ['lib/acquire/YoutubeCommentPost.js', 'always www.googleapis.com/youtube/v3'],
  ['lib/acquire/YoutubeCommentMiner.js', 'always www.googleapis.com/youtube/v3'],
  ['lib/acquire/YoutubeCommentsRun.js', 'always www.googleapis.com/youtube/v3'],
  ['lib/acquire/YoutubeCreatorsFindRun.js', 'always www.googleapis.com/youtube/v3'],
  ['lib/acquire/SubstackMinerRun.js', 'always https://<handle>.substack.com; the host is forced to substack.com before the fetch'],
  ['routes/observe.js', 'always www.googleapis.com (YouTube) and generativelanguage.googleapis.com (Gemini) key checks'],
  ['routes/bookingManage.js', "fetch( is inside a script string sent to the visitor's browser, calling our own /api path; the server opens nothing"],
]);

/**
 * Files whose address CAN come from a user or a stored record and is not
 * guarded yet. Each says where the address comes from. The list is meant to
 * shrink: moving a file onto fetchPublic / checkPublicUrl takes it off. The
 * check prints it on every run so it is not forgotten.
 */
const WAITING = new Map([
  ['lib/aiClient.js', "the AI door: built-in providers are fixed hosts, but an AI service added on Settings > APIs brings its own baseUrl (orderFromSettings, sent with that service's key), and readPage opens a page address a user supplied (it has its own address check, not the shared guard)"],
  ['lib/aiKeys.js', "the key checks for Anthropic, OpenAI and Gemini are fixed hosts, but the check for any other provider opens req.url built from that provider's stored baseUrl (an AI service added on Settings > APIs)"],
  ['lib/aiModelList.js', "Anthropic and Gemini are fixed hosts; any other provider lists models at its stored baseUrl, which an AI service added on Settings > APIs supplies (only https:// is required)"],
  ['lib/openclawSignIn.js', 'probeGateway opens the gateway address it is handed, a stored base_url setting'],
  ['lib/resendInbound.js', "download opens an attachment address taken from Resend's reply (its other call is always api.resend.com)"],
  ['lib/spiralityTracker.js', 'the tracker address is passed in as baseUrl; its caller routes/spirality.js passes the spiralityTrackerUrl setting, editable in the admin app'],
  ['lib/directAcquire.js', 'fetchPage opens page and sitemap addresses found on sites a user searched or entered; fetchJson uses a stored Bluesky service address'],
  ['lib/substackNotesDrafter.js', 'opens the Note or article address a user pasted'],
  ['lib/substackNotesContentWatch.js', 'opens feed addresses stored for each watched publication'],
  ['lib/siteImportTheme.js', "opens the captured-site address stored on an import record"],
  ['lib/bufferVideoStaging.js', "opens an asset's stored location when it starts with http"],
  ['lib/wpressExport.js', 'opens image addresses taken from page and post content'],
  ['lib/blueskyClient.js', 'uploadImageBlob opens an image address from the post; the link card opens the post link; the service address is a stored setting'],
  ['lib/blueskyThreadDiscovery.js', 'opens the Bluesky service address stored in the connection settings'],
  ['lib/metaClients.js', 'the Facebook, Instagram and Threads base address can come from a stored base_url setting'],
  ['lib/connections/adapters/facebookPage.js', 'the Graph base address (creds.baseUrl) can come from a stored setting'],
  ['lib/telegramClient.js', 'the Telegram base address (creds.baseUrl) comes from stored credentials'],
  ['lib/bufferClient.js', 'the Buffer base address comes from a stored base_url setting'],
  ['lib/credentialVerify.js', 'the Telegram and Supabase checks open the address typed into the credential form'],
  ['lib/vendor/fal.js', 'the status and response addresses are parsed from a stored job id, and the video address comes from the provider reply'],
  ['lib/openclawGateway.js', 'the gateway address is a stored base_url setting'],
  ['lib/openclawResponsesClient.js', 'the gateway address is a stored base_url setting'],
  ['lib/acquire/YoutubeMediaWorker.js', 'the worker address is an environment value or a stored base_url setting'],
  ['lib/acquire/YoutubeDetailsRun.js', 'opens video and channel addresses from a record, the transcript service base from a stored base_url, and caption addresses from the YouTube page'],
  ['lib/acquire/SubstackLinkResolve.js', 'opens a Substack link a user or a stored record supplied'],
  ['lib/acquire/SubstackRecommendationsRun.js', 'opens a publication address from a stored record'],
  ['lib/acquire/SubstackNotesReadRun.js', 'opens a Substack address built from a stored record'],
  ['routes/acquire.js', 'the OpenClaw gateway address is a stored base_url setting (the YouTube calls are fixed hosts)'],
  ['routes/engage.js', 'opens the image address of a post a user is publishing'],
  ['routes/assets.js', "opens an asset's stored location when it starts with http (the YouTube calls are fixed hosts)"],
  ['routes/spirality.js', 'the tracker address is the spiralityTrackerUrl setting, editable in the admin app'],
]);

function isCommentLine(text) {
  return /^\s*(?:\/\/|\/\*|\*)/.test(text);
}

const FETCH_CALL = /\bfetch\(/;

// This codebase's own way of writing a testable network call never says
// `fetch(`: `{ fetchImpl = fetch }`, `deps.fetchImpl || fetch`, `globalThis.fetch`.
// The name is then handed over as a value and called later as `fetchImpl(url)`.
// That is the same open, so it counts. Words inside strings and comments
// ("fetch first", "git fetch") do not, so strings and trailing comments are
// blanked out before the value test.
const STRING_LITERAL = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;
const FETCH_VALUE = /(?:^|[=(,:?{]|\|\||&&|\?\?|\breturn)\s*fetch\s*(?:[,;)}\]]|\|\||\?\?|$)|\b(?:globalThis|global|window)\.fetch\b(?!\s*\()/;

function usesFetch(text) {
  if (isCommentLine(text)) return false;
  if (FETCH_CALL.test(text)) return true;
  const code = text.replace(STRING_LITERAL, "''").replace(/\/\/.*$/, '');
  return FETCH_VALUE.test(code);
}

function walk(dir, root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(rel)) walk(full, root, out);
    } else if (SKIP_FILES.has(rel)) {
      continue;
    } else if (/\.(?:c|m)?[jt]s$/.test(entry.name) && !/\.test\.[cm]?[jt]s$/.test(entry.name)) {
      out.push({ full, rel });
    }
  }
  return out;
}

/** Every non-comment line that calls fetch( or hands fetch on as a value, by file: Map<rel, number[]>. */
function findFetchCalls(root = ROOT) {
  const calls = new Map();
  for (const dir of SCAN_DIRS) {
    const abs = path.join(root, dir);
    if (!fs.existsSync(abs)) continue;
    for (const { full, rel } of walk(abs, root)) {
      const lines = fs.readFileSync(full, 'utf8').split('\n');
      lines.forEach((text, index) => {
        if (!usesFetch(text)) return;
        if (!calls.has(rel)) calls.set(rel, []);
        calls.get(rel).push(index + 1);
      });
    }
  }
  return calls;
}

/**
 * The verdict, with the lists handed in so a test can use its own.
 * `unlisted`: [{ rel, line }]; `stale`: [{ rel, list, why }]; `empty`: [{ rel, list }].
 */
function check(root = ROOT, lists = { allowed: ALLOWED, waiting: WAITING }) {
  const calls = findFetchCalls(root);
  const { allowed, waiting } = lists;
  const unlisted = [];
  for (const [rel, lines] of calls) {
    if (!allowed.has(rel) && !waiting.has(rel)) unlisted.push({ rel, line: lines[0], count: lines.length });
  }
  const stale = [];
  const empty = [];
  for (const [name, map] of [['allow-list', allowed], ['waiting list', waiting]]) {
    for (const [rel, reason] of map) {
      if (!String(reason || '').trim()) empty.push({ rel, list: name });
      if (!fs.existsSync(path.join(root, rel))) stale.push({ rel, list: name, why: 'the file no longer exists' });
      else if (!calls.has(rel)) stale.push({ rel, list: name, why: 'the file no longer calls or hands on fetch' });
    }
  }
  if (allowed && waiting) {
    for (const rel of allowed.keys()) {
      if (waiting.has(rel)) empty.push({ rel, list: 'both lists (pick one)' });
    }
  }
  return { calls, unlisted, stale, empty };
}

function main(argv = process.argv.slice(2)) {
  const report = argv.includes('--report');
  const rootAt = argv.indexOf('--root');
  const root = rootAt === -1 ? ROOT : path.resolve(argv[rootAt + 1] || '');
  if (rootAt !== -1 && !(argv[rootAt + 1] && fs.existsSync(root))) {
    console.error(`Safe fetch: cannot read --root ${argv[rootAt + 1] || '(missing)'}`);
    return 2;
  }
  const { calls, unlisted, stale, empty } = check(root);
  if (!unlisted.length && !stale.length && !empty.length) {
    console.log(`Safe fetch: every fetch( is guarded, allowed or waiting. ${calls.size} file(s) read with a fetch( call, ${ALLOWED.size} on the allow-list, ${WAITING.size} on the waiting list.`);
    if (report) for (const [rel, why] of ALLOWED) console.log(`  allowed  ${rel}  (${why})`);
    for (const [rel, why] of WAITING) console.log(`  waiting  ${rel}  opens an unguarded address: ${why}`);
    return 0;
  }
  console.error('Safe fetch FAILED:\n');
  for (const f of unlisted) {
    console.error(`  ${f.rel}:${f.line}  opens an address with fetch and is not guarded or listed${f.count > 1 ? ` (${f.count} calls)` : ''}`);
  }
  for (const s of stale) console.error(`  ${s.rel}  is on the ${s.list} but ${s.why}: remove the entry`);
  for (const e of empty) console.error(`  ${e.rel}  has no reason on the ${e.list}`);
  if (unlisted.length) {
    console.error(`
Two ways to fix it:

  1. If the address can come from a user or a stored record, open it through
     lib/safeFetchUrl.js. It refuses addresses inside our own network:

         const { fetchPublic } = require('./safeFetchUrl');
         const res = await fetchPublic(url, { ... });

     (or checkPublicUrl(url) first, when you need your own fetch call).

  2. If every address in the file is built from a fixed provider host, add the
     file to ALLOWED in scripts/check_safe_fetch.cjs with one line naming that
     host. Read every fetch( call in it first: a host that comes from a setting
     or a record is not fixed.

Why: a server that opens whatever address a visitor typed can be made to read
things only the server can reach (docs/DOCTRINE.md, safe fetch).`);
  }
  return 1;
}

if (require.main === module) process.exit(main());

module.exports = { check, findFetchCalls, usesFetch, main, ALLOWED, WAITING, SKIP_FILES, SKIP_DIRS };
