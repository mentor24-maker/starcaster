'use strict';

const fs = require('fs');
const path = require('path');
const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured: isSupabaseConfigured } = require('./supabase');
const { writeJsonAtomic, ensureJsonFile } = require('./localDataFs');
const { resolveUniqueSlug } = require('./slugify');

const POSTS_FILE      = path.join(__dirname, '..', 'data', 'blog_posts.json');
const JOIN_FILE       = path.join(__dirname, '..', 'data', 'blog_post_categories.json');
const SUPPORT_CACHE   = new Map();

function t()    { return tableConfig().blogPosts; }
function tJoin(){ return tableConfig().blogPostCategories; }

function ensurePosts() { ensureJsonFile(POSTS_FILE, { posts: [] }, { mode: 0o600 }); }
function ensureJoin()  { ensureJsonFile(JOIN_FILE,  { rows: []  }, { mode: 0o600 }); }

function readPosts() {
  try {
    ensurePosts();
    const raw = JSON.parse(fs.readFileSync(POSTS_FILE, 'utf8'));
    if (!Array.isArray(raw?.posts)) return { posts: [] };
    return raw;
  } catch { return { posts: [] }; }
}

function writePosts(store) {
  ensurePosts();
  writeJsonAtomic(POSTS_FILE, store, { mode: 0o600 });
}

function readJoin() {
  try {
    ensureJoin();
    const raw = JSON.parse(fs.readFileSync(JOIN_FILE, 'utf8'));
    if (!Array.isArray(raw?.rows)) return { rows: [] };
    return raw;
  } catch { return { rows: [] }; }
}

function writeJoin(store) {
  ensureJoin();
  writeJsonAtomic(JOIN_FILE, store, { mode: 0o600 });
}

function safeText(v) { return String(v || '').trim(); }

function sanitize(input) {
  if (!input || typeof input !== 'object') return null;
  return {
    id:                   String(input.id || ''),
    projectId:            safeText(input.projectId || input.project_id),
    ownerUserId:          safeText(input.ownerUserId || input.owner_user_id),
    title:                String(input.title || ''),
    slug:                 String(input.slug || ''),
    status:               String(input.status || 'draft'),
    author:               String(input.author || ''),
    authorUserId:         safeText(input.authorUserId || input.author_user_id),
    featuredImageUrl:     String(input.featuredImageUrl || input.featured_image_url || ''),
    featuredImageAssetId: safeText(input.featuredImageAssetId || input.featured_image_asset_id),
    excerpt:              String(input.excerpt || ''),
    body:                 String(input.body || ''),
    seoTitle:             String(input.seoTitle || input.seo_title || ''),
    seoDescription:       String(input.seoDescription || input.seo_description || ''),
    tags:                 Array.isArray(input.tags) ? input.tags.map(String) : (safeText(input.tags) ? safeText(input.tags).split(',').map((t) => t.trim()).filter(Boolean) : []),
    readingTimeMinutes:   input.readingTimeMinutes != null ? Number(input.readingTimeMinutes) : (input.reading_time_minutes != null ? Number(input.reading_time_minutes) : null),
    publishedAt:          input.publishedAt || input.published_at || null,
    categoryIds:          Array.isArray(input.categoryIds) ? input.categoryIds : [],
    createdAt:            String(input.createdAt || input.created_at || ''),
    updatedAt:            String(input.updatedAt || input.updated_at || ''),
  };
}

function toRow(p) {
  return {
    id:                    p.id,
    project_id:            p.projectId,
    owner_user_id:         p.ownerUserId || null,
    title:                 p.title,
    slug:                  p.slug,
    status:                p.status,
    author:                p.author,
    author_user_id:        p.authorUserId || null,
    featured_image_url:    p.featuredImageUrl,
    featured_image_asset_id: p.featuredImageAssetId || null,
    excerpt:               p.excerpt,
    body:                  p.body,
    seo_title:             p.seoTitle,
    seo_description:       p.seoDescription,
    tags:                  p.tags,
    reading_time_minutes:  p.readingTimeMinutes ?? null,
    published_at:          p.publishedAt || null,
  };
}

/** Is this refusal "there is no such table"? The one shared test is lib/missingTable.js. */
const { isMissingTable } = require('./missingTable');

