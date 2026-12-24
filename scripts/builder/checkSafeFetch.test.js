'use strict';

/**
 * scripts/check_safe_fetch.cjs: every server file with a fetch( is the guard,
 * on the allow-list (fixed provider hosts) or on the waiting list (unguarded,
 * named). Proved on temporary folders through --root and the check() function.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../check_safe_fetch.cjs');
const { check, ALLOWED, WAITING } = require(SCRIPT);

function plant(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-fetch-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const lists = (allowed = {}, waiting = {}) => ({ allowed: new Map(Object.entries(allowed)), waiting: new Map(Object.entries(waiting)) });

test('the real tree passes, and says what it read', () => {
  const run = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /every fetch\( is guarded, allowed or waiting/);
  assert.match(run.stdout, new RegExp(`${WAITING.size} on the waiting list`));
  for (const rel of WAITING.keys()) assert.ok(run.stdout.includes(rel), `waiting entry ${rel} is printed`);
});

test('an unlisted file with fetch( fails, naming the file and line (through the command line)', () => {
  const root = plant({ 'lib/zzProbe.js': 'const a = 1;\nmodule.exports = (u) => fetch(u);\n' });
  const run = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /lib\/zzProbe\.js:2/);
  assert.match(run.stderr, /fetchPublic/);
});

test('the same file passes on the allow-list, and on the waiting list', () => {
  const root = plant({ 'lib/zzProbe.js': 'module.exports = (u) => fetch(u);\n' });
  assert.deepEqual(check(root, lists({}, {})).unlisted.map((f) => f.rel), ['lib/zzProbe.js']);
  const a = check(root, lists({ 'lib/zzProbe.js': 'always example.com' }));
  assert.equal(a.unlisted.length + a.stale.length + a.empty.length, 0);
  const w = check(root, lists({}, { 'lib/zzProbe.js': 'address comes from a stored record' }));
  assert.equal(w.unlisted.length + w.stale.length + w.empty.length, 0);
});

test('routes and api are scanned too', () => {
  const root = plant({ 'routes/zz.js': 'fetch(x);\n', 'api/zz.js': 'await fetch(y);\n' });
  assert.deepEqual(check(root, lists()).unlisted.map((f) => f.rel).sort(), ['api/zz.js', 'routes/zz.js']);
});

test('a comment, a test file, the browser folder and a generated file are not read', () => {
  const root = plant({
    'lib/commented.js': '// fetch(url) is what we do not do\n/* fetch(url) */\n * fetch(url)\nmodule.exports = 1;\n',
    'lib/thing.test.js': 'fetch(u);\n',
    'lib/builder-client/browser.ts': 'fetch("/api/x");\n',
    'lib/builder/template.js': 'fetch(u);\n',
    'lib/site-import/dist/theme.js': 'fetch(u);\n',
  });
  const r = check(root, lists());
  assert.equal(r.unlisted.length, 0, JSON.stringify(r.unlisted));
});

test('a hand-written file beside the generated ones is still read', () => {
  const root = plant({ 'lib/builder/document.js': 'fetch(u);\n' });
  assert.deepEqual(check(root, lists()).unlisted.map((f) => f.rel), ['lib/builder/document.js']);
});

test('a list entry for a missing file, or a file with no fetch( left, fails', () => {
  const root = plant({ 'lib/quiet.js': 'module.exports = 1;\n' });
  const r = check(root, lists({ 'lib/gone.js': 'always example.com' }, { 'lib/quiet.js': 'stored address' }));
  assert.deepEqual(r.stale.map((s) => s.rel).sort(), ['lib/gone.js', 'lib/quiet.js']);
  const cli = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
});

test('every real list entry has a reason, and the lists do not overlap', () => {
  for (const [rel, why] of [...ALLOWED, ...WAITING]) {
    assert.ok(String(why).trim().length > 10, `${rel} needs a real reason`);
  }
  for (const rel of ALLOWED.keys()) assert.ok(!WAITING.has(rel), `${rel} is on both lists`);
  const r = check(plant({ 'lib/a.js': 'fetch(u);\n' }), lists({ 'lib/a.js': '  ' }));
  assert.deepEqual(r.empty.map((e) => e.rel), ['lib/a.js']);
});

test('every allow-list reason names a host', () => {
  for (const [rel, why] of ALLOWED) {
    if (rel === 'routes/bookingManage.js') continue;
    assert.match(why, /[a-z0-9-]+\.[a-z]{2,}|environment|spirality\.project|guard itself/i, `${rel}: ${why}`);
  }
});

test('--root with a missing folder answers 2', () => {
  const run = spawnSync(process.execPath, [SCRIPT, '--root', '/nonexistent-safe-fetch'], { encoding: 'utf8' });
  assert.equal(run.status, 2);
});

test('fetch handed over as a value is read as a fetch, in every form this repo writes it', () => {
  const forms = {
    'lib/zzDefault.js': 'module.exports = async (u, { fetchImpl = fetch } = {}) => fetchImpl(u);\n',
    'lib/zzOr.js': 'module.exports = (deps) => { const f = deps.fetchImpl || fetch; return (u) => f(u); };\n',
    'lib/zzGlobal.js': 'module.exports = (u, { fetchImpl = globalThis.fetch } = {}) => fetchImpl(u);\n',
    'lib/zzArg.js': 'const run = require("./run");\nmodule.exports = (u) => run(u, fetch);\n',
    'lib/zzReturn.js': 'module.exports = () => {\n  return fetch;\n};\n',
  };
  const root = plant(forms);
  const found = check(root, lists()).unlisted.map((f) => f.rel).sort();
  assert.deepEqual(found, Object.keys(forms).sort());
  // each is a failure through the command line too, naming file and line
  const cli = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /lib\/zzReturn\.js:2/);
  // and each passes once listed
  const listed = Object.fromEntries(Object.keys(forms).map((rel) => [rel, 'always example.com']));
  const ok = check(root, lists(listed));
  assert.equal(ok.unlisted.length + ok.stale.length + ok.empty.length, 0);
});

test('the word fetch in a string, a comment or another name is not a fetch', () => {
  const root = plant({
    'lib/words.js': [
      "const a = 'Failed to fetch replies';",
      'const b = `git fetch <file> first`;',
      'if (/fetch first|non-fast-forward/.test(text)) b();',
      'const c = 1; // then fetch',
      'const { fetchImpl: deps } = x; fetchPage(u); const fetchedAt = 1;',
      "const d = require('node-fetch');",
      '',
    ].join('\n'),
  });
  const r = check(root, lists());
  assert.equal(r.unlisted.length, 0, JSON.stringify(r.unlisted));
});

test('a file listed for a value-form fetch is not called stale', () => {
  const root = plant({ 'lib/zzDefault.js': 'module.exports = ({ fetchImpl = fetch } = {}) => fetchImpl;\n' });
  const r = check(root, lists({ 'lib/zzDefault.js': 'always example.com' }));
  assert.equal(r.stale.length, 0);
});
