'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * SC-1022 (landmine 15). A blog post write the database refused used to be
 * written to data/blog_posts.json instead (read-only on Vercel, so it
 * vanished) and the route answered 201. A passing PGRST002 was also cached as
 * "table missing" for the life of the server.
 *
 * The supabase module is replaced before the store loads, so no database is
 * needed.
 */

const SUPABASE_PATH = require.resolve('../../lib/supabase');
const STORE_PATH = require.resolve('../../lib/blogPostsStore');
const POSTS_FILE = path.join(__dirname, '..', '..', 'data', 'blog_posts.json');

const PGRST002 = {
  ok: false, status: 503,
  error: 'Could not query the database for the schema cache. Retrying.',
  raw: { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' },
};

function loadStore(handler, { configured = true } = {}) {
  const calls = [];
  require.cache[SUPABASE_PATH] = {
    id: SUPABASE_PATH, filename: SUPABASE_PATH, loaded: true,
    exports: {
      isConfigured: () => configured,
      tableConfig: () => ({ blogPosts: 'blog_posts', blogPostCategories: 'blog_post_categories' }),
      sbQuery: async (req) => { calls.push(req); return handler(req); },
    },
  };
  delete require.cache[STORE_PATH];
  return { store: require(STORE_PATH), calls };
}

function fileSnapshot() {
  // A read creates an empty store file; absent and empty are the same thing here.
  const raw = fs.existsSync(POSTS_FILE) ? fs.readFileSync(POSTS_FILE, 'utf8') : '';
  return JSON.stringify(JSON.parse(raw || '{"posts":[]}'));
}

const NEW_POST = { title: 'Hello', status: 'draft' };
const SCOPE = { projectId: 'p1', userId: 'u1' };
const OPT = { reportRefusal: true, unread: true };

test('create answers a failure, not success, when the database says PGRST002, and writes no file', async () => {
  const before = fileSnapshot();
  const { store } = loadStore(() => PGRST002);
  await assert.rejects(store.createPost(NEW_POST, SCOPE, OPT), (e) => e.name === 'BlogSaveError' && e.status === 503);
  assert.equal(fileSnapshot(), before);
});

test('update and delete answer a failure on PGRST002, and write no file', async () => {
  const before = fileSnapshot();
  const { store } = loadStore(() => PGRST002);
  await assert.rejects(store.updatePost('bpost1', { title: 'x' }, SCOPE, OPT), (e) => e.name === 'BlogSaveError');
  await assert.rejects(store.deletePost('bpost1', SCOPE, OPT), (e) => e.name === 'BlogSaveError');
  assert.equal(fileSnapshot(), before);
});

test('batch callers (no option) still get null on a refusal, and still no file', async () => {
  const before = fileSnapshot();
  const { store } = loadStore(() => PGRST002);
  assert.equal(await store.createPost(NEW_POST, SCOPE), null);
  assert.equal(await store.updatePost('bpost1', { title: 'x' }, SCOPE, { unread: true }), null);
  assert.equal(await store.deletePost('bpost1', SCOPE), null);
  assert.equal(fileSnapshot(), before);
});

test('a passing PGRST002 on the probe is not remembered', async () => {
  let probes = 0;
  const { store } = loadStore((req) => {
    if (req.method === undefined || req.method === 'GET') probes += 1;
    return PGRST002;
  });
  await store.listPosts({}, SCOPE);
  await store.listPosts({}, SCOPE);
  assert.equal(probes >= 2 * 2, true, 'each call must ask the database again (probe + real query)');
});

test('a confirmed missing table answers 503 naming the SQL file, never the local file', async () => {
  const before = fileSnapshot();
  const { store } = loadStore(() => ({
    ok: false, status: 404, error: "Could not find the table 'public.blog_posts' in the schema cache",
    raw: { code: 'PGRST205' },
  }));
  await assert.rejects(store.createPost(NEW_POST, SCOPE, OPT), (e) => e.status === 503 && /blog_setup\.sql/.test(e.message));
  assert.equal(fileSnapshot(), before);
});

test('updating or deleting a post that is truly not there is still "not found" (null)', async () => {
  const { store } = loadStore((req) => {
    if (req.method === 'DELETE') return { ok: true, status: 200, data: [] };
    return { ok: true, status: 200, data: [] };
  });
  assert.equal(await store.updatePost('nope', { title: 'x' }, SCOPE, OPT), null);
  assert.equal(await store.deletePost('nope', SCOPE, OPT), null);
});

test('with Supabase not configured, local development still saves to the file', async () => {
  const before = fileSnapshot();
  try {
    const { store, calls } = loadStore(() => PGRST002, { configured: false });
    const created = await store.createPost({ title: 'Local only' }, SCOPE, OPT);
    assert.ok(created && created.id);
    assert.equal(calls.length, 0, 'no database call without Supabase configured');
  } finally {
    fs.writeFileSync(POSTS_FILE, before);
  }
});

test('the route turns a refusal into a non-2xx answer, not 404', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'routes', 'blog.js'), 'utf8');
  assert.equal((src.match(/reportRefusal: true/g) || []).length, 3, 'create, update and delete all ask to hear refusals');
  assert.match(src, /SAVE_FAILED/);
});
