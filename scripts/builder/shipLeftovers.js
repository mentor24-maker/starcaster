'use strict';

/**
 * What `npm run ship` says when its own checks leave files changed or new
 * (SC-1045).
 *
 * Ship used to commit whatever was lying in the folder after the checks, under
 * the title "Re-pin asset hashes from a clean build". That step dates from when
 * asset hashes were committed. They have not been since 2026-08-24: a clean
 * build must not modify any tracked file, so anything changed or new at that
 * point is by definition not a pin. On 2026-12-15 it was `data/blog_posts.json`,
 * an empty file a test leaves behind, and it reached main inside pull request
 * #1215 under that housekeeping title, after being removed by hand twice.
 *
 * So ship stops and names the files. It does not decide for the operator
 * whether a file belongs in the change.
 */

/**
 * The folder's changed and new files, read from git: [{ code, path }].
 *
 * Reads `git status --porcelain -z` ITSELF and never through ship's `git()`
 * helper, because that helper trims what it returns. A changed tracked file's
 * line starts with a space (" M lib/x.js"); trimmed, the first line loses it,
 * and cutting the two-letter code plus one space then cuts the first letter
 * off the file's name. The first version of this module did exactly that and
 * told the operator to run `git checkout -- ib/projectScope.js` (review of
 * #1218, 2026-12-15). `-z` also keeps names with spaces or quotes exact.
 */
function readLeftovers(cwd) {
  const { execFileSync } = require('node:child_process');
  const raw = execFileSync('git', ['status', '--porcelain', '-z'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return parseStatusZ(raw);
}

/**
 * `git status --porcelain -z` output -> [{ code, path }]. Each entry is
 * "XY <path>" ended by a NUL; a rename or copy is followed by one more entry
 * holding the old name, which is not a file in the folder and is skipped.
 * Must be given the output UNTRIMMED.
 */
function parseStatusZ(raw) {
  const entries = String(raw || '').split('\0');
  const files = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    files.push({ code, path: entry.slice(3) });
    if (/[RC]/.test(code)) i += 1;
  }
  return files;
}

/** The stop message for `files` ([{ code, path }]), or '' when the checks left nothing behind. */
function describeLeftovers(files) {
  if (!Array.isArray(files) || !files.length) return '';
  const lines = files.map((f) => `  ${f.code === '??' ? 'new     ' : 'changed '} ${f.path}`);
  const noun = files.length === 1 ? 'this file' : `these ${files.length} files`;
  return [
    `The checks passed, but running them left ${noun} changed or new:`,
    '',
    ...lines,
    '',
    'Nothing has been pushed. A test or a build step wrote them, not your change.',
    'Ship will not commit them for you: a file it sweeps in lands on main under a',
    'housekeeping title that nobody reads.',
    '',
    'If a file belongs in the change, commit it yourself. If it does not, remove it:',
    '  git checkout -- <file>     for a changed file',
    '  rm <file>                  for a new one',
    'Then run `npm run ship` again.',
  ].join('\n');
}

module.exports = { readLeftovers, parseStatusZ, describeLeftovers };
