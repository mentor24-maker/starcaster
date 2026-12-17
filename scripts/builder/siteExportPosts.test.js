'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1111. A failed blog-post read used to look like "no more posts", so the
 * WordPress export downloaded with posts quietly missing. The supabase module
 * is replaced before the store loads, so no database is needed.
 */

const SUPABASE_PATH = require.resolve('../../lib/supabase');
const STORE_PATH = require.resolve('../../lib/blogPostsStore');
const EXPORT_PATH = require.resolve('../../routes/siteExport');
const SCOPE = { projectId: 'p1', userId: 'u1' };
const REFUSED = { ok: false, status: 503, error: 'Could not query the database for the schema cache.', raw: { code: 'PGRST002' } };

function post(i) { return { id: `post-${String(i).padStart(4, '0')}`, title: `Post ${i}`, slug: `post-${i}`, status: 'published', project_id: 'p1' }; }

// `deleteBeforeBatch2` removes post 5 once the first batch has been served, as
// a deletion mid-export would; the count then reflects the removal.
function load({ total, repeat = false, failOffset = null, countFails = false, countSays = total, serve = total, deleteBeforeBatch2 = false, deleteAfterLast = false }) {
  let batches = 0;
  const live = () => {
    const ids = [];
    for (let i = 0; i < serve; i += 1) ids.push(i);
    return ids.filter((i) => !(deleteBeforeBatch2 && batches >= 1 && i === 5));
  };
  require.cache[SUPABASE_PATH] = {
    id: SUPABASE_PATH, filename: SUPABASE_PATH, loaded: true,
    exports: {
      isConfigured: () => true,
      tableConfig: () => ({ blogPosts: 'blog_posts', blogPostCategories: 'blog_post_categories' }),
      sbQuery: async ({ table, query = '', headers = {} }) => {
        if (table !== 'blog_posts') return { ok: true, status: 200, data: [] };
        if (headers.Prefer === 'count=exact') {
          if (countFails) return REFUSED;
          return { ok: true, status: 200, data: [], count: deleteAfterLast ? countSays - 1 : (deleteBeforeBatch2 ? live().length : countSays) };
        }
        const limit = Number((/limit=(\d+)/.exec(query) || [])[1] || 20);
        const gt = (/id=gt\.([^&]+)/.exec(query) || [])[1];
        const offset = Number((/offset=(\d+)/.exec(query) || [])[1] || 0);
        if (failOffset !== null) {
          const served = gt ? Number(decodeURIComponent(gt).slice(5)) + 1 : 0;
          if (served >= failOffset) return REFUSED;
        }
        let ids = live();
        if (gt) ids = ids.filter((i) => `post-${String(i).padStart(4, '0')}` > decodeURIComponent(gt));
        else ids = ids.slice(offset);
        const rows = ids.slice(0, limit).map(post);
        if (query.includes('select=*')) batches += 1; // only post reads, not probes
        if (repeat && batches >= 2 && rows.length) rows[0] = post(0);
        return { ok: true, status: 200, data: rows };
      },
    },
  };
  delete require.cache[STORE_PATH];
  delete require.cache[EXPORT_PATH];
  return require(EXPORT_PATH);
}

test('every post is exported when all reads succeed', async () => {
  const { listAllPosts } = load({ total: 150 });
  const res = await listAllPosts(SCOPE);
  assert.equal(res.ok, true);
  assert.equal(res.posts.length, 150);
});

test('the second batch failing refuses the export instead of giving a short list', async () => {
  const { listAllPosts } = load({ total: 150, failOffset: 100 });
  const res = await listAllPosts(SCOPE);
  assert.equal(res.ok, false);
  assert.match(res.error, /Could not read all the blog posts/);
});

test('the first batch failing refuses the export', async () => {
  const { listAllPosts } = load({ total: 5, failOffset: 0 });
  assert.equal((await listAllPosts(SCOPE)).ok, false);
});

test('a post count that disagrees with the posts read refuses the export', async () => {
  // The database counts 140 but only 100 rows come back.
  const { listAllPosts } = load({ total: 140, serve: 100 });
  const res = await listAllPosts(SCOPE);
  assert.equal(res.ok, false);
  assert.match(res.error, /Only 100 of 140/);
});

test('a post repeated in a later batch refuses the export even when the row count matches', async () => {
  const { listAllPosts } = load({ total: 151, repeat: true });
  const res = await listAllPosts(SCOPE);
  assert.equal(res.ok, false);
  assert.match(res.error, /Only 150 of 151|changed while/);
});

test('a post deleted between batches never makes a different post go missing', async () => {
  const { listAllPosts } = load({ total: 150, deleteBeforeBatch2: true });
  const res = await listAllPosts(SCOPE);
  // Either refused, or every live post is present - never a quiet gap.
  if (res.ok) {
    const ids = new Set(res.posts.map((p) => p.id));
    for (let i = 0; i < 150; i += 1) {
      if (i === 5) continue;
      assert.ok(ids.has(`post-${String(i).padStart(4, '0')}`), `post ${i} is missing`);
    }
  } else {
    assert.match(res.error, /changed while the export ran/);
  }
});

test('a post deleted after it was read says the posts changed, not "Only X of Y"', async () => {
  const { listAllPosts } = load({ total: 150, deleteAfterLast: true });
  const res = await listAllPosts(SCOPE);
  assert.equal(res.ok, false);
  assert.match(res.error, /changed while the export ran/);
  assert.doesNotMatch(res.error, /Only/);
});

test('a failed count refuses the export', async () => {
  const { listAllPosts } = load({ total: 3, countFails: true });
  assert.equal((await listAllPosts(SCOPE)).ok, false);
});

test('listPosts still answers [] on a refusal for its older callers', async () => {
  load({ total: 5, failOffset: 0 });
  const { listPosts } = require(STORE_PATH);
  assert.deepEqual(await listPosts({ page: 1, limit: 100 }, SCOPE), []);
});