/** A write the database refused, or could not be asked. The route turns it into an error answer. */
class BlogSaveError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'BlogSaveError';
    this.status = status;
  }
}

/**
 * The post was saved by someone else after the editor opened it. Writing would
 * replace their change unseen, and a post has no history to restore it from.
 */
class BlogStaleError extends Error {
  constructor(live, message) {
    super(message || 'This post was saved by someone else after you opened it. Reload to see their version, or overwrite it.');
    this.name = 'BlogStaleError';
    this.status = 409;
    this.code = 'STALE_EDITOR';
    this.conflict = { updatedAt: String(live || '') };
  }
}

/**
 * Refuse a save made from a copy older than what is stored. Same comparison the
 * page editor uses (isStaleEdit), so Postgres microseconds against JavaScript
 * milliseconds are handled in one place. A save must carry `expectedUpdatedAt`,
 * or say `unread: true` (the caller never read the post: scripts, the
 * auto-tagger), or `overwrite: true` (the editor's explicit "replace it anyway").
 */
function assertNotStale(existing, options) {
  // Explicit opt-outs only: the editor's "overwrite", or a caller that says it
  // never read the post (`unread: true`: scripts, the auto-tagger, tag tools).
  if (options?.overwrite || options?.unread) return;
  const expected = options?.expectedUpdatedAt;
  if (!expected) {
    // Leaving the date out never means "no opinion".
    throw new BlogStaleError(existing?.updatedAt, 'This save did not say which version of the post it started from. Reload the post, then save again.');
  }
  const { isStaleEdit } = require('./builderPagesStore');
  if (isStaleEdit(expected, existing?.updatedAt)) throw new BlogStaleError(existing.updatedAt);
}

/**
 * A write failed while Supabase is configured. Never fall back to the local
 * file (it vanishes on Vercel). `options.reportRefusal` (the post editor's
 * route) gets a BlogSaveError to tell apart from "not found"; the batch
 * callers (tags, auto-tag, import) treat null as "this one failed" and keep
 * doing so.
 */
function refuseWrite(result, action, options) {
  const missing = isMissingTable(result?.error, result?.raw);
  const status = missing || [502, 503, 504].includes(Number(result?.status)) ? 503 : 500;
  const why = missing
    ? 'the blog tables are not set up in the database (run docs/SQL/blog_setup.sql)'
    : String(result?.error || 'the database refused the request');
  if (options?.reportRefusal) throw new BlogSaveError(`${action}: ${why}`, status);
  return null;
}

/**
 * Is the Supabase table there?
 *
 * The probed COLUMN matters. `blog_post_categories` is a pure join table --
 * its primary key is (post_id, category_id) and it has no `id` column at all
 * -- so probing `select=id` there came back "column ... does not exist",
 * which isMissingTable() reads as the TABLE being absent. The store then fell
 * through to the local JSON file on every single call, for reads and writes
 * alike, and said nothing.
 *
 * That is not a cosmetic miss. On Vercel the filesystem is read-only, so the
 * fallback write vanishes (landmine 6): assigning a category to a blog post
 * appeared to succeed and never persisted, and filtering posts by category
 * returned nothing. Each table now names a column it actually has.
 */
const PROBE_COLUMN = { posts: 'id', join: 'post_id' };

async function supportsSupabase(which = 'posts') {
  if (!isSupabaseConfigured()) return false;
  const table = which === 'join' ? tJoin() : t();
  if (!table) return false;
  if (SUPPORT_CACHE.has(table)) return SUPPORT_CACHE.get(table);
  const column = PROBE_COLUMN[which] || 'id';
  const probe = await sbQuery({ table, query: `select=${column}&limit=1` });
  if (probe.ok) { SUPPORT_CACHE.set(table, true); return true; }
  // Only a confirmed absence is remembered. Any other refusal (PGRST002, a
  // timeout, a 5xx) is a passing failure: answer "yes, it is Supabase" so the
  // real query runs and reports its own failure, and ask again next time.
  if (isMissingTable(probe.error, probe.raw)) { SUPPORT_CACHE.set(table, false); return false; }
  return true;
}

// ── Join table helpers ────────────────────────────────────────────────────────

