'use strict';

/**
 * Runs the REAL scripts/backup_node.mjs and makes it fail at each of its exits
 * (clone, commit, push), then checks no staging folder survived (SC-953).
 *
 * Why this exists: on 12/1 the cleanup sat on the last line, every early exit
 * skipped it, and 58 leftover copies (34 GB) filled the Mini's disk. SC-949
 * moved the cleanup into one 'exit' handler, but nothing ran the script, so
 * moving it back would have kept every test green.
 *
 * Everything is private to each case: its own HOME, its own TMPDIR, and a local
 * git folder standing in for GitHub. No network, no token, and nothing under
 * the real home folder or the real temp folder.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '..', 'backup_node.mjs');
const { STAGING_PREFIX } = require('../../lib/nodeBackup.js');

function git(args, opts = {}) {
  const r = spawnSync('git', args, { encoding: 'utf8', env: { ...process.env, ...GIT_ID }, ...opts });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

const GIT_ID = {
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
};

/** A fresh sandbox: private HOME and TMPDIR, plus a bare repo as the "remote". */
function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'backup-exit-test-')));
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const remote = path.join(root, 'remote.git');
  fs.mkdirSync(home);
  fs.mkdirSync(tmp);
  fs.writeFileSync(path.join(home, '.alphire-node'), 'macbook-pro\n');
  git(['init', '--bare', '--quiet', '-b', 'main', remote]);
  // Seed one commit so the clone has a branch to follow.
  const seed = path.join(root, 'seed');
  git(['clone', '--quiet', remote, seed]);
  fs.writeFileSync(path.join(seed, 'README'), 'seed\n');
  git(['-C', seed, 'add', '.']);
  git(['-C', seed, 'commit', '--quiet', '-m', 'seed']);
  git(['-C', seed, 'push', '--quiet', 'origin', 'HEAD:main']);
  return { root, home, tmp, remote };
}

function runBackup(box, { args = [], env = {}, remote = box.remote } = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 120000,
    env: {
      PATH: process.env.PATH,
      HOME: box.home,
      TMPDIR: box.tmp,
      BACKUP_REMOTE: remote,
      BACKUP_NO_MACHINE_PROBES: '1',
      BACKUP_MIN_FREE_GB: '0.001',
      ...GIT_ID,
      ...env,
    },
  });
}

const leftovers = (box) => fs.readdirSync(box.tmp).filter((n) => n.startsWith(STAGING_PREFIX));
const describeRun = (r) => `exit ${r.status}\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}`;

function withSandbox(fn) {
  return async () => {
    const box = sandbox();
    try { await fn(box); } finally { fs.rmSync(box.root, { recursive: true, force: true }); }
  };
}

test('control: --local-only keeps its staging folder, so this test can see one',
  withSandbox((box) => {
    const r = runBackup(box, { args: ['--local-only'] });
    const found = leftovers(box);
    assert.equal(found.length, 1, `expected the kept staging folder\n${describeRun(r)}`);
    assert.ok(fs.existsSync(path.join(box.tmp, found[0], 'MANIFEST.md')), 'the kept folder holds the manifest');
  }));

test('a failed clone leaves no staging folder',
  withSandbox((box) => {
    const r = runBackup(box, { remote: path.join(box.root, 'does-not-exist.git') });
    assert.notEqual(r.status, 0, describeRun(r));
    assert.match(r.stdout, /COULD NOT REACH THE BACKUP REPO/, describeRun(r));
    assert.deepEqual(leftovers(box), [], `staging folder survived a failed clone\n${describeRun(r)}`);
  }));

test('a failed commit leaves no staging folder',
  withSandbox((box) => {
    // Hooks come from the template at clone time, so the script's own clone
    // gets a pre-commit hook that always refuses.
    const template = path.join(box.root, 'template');
    fs.mkdirSync(path.join(template, 'hooks'), { recursive: true });
    const hook = path.join(template, 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    fs.chmodSync(hook, 0o755);
    const r = runBackup(box, { env: { GIT_TEMPLATE_DIR: template } });
    assert.notEqual(r.status, 0, describeRun(r));
    assert.match(r.stdout, /the commit failed/, describeRun(r));
    assert.deepEqual(leftovers(box), [], `staging folder survived a failed commit\n${describeRun(r)}`);
  }));

test('a failed push leaves no staging folder',
  withSandbox((box) => {
    const hook = path.join(box.remote, 'hooks', 'pre-receive');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\necho "refused by test" >&2\nexit 1\n');
    fs.chmodSync(hook, 0o755);
    const r = runBackup(box);
    assert.notEqual(r.status, 0, describeRun(r));
    assert.match(r.stdout, /COULD NOT PUSH/, describeRun(r));
    assert.deepEqual(leftovers(box), [], `staging folder survived a failed push\n${describeRun(r)}`);
  }));
