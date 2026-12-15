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

/** `git status --porcelain` output -> [{ code, path }]. */
function parsePorcelain(porcelain) {
  return String(porcelain || '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => ({ code: line.slice(0, 2), path: line.slice(3).trim() }));
}

/** The stop message, or '' when the checks left nothing behind. */
function describeLeftovers(porcelain) {
  const files = parsePorcelain(porcelain);
  if (!files.length) return '';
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

module.exports = { parsePorcelain, describeLeftovers };