async function getCategoryIdsForPost(postId) {
  if (await supportsSupabase('join')) {
    const result = await sbQuery({ table: tJoin(), query: `select=category_id&post_id=eq.${encodeURIComponent(postId)}&limit=200` });
    if (result.ok) return (Array.isArray(result.data) ? result.data : []).map((r) => String(r.category_id || '')).filter(Boolean);
  }
  const store = readJoin();
  return store.rows.filter((r) => r.post_id === postId).map((r) => r.category_id).filter(Boolean);
}

/** Read the join table strictly: a refusal is reported, never answered from the local file. */
async function readCategoryIdsStrict(postId) {
  const result = await sbQuery({ table: tJoin(), query: `select=category_id&post_id=eq.${encodeURIComponent(postId)}&limit=200` });
  if (!result.ok) return { ok: false, result };
  const ids = (Array.isArray(result.data) ? result.data : []).map((r) => String(r.category_id || '')).filter(Boolean);
  return { ok: true, ids };
}

function joinRows(postId, ids) {
  return ids.map((catId) => ({ post_id: postId, category_id: catId }));
}

/**
 * Replace a post's categories. Returns true when saved. When the database
 * refuses: with `options.reportRefusal` throws a BlogSaveError that says what
 * state the post's categories were left in (`options.afterPostCreated` adds
 * that the post itself exists); otherwise returns false (batch callers).
 * Never falls back to the local file when the database refused (landmine 15).
 */
async function setCategoryIds(postId, categoryIds, options = {}) {
  const ids = Array.isArray(categoryIds) ? categoryIds.filter(Boolean) : [];

  if (await supportsSupabase('join')) {
    const fail = (result, outcome) => {
      const lead = options.afterPostCreated
        ? 'The post was created, but its categories could not be saved'
        : "The post's categories could not be saved";
      refuseWrite(result, `${lead}${outcome ? ` (${outcome})` : ''}`, options);
      return false;
    };

    // The previous ids, so a failed insert can put them back.
    const before = await readCategoryIdsStrict(postId);
    if (!before.ok) return fail(before.result, 'nothing was changed');

    const del = await sbQuery({ method: 'DELETE', table: tJoin(), query: `post_id=eq.${encodeURIComponent(postId)}` });
    if (!del.ok) return fail(del, 'the existing categories were left as they were');

    if (ids.length > 0) {
      const ins = await sbQuery({ method: 'POST', table: tJoin(), query: '', body: joinRows(postId, ids) });
      if (!ins.ok) {
        if (before.ids.length === 0) return fail(ins, 'the post has no categories');
        const restore = await sbQuery({ method: 'POST', table: tJoin(), query: '', body: joinRows(postId, before.ids) });
        return fail(ins, restore.ok
          ? 'the earlier categories were put back'
          : 'the earlier categories could not be put back, so the post now has no categories');
      }
    }
    return true;
  }

  const store = readJoin();
  store.rows = store.rows.filter((r) => r.post_id !== postId);
  for (const catId of ids) store.rows.push({ post_id: postId, category_id: catId });
  writeJoin(store);
  return true;
}

async function getPostIdsForCategory(categoryId) {
  if (await supportsSupabase('join')) {
    const result = await sbQuery({ table: tJoin(), query: `select=post_id&category_id=eq.${encodeURIComponent(categoryId)}&limit=500` });
    if (result.ok) return (Array.isArray(result.data) ? result.data : []).map((r) => String(r.post_id || '')).filter(Boolean);
  }
  const store = readJoin();
  return store.rows.filter((r) => r.category_id === categoryId).map((r) => r.post_id).filter(Boolean);
}

// ── Public API ────────────────────────────────────────────────────────────────

