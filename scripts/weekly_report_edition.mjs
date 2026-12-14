#!/usr/bin/env node
/**
 * Read a weekly report edition out of Google Drive, and put a finished page
 * back over it — for the build lane, which may not handle the Drive sign-in
 * itself (SC-1014).
 *
 *   npm run report:edition -- fetch --date 2026-12-13 --to /tmp/ed
 *   npm run report:edition -- put   --date 2026-12-13 --page /tmp/ed/2026-12-13.html
 *
 * Neither creates a file in Drive. Any failure posts ONE line to the bus naming
 * the date and the reason, and exits non-zero (1 = Drive failed, 2 = refused
 * before touching Drive). The Monday ticket says a failure leaves the ticket in
 * Rework, never Needs your input: there is nothing for Dane to decide.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { fetchEdition, replaceEditionPage } = require(path.join(REPO, 'lib/weeklyReportDrive.js'));
const { postBusMessage } = require(path.join(REPO, 'scripts/lib/clickup.cjs'));

function bus(message) {
  try { postBusMessage(`[CC-starcaster] ${message}`, { timeoutMs: 120000 }); }
  catch (err) { console.error(`(could not reach the bus either: ${err.message})`); }
}

function flag(args, name) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const date = flag(args, 'date');
  if (cmd === 'fetch') {
    const to = flag(args, 'to');
    const res = await fetchEdition({ date, dir: to ? path.resolve(to) : undefined });
    for (const f of res.saved) console.log(`saved ${f.path} (${f.bytes} bytes)`);
    if (!res.ok) {
      console.error(`report:edition fetch ${date || '(no date)'} failed: ${res.error}`);
      bus(`Weekly report ${date || '(no date)'}: could not fetch the edition from Drive — ${res.error}`);
      return 1;
    }
    return 0;
  }
  if (cmd === 'put') {
    const page = flag(args, 'page');
    const res = await replaceEditionPage({ date, pagePath: page ? path.resolve(page) : undefined });
    if (!res.ok) {
      console.error(`report:edition put ${date || '(no date)'} failed: ${res.error}`);
      if (res.refused) return 2; // refused before Drive was touched; nothing to tell the bus
      bus(`Weekly report ${date}: could not put the finished page into Drive — ${res.error}`);
      return 1;
    }
    console.log(`replaced ${date}.html in place (${res.page.bytes} bytes, read back): ${res.page.link}`);
    console.log(`replaced Google Doc ${date} in place (${res.doc.chars} characters, read back): ${res.doc.link}`);
    return 0;
  }
  console.error('usage: report:edition fetch --date YYYY-MM-DD --to <dir>\n       report:edition put --date YYYY-MM-DD --page <file.html>');
  return 2;
}

main().then((code) => process.exit(code), (err) => {
  console.error(`report:edition threw: ${err && err.message ? err.message : err}`);
  bus(`Weekly report edition command threw: ${err && err.message ? err.message : err}`);
  process.exit(1);
});
