#!/usr/bin/env node
'use strict';

/**
 * One definition of "the database said the table is missing", and no store
 * that answers "saved" for a write the database refused.
 *
 * Why: about twenty stores each carried a private copy of a matcher that read
 * ANY error containing "does not exist", "relation" or "schema cache" as "no
 * such table", cached that verdict for the life of the server, and from then on
 * wrote to data/*.json (silently skipped on Vercel, landmine 6) while the route
 * answered 201. #1203 repaired the blog store; SC-1061 repaired events, event
 * categories, blog categories and scheduled social posts and added this check
 * so the copy cannot come back. lib/missingTable.js is the one matcher.
 *
 * It reads source, never data, and fails on, in lib/ and routes/:
 *   1. a file that defines its own missing-table matcher;
 *   2. a file that writes under data/ (writeJsonAtomic) without the gate
 *      requireNoDatabase / isLocalJsonFsWritable;
 *   3. a database write (POST, PATCH, PUT, DELETE through sbQuery) whose result
 *      is thrown away, unless the line or the one above carries
 *      `// best-effort: <why>`.
 *
 * Files not yet repaired are listed in PENDING with the reason; the list only
 * ever shrinks (a test fails if a listed file is already clean).
 *
 * Usage: node scripts/check_missing_table.cjs [--report] [--root <dir>]
 */

const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const ROOT = rootArg >= 0 ? path.resolve(argv[rootArg + 1]) : path.resolve(__dirname, '..');
const SCAN_DIRS = ['lib', 'routes'];
const SKIP = new Set(['lib/missingTable.js', 'lib/localDataFs.js']);

// Stores SC-1061 has not reached yet (the second slice): each still carries its
// own matcher or an unchecked write. Do not add to this list; fix the file.
const PENDING = new Set(JSON.parse(fs.readFileSync(path.join(__dirname, 'check_missing_table.pending.json'), 'utf8')));

function walk(dir, out) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'dist') walk(full, out); }
    else if (/\.(c|m)?js$/.test(e.name) && !/\.test\./.test(e.name)) out.push(full);
  }
  return out;
}

function problemsIn(rel, text) {
  const found = [];
  const lines = text.split('\n');
  if (/function\s+isMissingTable\w*\s*\(|(?:const|let)\s+isMissingTable\w*\s*=\s*(?:\(|async|function)/.test(text)) {
    found.push('defines its own missing-table matcher; use lib/missingTable.js');
  }
  if (/writeJsonAtomic\s*\(/.test(text) && !/requireNoDatabase\s*\(|isLocalJsonFsWritable/.test(text)) {
    found.push('writes under data/ without the no-database gate (requireNoDatabase)');
  }
  lines.forEach((line, i) => {
    if (!/^\s*await\s+sbQuery\s*\(/.test(line)) return;
    const call = lines.slice(i, i + 10).join(' ');
    const head = call.slice(0, call.indexOf(');') >= 0 ? call.indexOf(');') : call.length);
    if (!/method:\s*['"](?:POST|PATCH|PUT|DELETE)['"]/i.test(head)) return;
    const note = `${lines[i - 1] || ''} ${line}`;
    if (/best-effort:\s*\S/.test(note)) return;
    found.push(`line ${i + 1}: discards the result of a database write (use the result, or add // best-effort: <why>)`);
  });
  return found;
}

function scan() {
  const report = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(path.join(ROOT, dir), [])) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      if (SKIP.has(rel)) continue;
      const problems = problemsIn(rel, fs.readFileSync(file, 'utf8'));
      report.push({ rel, problems });
    }
  }
  return report;
}

if (require.main === module) {
  const report = scan();
  const failing = report.filter((r) => r.problems.length && !PENDING.has(r.rel));
  const stale = [...PENDING].filter((rel) => {
    const r = report.find((x) => x.rel === rel);
    return r && !r.problems.length;
  });
  if (argv.includes('--report')) {
    for (const r of report.filter((x) => x.problems.length)) console.log(`${PENDING.has(r.rel) ? 'pending' : 'FAIL   '} ${r.rel}: ${r.problems.join('; ')}`);
  }
  for (const r of failing) for (const p of r.problems) console.error(`check:missing-table: ${r.rel}: ${p}`);
  for (const rel of stale) console.error(`check:missing-table: ${rel} is clean now; remove it from scripts/check_missing_table.pending.json`);
  if (failing.length || stale.length) process.exit(1);
  console.log(`check:missing-table: ok (${report.length} files read, ${[...PENDING].length} still pending)`);
}

module.exports = { problemsIn, scan };