// The same read as listPosts, but a database that REFUSED is a failure, not an
// empty list (SC-1111). listPosts keeps answering [] for its older callers.
// `afterId` (even '') switches to id order and asks for posts whose id is
// greater than it, instead of a position: a post deleted between two batches
// then cannot make the next batch skip one (SC-1111).
async function listPostsResult({ status, categoryId, page = 1, limit = 20, afterId } = {}, scope = null) {
  const keyset = afterId !== undefined && afterId !== null;
  const projectId = safeText(scope?.projectId);
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const offset = (pageNum - 1) * pageSize;

  // Resolve post IDs for category filter before querying posts
  let filterPostIds = null;
  if (categoryId) {
    filterPostIds = await getPostIdsForCategory(categoryId);
    if (filterPostIds.length === 0) return { ok: true, status: 200, data: [] };
  }

  if (await supportsSupabase()) {
    let query = keyset
      ? `select=*&order=id.asc&limit=${pageSize}`
      : `select=*&order=published_at.desc.nullslast,created_at.desc,id.asc&limit=${pageSize}&offset=${offset}`;
    if (keyset && afterId !== '') query += `&id=gt.${encodeURIComponent(afterId)}`;
    if (projectId) query += `&project_id=eq.${encodeURIComponent(projectId)}`;
    if (status)    query += `&status=eq.${encodeURIComponent(status)}`;
    if (filterPostIds) query += `&id=in.(${filterPostIds.map(encodeURIComponent).join(',')})`;
    const result = await sbQuery({ table: t(), query });
    if (result.ok) {
      const posts = (Array.isArray(result.data) ? result.data : []).map(sanitize).filter(Boolean);
      // Attach categoryIds to each post
      for (const post of posts) {
        post.categoryIds = await getCategoryIdsForPost(post.id);
      }
      return { ok: true, status: 200, data: posts };
    }
    if (!isMissingTable(result.error, result.raw)) {
      return { ok: false, status: result.status || 500, error: result.error || 'Could not read the blog posts', data: [] };
    }
  }

  // JSON fallback
  const store = readPosts();
  const join = readJoin();
  let posts = store.posts.map(sanitize).filter(Boolean)
    .filter((p) => !projectId || p.projectId === projectId)
    .filter((p) => !status || p.status === status);
  if (filterPostIds) {
    const idSet = new Set(filterPostIds);
    posts = posts.filter((p) => idSet.has(p.id));
  }
  if (keyset) {
    posts = posts.filter((p) => afterId === '' || String(p.id) > String(afterId));
    posts.sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  } else {
    posts.sort((a, b) => {
      const aT = new Date(a.publishedAt || a.createdAt || 0).getTime();
      const bT = new Date(b.publishedAt || b.createdAt || 0).getTime();
      return bT - aT;
    });
  }
  const page_slice = keyset ? posts.slice(0, pageSize) : posts.slice(offset, offset + pageSize);
  for (const post of page_slice) {
    post.categoryIds = join.rows.filter((r) => r.post_id === post.id).map((r) => r.category_id);
  }
  return { ok: true, status: 200, data: page_slice };
}

async function listPosts(query = {}, scope = null) {
  const res = await listPostsResult(query, scope);
  return res.data;
}

// How many posts the database holds for the scope (optionally one status), by
// its own count, so a caller can tell a short list from a failed read.
async function countPosts({ status } = {}, scope = null) {
  const projectId = safeText(scope?.projectId);
  if (await supportsSupabase()) {
    let query = 'select=status&limit=1';
    if (projectId) query += `&project_id=eq.${encodeURIComponent(projectId)}`;
    if (status) query += `&status=eq.${encodeURIComponent(status)}`;
    const result = await sbQuery({ table: t(), query, headers: { Prefer: 'count=exact' } });
    if (result.ok) {
      const n = Number(result.count);
      if (Number.isFinite(n)) return { ok: true, status: 200, count: n };
      return { ok: false, status: 502, error: 'The database did not say how many posts there are' };
    }
    if (!isMissingTable(result.error, result.raw)) {
      return { ok: false, status: result.status || 500, error: result.error || 'Could not count the blog posts' };
    }
  }
  const posts = readPosts().posts.map(sanitize).filter(Boolean)
    .filter((p) => !projectId || p.projectId === projectId)
    .filter((p) => !status || p.status === status);
  return { ok: true, status: 200, count: posts.length };
}

