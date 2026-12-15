'use strict';

/**
 * A script's saved state must not share a file with a heartbeat (SC-1042).
 *
 * A beat is written to `<heartbeat folder>/<role>.json` (lib/nodeHeartbeat.js
 * beatFile). scripts/broken_links_check.mjs kept its own "last checked" state
 * in `broken-links-check.json` in that folder, and its role is
 * `broken-links-check`. So it wrote its state, wrote its beat over it, and the
 * next wake found no `checkedAt`: a check meant to run once a week ran every
 * ten minutes, 26,187 full reads of client pages from production in three
 * weeks, with every run logging a clean success.
 *
 * This holds the class, not that one file: any script that names a file in the
 * heartbeat folder, against every role that can beat.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const heartbeat = require('../../lib/nodeHeartbeat.js');
const roles = require('../../lib/nodeRoles.js');

const ROOT = path.resolve(__dirname, '..', '..');

/** Source with comment lines dropped, so a rule quoted in a comment is not read as code. */
function code(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');
}

/** Every file name a source file joins onto heartbeatDir() as a plain string. */
function stateFileNames(source) {
  const names = [];
  const re = /heartbeatDir\(\)\s*,\s*(['"`])([^'"`]+)\1/g;
  let m;
  while ((m = re.exec(source))) names.push(m[2]);
  return names;
}

const sources = execFileSync('git', ['ls-files', 'scripts', 'lib', 'workers'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(js|mjs|cjs)$/.test(f) && !/\.test\.[cm]?js$/.test(f));

const found = [];
for (const file of sources) {
  for (const name of stateFileNames(code(file))) found.push({ file, name });
}

const beatFiles = new Map(Object.keys(roles.ROLES).map((role) => [path.basename(heartbeat.beatFile(role)), role]));

test('the scan sees the scripts it is meant to guard', () => {
  // A scan that matches nothing passes everything.
  assert.ok(found.length >= 5, `only ${found.length} state file name(s) found; the pattern has stopped matching`);
  const brokenLinks = found.filter((f) => f.file === 'scripts/broken_links_check.mjs');
  assert.equal(brokenLinks.length, 1, 'scripts/broken_links_check.mjs should name exactly one state file');
  assert.ok(beatFiles.has('broken-links-check.json'), 'broken-links-check should be a role that beats');
});

test('no script keeps its state in a file a heartbeat is written to', () => {
  const clashes = found
    .filter((f) => beatFiles.has(f.name))
    .map((f) => `${f.file} keeps state in ${f.name}, which is the beat file of the role "${beatFiles.get(f.name)}"`);
  assert.deepEqual(clashes, [], `${clashes.join('; ')}. The beat overwrites the state on every run. Give the state file another name.`);
});

test('a name quoted only in a comment is not read as code', () => {
  const src = [
    "// const STAMP = path.join(heartbeat.heartbeatDir(), 'commented.json');",
    " * path.join(heartbeat.heartbeatDir(), 'doc.json')",
    "const STAMP = path.join(heartbeat.heartbeatDir(), 'real.json');",
  ].join('\n').split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  assert.deepEqual(stateFileNames(src), ['real.json']);
});
