'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * SC-1024 (landmine 15). Saving a blog post's categories ignored the result of
 * the join-table DELETE and POST: a refused insert after the delete left the
 * post with no categories while the editor was told "saved", and createPost
 * returned the ids it was sent rather than the ids the database holds.
 *
 * The supabase module is replaced before the store loads, so no database is
 * needed. The fake keeps a join table so read-backs are real.
 */

const SUPABASE_PATH = require.resolve('../../lib/supabase');
const STORE_PATH = require.resolve('../../lib/blogPostsStore');
const JOIN_FILE = path.join(__dirname, '..', '..', 'data', 'blog_post_categories.json');

const REFUSED = { ok: false, status: 500, error: 'permission denied for table blog_post_categories', raw: { code: '42501' } };

function loadStore({ refuse = () => false, store: initial = [], truncate = null, configured = true } = {}) {
  const join = initial.map((r) => ({ ...r }));
  const calls = [];
  const posts = [];
  require.cache[SUPABASE_PATH] = {
    id: SUPABASE_PATH, filename: SUPABASE_PATH, loaded: true,
    exports: {
      isConfigured: () => configured,
      tableConfig: () => ({ blogPosts: 'blog_posts', blogPostCategories: 'blog_post_categories' }),
      sbQuery: async (req) => {
        calls.push(req);
        const method = req.method || 'GET';
        if (req.table === 'blog_post_categories') {
          if (refuse(req, calls)) return REFUSED;
          if (method === 'DELETE') {
            const id = decodeURIComponent(req.query.match(/post_id=eq\.([^&]+)/)[1]);
            for (let i = join.length - 1; i >= 0; i--) if (join[i].post_id === id) join.splice(i, 1);
            return { ok: true, status: 204, data: null };
          }
          if (method === 'POST') {
            const rows = truncate ? req.body.slice(0, truncate) : req.body;
            join.push(...rows.map((r) => ({ ...r })));
            return { ok: true, status: 201, data: null };
          }
          const id = decodeURIComponent((req.query.match(/post_id=eq\.([^&]+)/) || [])[1] || '');
          return { ok: true, status: 200, data: join.filter((r) => r.post_id === id).map((r) => ({ category_id: r.category_id })) };
        }
        // blog_posts
        if (method === 'POST') {
          const row = { ...req.body[0] };
          posts.push(row);
          return { ok: true, status: 201, data: [row] };
        }
        if (method === 'PATCH') return { ok: true, status: 200, data: [{ ...(posts[0] || { id: 'bpost1', title: 'T' }), id: 'bpost1' }] };
        const row = posts[0] || { id: 'bpost1', title: 'T', slug: 't', status: 'draft', project_id: 'p1' };
        return { ok: true, status: 200, data: [row] };
      },
    },
  };
  delete require.cache[STORE_PATH];
  return { store: require(STORE_PATH), calls, join };
}

function joinFile() {
  return fs.existsSync(JOIN_FILE) ? fs.readFileSync(JOIN_FILE, 'utf8') : '';
}

const SCOPE = { projectId: 'p1', userId: 'u1' };
const OPT = { reportRefusal: true, unread: true };
const isSaveError = (re) => (e) => e.name === 'BlogSaveError' && re.test(e.message);

test('create: a refused category insert says the post WAS created, and writes no file', async () => {
  const before = joinFile();
  const { store } = loadStore({ refuse: (req) => req.method === 'POST' });
  await assert.rejects(
    store.createPost({ title: 'Hello', categoryIds: ['c1'] }, SCOPE, OPT),
    isSaveError(/post was created, but its categories could not be saved/)
  );
  assert.equal(joinFile(), before);
});

test('create: categoryIds come from a read-back, not from the input', async () => {
  const { store } = loadStore({ truncate: 1 });
  const post = await store.createPost({ title: 'Hello', categoryIds: ['c1', 'c2', 'c3'] }, SCOPE, OPT);
  assert.deepEqual(post.categoryIds, ['c1']);
});

test('update: a refused DELETE throws and leaves the existing categories alone', async () => {
  const { store, join } = loadStore({
    store: [{ post_id: 'bpost1', category_id: 'old' }],
    refuse: (req) => req.method === 'DELETE',
  });
  await assert.rejects(store.updatePost('bpost1', { categoryIds: ['new'] }, SCOPE, OPT), isSaveError(/left as they were/));
  assert.deepEqual(join.map((r) => r.category_id), ['old']);
});

test('update: a refused POST after the DELETE puts the previous categories back', async () => {
  let posts = 0;
  const { store, join } = loadStore({
    store: [{ post_id: 'bpost1', category_id: 'old' }],
    // refuse only the first insert (the new ids); the restore goes through
    refuse: (req) => req.method === 'POST' && (posts += 1) === 1,
  });
  await assert.rejects(store.updatePost('bpost1', { categoryIds: ['new'] }, SCOPE, OPT), isSaveError(/earlier categories were put back/));
  assert.deepEqual(join.map((r) => r.category_id), ['old']);
});

test('update: if the restore is refused too, the message says the post has no categories', async () => {
  const { store, join } = loadStore({
    store: [{ post_id: 'bpost1', category_id: 'old' }],
    refuse: (req) => req.method === 'POST',
  });
  await assert.rejects(store.updatePost('bpost1', { categoryIds: ['new'] }, SCOPE, OPT), isSaveError(/now has no categories/));
  assert.deepEqual(join, []);
});

test('update with no categoryIds makes no category write at all', async () => {
  const { store, calls } = loadStore({ store: [{ post_id: 'bpost1', category_id: 'old' }] });
  await store.updatePost('bpost1', { title: 'New title' }, SCOPE, OPT);
  assert.equal(calls.filter((c) => c.table === 'blog_post_categories' && ['DELETE', 'POST'].includes(c.method)).length, 0);
});

test('batch callers (no option) get no throw on a refused category write', async () => {
  const { store } = loadStore({ refuse: (req) => req.method === 'POST' });
  const post = await store.createPost({ title: 'Hello', categoryIds: ['c1'] }, SCOPE);
  assert.ok(post);
});

test('no database configured: categories still save to the local file as before', async () => {
  const before = joinFile();
  const { store } = loadStore({ configured: false });
  try {
    const post = await store.createPost({ title: 'Local only', categoryIds: ['c9'] }, SCOPE, OPT);
    assert.deepEqual(post.categoryIds, ['c9']);
  } finally {
    // put the local data files back as they were
    if (before) fs.writeFileSync(JOIN_FILE, before); else if (fs.existsSync(JOIN_FILE)) fs.writeFileSync(JOIN_FILE, '{"rows":[]}\n');
    const postsFile = path.join(__dirname, '..', '..', 'data', 'blog_posts.json');
    if (fs.existsSync(postsFile)) {
      const j = JSON.parse(fs.readFileSync(postsFile, 'utf8'));
      j.posts = (j.posts || []).filter((p) => p.title !== 'Local only');
      fs.writeFileSync(postsFile, JSON.stringify(j, null, 2));
    }
  }
});