async function getPost(id, scope = null) {
  const postId = safeText(id);
  if (!postId) return null;
  const projectId = safeText(scope?.projectId);

  if (await supportsSupabase()) {
    let query = `select=*&id=eq.${encodeURIComponent(postId)}&limit=1`;
    if (projectId) query += `&project_id=eq.${encodeURIComponent(projectId)}`;
    const result = await sbQuery({ table: t(), query });
    if (result.ok) {
      const post = sanitize(Array.isArray(result.data) ? result.data[0] : null);
      if (post) post.categoryIds = await getCategoryIdsForPost(post.id);
      return post;
    }
    if (!isMissingTable(result.error, result.raw)) return null;
  }

  const store = readPosts();
  const post = sanitize(store.posts.find((p) => sanitize(p)?.id === postId));
  if (!post) return null;
  const join = readJoin();
  post.categoryIds = join.rows.filter((r) => r.post_id === postId).map((r) => r.category_id);
  return post;
}

async function getPostBySlug(slug, scope = null) {
  const postSlug = safeText(slug);
  if (!postSlug) return null;
  const projectId = safeText(scope?.projectId);

  if (await supportsSupabase()) {
    let query = `select=*&slug=eq.${encodeURIComponent(postSlug)}&limit=1`;
    if (projectId) query += `&project_id=eq.${encodeURIComponent(projectId)}`;
    const result = await sbQuery({ table: t(), query });
    if (result.ok) {
      const post = sanitize(Array.isArray(result.data) ? result.data[0] : null);
      if (post) post.categoryIds = await getCategoryIdsForPost(post.id);
      return post;
    }
    if (!isMissingTable(result.error, result.raw)) return null;
  }

  const store = readPosts();
  const projectPosts = store.posts.map(sanitize).filter(Boolean)
    .filter((p) => !projectId || p.projectId === projectId);
  const post = projectPosts.find((p) => p.slug === postSlug) || null;
  if (!post) return null;
  const join = readJoin();
  post.categoryIds = join.rows.filter((r) => r.post_id === post.id).map((r) => r.category_id);
  return post;
}

/**
 * The address this post will live at, normalized and unique in its project.
 * Derived from the title when none was given — the Create Post form has always
 * said "auto-generated if blank" and the store never did it, which left five
 * of Delray's published posts with no address at all (86bbu23n7).
 */
async function postSlugFor(requested, title, scope, excludeId = '') {
  return resolveUniqueSlug(
    requested,
    title,
    (candidate) => getPostBySlug(candidate, scope),
    excludeId
  );
}

async function createPost(input, scope = null, options = {}) {
  const now = new Date().toISOString();
  const projectId = safeText(scope?.projectId);
  const userId = safeText(scope?.userId);

  const status = safeText(input.status) || 'draft';
  const publishedAt = status === 'published' ? (input.publishedAt || now) : (input.publishedAt || null);

  const post = sanitize({
    id:                   nextId('bpost'),
    projectId,
    ownerUserId:          userId,
    title:                safeText(input.title),
    slug:                 await postSlugFor(input.slug, input.title, scope),
    status,
    author:               safeText(input.author),
    authorUserId:         safeText(input.authorUserId),
    featuredImageUrl:     safeText(input.featuredImageUrl),
    featuredImageAssetId: safeText(input.featuredImageAssetId),
    excerpt:              safeText(input.excerpt),
    body:                 String(input.body || ''),
    seoTitle:             safeText(input.seoTitle),
    seoDescription:       safeText(input.seoDescription),
    tags:                 Array.isArray(input.tags) ? input.tags : [],
    readingTimeMinutes:   input.readingTimeMinutes != null ? Number(input.readingTimeMinutes) : null,
    publishedAt,
    categoryIds:          [],
    createdAt:            now,
    updatedAt:            now,
  });

  if (isSupabaseConfigured()) {
    if (!(await supportsSupabase())) {
      return refuseWrite({ error: 'relation "blog_posts" does not exist' }, 'The post could not be saved', options);
    }
    const row = { ...toRow(post), created_at: now, updated_at: now };
    const result = await sbQuery({
      method: 'POST', table: t(), query: 'select=*',
      headers: { Prefer: 'return=representation' }, body: [row],
    });
    if (result.ok) {
      const created = sanitize(Array.isArray(result.data) ? result.data[0] : result.data);
      if (created) {
        const catIds = Array.isArray(input.categoryIds) ? input.categoryIds : [];
        await setCategoryIds(created.id, catIds, { ...options, afterPostCreated: true });
        created.categoryIds = await getCategoryIdsForPost(created.id);
      }
      return created;
    }
    return refuseWrite(result, 'The post could not be saved', options);
  }

  const store = readPosts();
  store.posts.unshift(post);
  writePosts(store);
  const catIds = Array.isArray(input.categoryIds) ? input.categoryIds : [];
  await setCategoryIds(post.id, catIds, { ...options, afterPostCreated: true });
  post.categoryIds = await getCategoryIdsForPost(post.id);
  return post;
}

