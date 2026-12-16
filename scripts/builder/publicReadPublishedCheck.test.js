'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/**
 * SC-1063 — a visitor may only ever read PUBLISHED posts and events.
 *
 * `?by=SLUG` used to pass the public-route test (it lowercased) while the
 * handler compared exactly, so the read fell through to a by-id lookup that
 * skipped the published check. These drive the real handlers with stubbed
 * stores, so the test fails if either side reads `by` differently again.
 */

function stub(rel, exports) {
  const full = require.resolve(path.join('../../', rel));
  require.cache[full] = { id: full, filename: full, loaded: true, exports };
}

const POSTS = {
  d1: { id: 'd1', slug: 'secret', status: 'draft', projectId: 'p1' },
  pub1: { id: 'pub1', slug: 'open', status: 'published', projectId: 'p1' },
};
const EVENTS = {
  e1: { id: 'e1', slug: 'hidden', status: 'draft', projectId: 'p1' },
};
const bySlug = (table, slug) => Object.values(table).find((r) => r.slug === slug) || null;

stub('lib/blogPostsStore.js', {
  BlogSaveError: class extends Error {},
  listPosts: async () => [],
  getPost: async (id) => POSTS[id] || null,
  getPostBySlug: async (slug) => bySlug(POSTS, slug),
  createPost: async () => null, updatePost: async () => null, deletePost: async () => null,
});
stub('lib/blogPostRelationsStore.js', {
  listRelations: async () => [],
  listRelatedPostIds: async () => ['d1', 'pub1', 'gone'],
  relatePosts: async () => null, setRelatedPosts: async () => null, unrelatePosts: async () => null,
});
stub('lib/eventsStore.js', {
  listEvents: async () => [],
  getEvent: async (id) => EVENTS[id] || null,
  getEventBySlug: async (slug) => bySlug(EVENTS, slug),
  createEvent: async () => null, updateEvent: async () => null, deleteEvent: async () => null,
});
let adminSession = null;
stub('lib/projectAdminStore.js', { getAdminSession: async () => adminSession });

const blog = require('../../routes/blog');
const events = require('../../routes/events');
const { isBySlugParam } = require('../../lib/projectAdminApiAuth');

async function call(mod, url, { authUser } = {}) {
  const req = {
    url, method: 'GET', headers: { host: 'x.test' },
    projectContext: { project: { id: 'p1' } },
    authUser,
  };
  const res = { headers: {}, setHeader() {}, end(b) { this.body = JSON.parse(b); } };
  const u = new URL(url, 'http://x.test');
  await mod.handle(req, res, u.pathname, 'GET');
  return res;
}

test('one reading of ?by= — any case counts as by-slug', () => {
  assert.equal(isBySlugParam('slug'), true);
  assert.equal(isBySlugParam(' SLUG '), true);
  assert.equal(isBySlugParam('id'), false);
  assert.equal(isBySlugParam(null), false);
});

test('a visitor gets 404 for a draft post by its id with by=SLUG (the leak), and by=slug', async () => {
  for (const by of ['SLUG', 'slug', 'Slug']) {
    const res = await call(blog, `/api/blog/posts/d1?by=${by}`);
    assert.equal(res.statusCode, 404, `by=${by}`);
  }
});

test('a visitor still reads a published post via by=SLUG', async () => {
  const res = await call(blog, '/api/blog/posts/open?by=SLUG');
  assert.equal(res.statusCode, 200);
});

test('a visitor gets 404 for a draft event via by=SLUG', async () => {
  for (const by of ['SLUG', 'slug']) {
    const res = await call(events, `/api/events/e1?by=${by}`);
    assert.equal(res.statusCode, 404, `by=${by}`);
  }
});

test('related posts for a visitor lists published posts only', async () => {
  adminSession = null;
  const res = await call(blog, '/api/blog/relations?postId=pub1');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data, ['pub1']);
});

test("the project's own admin session still sees the whole related list", async () => {
  adminSession = { projectId: 'p1' };
  const res = await call(blog, '/api/blog/relations?postId=pub1');
  assert.deepEqual(res.body.data, ['d1', 'pub1', 'gone']);
  adminSession = null;
});
