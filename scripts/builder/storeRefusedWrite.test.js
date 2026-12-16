'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

/**
 * SC-1061. A store whose database write is refused must throw, never answer
 * with the caller's own input and never fall back to data/*.json (which Vercel
 * drops). Each store is loaded with a stubbed ./supabase whose every write
 * fails and whose probe either works or hiccups (PGRST002), then asked to save.
 */

const ROOT = path.join(__dirname, '..', '..');

function load(storeFile, { probeOk, writeError }) {
  const supabasePath = require.resolve(path.join(ROOT, 'lib', 'supabase.js'));
  const real = require(supabasePath);
  const calls = [];
  const stub = {
    ...real,
    isConfigured: () => true,
    sbQuery: async (req) => {
      calls.push(req);
      const writing = req.method && req.method !== 'GET';
      if (!writing) {
        return probeOk
          ? { ok: true, status: 200, data: [] }
          : { ok: false, status: 503, error: 'Could not query the database for the schema cache', raw: { code: 'PGRST002' } };
      }
      return { ok: false, status: 400, error: writeError, raw: { code: '23502' } };
    },
  };
  require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: stub };
  const storePath = require.resolve(path.join(ROOT, 'lib', storeFile));
  delete require.cache[storePath];
  const store = require(storePath);
  return { store, calls };
}

const SCOPE = { projectId: 'p1', userId: 'u1' };
const CASES = [
  ['eventsStore.js', (s) => s.createEvent({ title: 'Open day' }, SCOPE)],
  ['eventCategoriesStore.js', (s) => s.createEventCategory({ name: 'Clinics' }, SCOPE)],
  ['blogCategoriesStore.js', (s) => s.createCategory({ name: 'News' }, SCOPE)],
  ['promoteSocialStore.js', (s) => s.createPost({ text: 'hello', channel: 'x', scheduledFor: '2030-01-01T00:00:00Z' }, SCOPE)],
];

for (const [file, save] of CASES) {
  for (const probeOk of [true, false]) {
    test(`${file}: a refused insert throws (probe ${probeOk ? 'fine' : 'hiccup'})`, async () => {
      const { store } = load(file, { probeOk, writeError: 'null value in column "x" violates not-null constraint' });
      await assert.rejects(() => save(store), (err) => {
        assert.equal(err.name, 'StoreWriteError');
        assert.match(err.message, /not saved/);
        return true;
      });
    });
  }
}

test('a hiccup on the probe is not remembered as "no table"', async () => {
  const { store, calls } = load('eventsStore.js', { probeOk: false, writeError: 'boom' });
  await assert.rejects(() => store.createEvent({ title: 'a' }, SCOPE));
  const probesAfterFirst = calls.filter((c) => c.query === 'select=id&limit=1').length;
  // Second call must ask the database again (a new probe), not trust a cached verdict.
  await assert.rejects(() => store.createEvent({ title: 'b' }, SCOPE), { name: 'StoreWriteError' });
  const probesAfterSecond = calls.filter((c) => c.query === 'select=id&limit=1').length;
  assert.ok(probesAfterFirst >= 1, 'the probe was never issued, so this test proves nothing');
  assert.ok(probesAfterSecond > probesAfterFirst, 'second save never reached the database');
});

test('the build check passes on the tree and fails on a planted private matcher', () => {
  const ok = spawnSync('node', [path.join(ROOT, 'scripts', 'check_missing_table.cjs')], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const { problemsIn } = require(path.join(ROOT, 'scripts', 'check_missing_table.cjs'));
  assert.ok(problemsIn('lib/x.js', 'function isMissingTable(e){return /relation/.test(e)}').length);
  assert.ok(problemsIn('lib/x.js', "const { writeJsonAtomic } = r;\nwriteJsonAtomic(f, d);").length);
  assert.ok(problemsIn('lib/x.js', "  await sbQuery({\n    method: 'POST', table: t });").length);
  assert.equal(problemsIn('lib/x.js', "  // best-effort: log line\n  await sbQuery({\n    method: 'POST', table: t });").length, 0);
});

test('createPostResult answers an error, never throws, when the table is confirmed missing', async () => {
  const supabasePath = require.resolve(path.join(ROOT, 'lib', 'supabase.js'));
  const real = require(supabasePath);
  const stub = {
    ...real,
    isConfigured: () => true,
    sbQuery: async () => ({ ok: false, status: 404, error: 'Could not find the table', raw: { code: 'PGRST205' } }),
  };
  require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: stub };
  const storePath = require.resolve(path.join(ROOT, 'lib', 'promoteSocialStore.js'));
  delete require.cache[storePath];
  const store = require(storePath);
  const res = await store.createPostResult({ text: 'hi', channel: 'x' }, SCOPE);
  assert.equal(res.ok, false);
  assert.equal(res.status, 503);
});

test('publishStoredPost: a failed send with a refused failure-record still answers with the send\'s own error', async () => {
  const socialStore = require(path.join(ROOT, 'lib', 'promoteSocialStore.js'));
  const telegramClient = require(path.join(ROOT, 'lib', 'telegramClient.js'));
  const { StoreWriteError } = require(path.join(ROOT, 'lib', 'missingTable.js'));
  const origUpdate = socialStore.updatePost;
  const origSend = telegramClient.sendMessage;
  const writes = [];
  socialStore.updatePost = async (id, patch) => {
    writes.push(patch.status);
    if (patch.status === 'failed') throw new StoreWriteError('The post change was not saved: refused', 503);
    return { id, ...patch };
  };
  const origClaim = socialStore.claimPost;
  socialStore.claimPost = async (id, _from, patch) => ({ id, ...patch }); // SC-1066: the claim wins
  telegramClient.sendMessage = async () => ({ ok: false, status: 400, error: 'Telegram says the chat was not found' });
  try {
    const engagePath = require.resolve(path.join(ROOT, 'routes', 'engage.js'));
    delete require.cache[engagePath];
    const { publishStoredPost } = require(engagePath);
    const out = await publishStoredPost({ id: 'post1', channel: 'telegram', text: 'hi' }, { authUser: { id: 'u1', role: 'owner' } });
    assert.equal(out.ok, false);
    assert.match(out.error, /chat was not found/);
    assert.ok(writes.includes('failed'), 'the failure record was attempted');
  } finally {
    socialStore.updatePost = origUpdate;
    socialStore.claimPost = origClaim;
    telegramClient.sendMessage = origSend;
  }
});