async function updatePost(id, input, scope = null, options = {}) {
  const postId = safeText(id);
  if (!postId) return null;
  const projectId = safeText(scope?.projectId);

  if (isSupabaseConfigured()) {
    if (!(await supportsSupabase())) {
      return refuseWrite({ error: 'relation "blog_posts" does not exist' }, 'The post could not be saved', options);
    }
    let existQuery = `select=*&id=eq.${encodeURIComponent(postId)}&limit=1`;
    if (projectId) existQuery += `&project_id=eq.${encodeURIComponent(projectId)}`;
    const existResult = await sbQuery({ table: t(), query: existQuery });
    if (existResult.ok) {
      const existing = sanitize(Array.isArray(existResult.data) ? existResult.data[0] : null);
      if (!existing) return null;
      assertNotStale(existing, options);

      const newStatus = input.status !== undefined ? safeText(input.status) : existing.status;
      const publishedAt = newStatus === 'published' && !existing.publishedAt
        ? (input.publishedAt || new Date().toISOString())
        : (input.publishedAt !== undefined ? (input.publishedAt || null) : existing.publishedAt);

      const merged = sanitize({
        ...existing,
        ...input,
        id: postId,
        projectId: existing.projectId,
        status: newStatus,
        publishedAt,
        // Normalized on every write, and re-derived from the title when the
        // field is cleared — so an address is never left blank or raw.
        slug: await postSlugFor(
          input.slug !== undefined ? input.slug : existing.slug,
          input.title !== undefined ? input.title : existing.title,
          scope,
          postId
        ),
        updatedAt: new Date().toISOString(),
      });
      let patchQuery = `id=eq.${encodeURIComponent(postId)}&select=*`;
      if (projectId) patchQuery += `&project_id=eq.${encodeURIComponent(projectId)}`;
      const updated = await sbQuery({
        method: 'PATCH', table: t(), query: patchQuery,
        headers: { Prefer: 'return=representation' }, body: toRow(merged),
      });
      if (updated.ok) {
        const next = sanitize(Array.isArray(updated.data) ? updated.data[0] : updated.data);
        if (next) {
          if (Array.isArray(input.categoryIds)) await setCategoryIds(postId, input.categoryIds, options);
          next.categoryIds = await getCategoryIdsForPost(postId);
        }
        return next;
      }
      return refuseWrite(updated, 'The post could not be saved', options);
    }
    return refuseWrite(existResult, 'The post could not be saved', options);
  }

  const store = readPosts();
  const idx = store.posts.findIndex((p) => sanitize(p)?.id === postId);
  if (idx < 0) return null;
  const existing = sanitize(store.posts[idx]);
  assertNotStale(existing, options);
  const newStatus = input.status !== undefined ? safeText(input.status) : existing.status;
  const publishedAt = newStatus === 'published' && !existing.publishedAt
    ? (input.publishedAt || new Date().toISOString())
    : (input.publishedAt !== undefined ? (input.publishedAt || null) : existing.publishedAt);
  const next = sanitize({
    ...existing,
    ...input,
    id: postId,
    projectId: existing.projectId,
    status: newStatus,
    publishedAt,
    slug: await postSlugFor(
      input.slug !== undefined ? input.slug : existing.slug,
      input.title !== undefined ? input.title : existing.title,
      scope,
      postId
    ),
    updatedAt: new Date().toISOString(),
  });
  store.posts[idx] = next;
  writePosts(store);
  if (Array.isArray(input.categoryIds)) await setCategoryIds(postId, input.categoryIds, options);
  const join = readJoin();
  next.categoryIds = join.rows.filter((r) => r.post_id === postId).map((r) => r.category_id);
  return next;
}

async function deletePost(id, scope = null, options = {}) {
  const postId = safeText(id);
  if (!postId) return null;
  const projectId = safeText(scope?.projectId);

  if (isSupabaseConfigured()) {
    if (!(await supportsSupabase())) {
      return refuseWrite({ error: 'relation "blog_posts" does not exist' }, 'The post could not be deleted', options);
    }
    let query = `id=eq.${encodeURIComponent(postId)}&select=*`;
    if (projectId) query += `&project_id=eq.${encodeURIComponent(projectId)}`;
    const result = await sbQuery({ method: 'DELETE', table: t(), query, headers: { Prefer: 'return=representation' } });
    if (result.ok) return sanitize(Array.isArray(result.data) ? result.data[0] : result.data);
    return refuseWrite(result, 'The post could not be deleted', options);
  }

  const store = readPosts();
  const idx = store.posts.findIndex((p) => sanitize(p)?.id === postId);
  if (idx < 0) return null;
  const [removed] = store.posts.splice(idx, 1);
  writePosts(store);
  // join rows cascade in DB; clean up locally
  const join = readJoin();
  join.rows = join.rows.filter((r) => r.post_id !== postId);
  writeJoin(join);
  return sanitize(removed);
}


/**
 * Every published post of one project, for the sitemap (SC-939).
 *
 * Unlike listPosts, this one REPORTS a failed read: it returns the store
 * envelope `{ ok, status, data }`, never `[]` when the database refused.
 * An empty list here is a statement — "this site has no articles" — and the
 * sitemap would hand Google exactly that. It also pages through every row
 * (listPosts stops at 100), and refuses a missing project id rather than
 * reading every project's posts (landmine 12).
 *
 * `options.query` replaces sbQuery, so the paging can be tested without a
 * database. Only the columns the sitemap needs are read.
 */
const SITEMAP_POST_PAGE_SIZE = 100;
const SITEMAP_MAX_PAGES = 1000;

async function listPublishedPostsForProject(projectIdInput, options = {}) {
  const projectId = safeText(projectIdInput);
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };
  const query = typeof options.query === 'function' ? options.query : null;

  // When Supabase is configured, ALWAYS ask it, and report a refusal. Never go
  // through supportsSupabase(): its probe reads a passing PostgREST error
  // ("Could not query the database for the schema cache", PGRST002, during a
  // restart or overload) as "no such table" and caches that for the life of
  // the server, after which this read would answer from the local file (empty
  // on Vercel) with ok: true, and the sitemap would drop every row with a 200.
  if (query || isSupabaseConfigured()) {
    const run = query || sbQuery;
    const pageSize = Math.max(1, Number(options.pageSize) || SITEMAP_POST_PAGE_SIZE);
    const rows = [];
    for (let offset = 0, pages = 0; ; offset += pageSize, pages += 1) {
      // A reader that ignores offset would return the same full page forever.
      if (pages >= SITEMAP_MAX_PAGES) {
        return { ok: false, status: 500, error: `posts read did not end after ${SITEMAP_MAX_PAGES} pages` };
      }
      const result = await run({
        table: t(),
        query: `select=slug,id,project_id,status,published_at,updated_at,created_at`
          + `&project_id=eq.${encodeURIComponent(projectId)}&status=eq.published`
          + `&order=id.asc&limit=${pageSize}&offset=${offset}`,
      });
      if (!result || !result.ok || !Array.isArray(result.data)) {
        return { ok: false, status: result?.status || 500, error: result?.error || 'posts could not be read' };
      }
      rows.push(...result.data);
      if (result.data.length < pageSize) break;
    }
    const data = rows.map(sanitize).filter((p) => p && p.projectId === projectId && p.status === 'published');
    return { ok: true, status: 200, data };
  }

  // Local JSON (no Supabase configured: local development only).
  const data = readPosts().posts.map(sanitize)
    .filter((p) => p && p.projectId === projectId && p.status === 'published');
  return { ok: true, status: 200, data };
}

module.exports = { BlogSaveError, BlogStaleError, listPublishedPostsForProject, listPosts, listPostsResult, countPosts, getPost, getPostBySlug, createPost, updatePost, deletePost };
