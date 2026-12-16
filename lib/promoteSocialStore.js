'use strict';

const fs = require('fs');
const path = require('path');
const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured: isSupabaseConfigured } = require('./supabase');
const {
  scopedListQuery,
  scopedIdQuery,
  scopedInsertRow,
  scopedPatchRow,
} = require('./projectScope');
const {
  matchesScopedRecord,
  attachScopeFields,
  normalizeScope,
} = require('./projectScopeFile');
const { writeJsonAtomic, ensureJsonFile } = require('./localDataFs');

const { isMissingTable, refuseWrite, tableUsable, requireNoDatabase } = require('./missingTable');
const STORE_FILE = path.join(__dirname, '..', 'data', 'engage_social_posts.json');
const SUPPORT_CACHE = new Map();

function table() {
  return tableConfig().engageSocialPosts;
}

function ensureFile() {
  ensureJsonFile(STORE_FILE, { posts: [] }, { mode: 0o600 });
}

function readFileStore() {
  try {
    ensureFile();
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { posts: [] };
    if (!Array.isArray(parsed.posts)) parsed.posts = [];
    return parsed;
  } catch {
    return { posts: [] };
  }
}

function writeFileStore(store) {
  ensureFile();
  writeJsonAtomic(STORE_FILE, store, { mode: 0o600 });
}

async function supportsSupabasePosts() {
  const tableName = table();
  return tableUsable({
    configured: isSupabaseConfigured(), table: tableName, cache: SUPPORT_CACHE,
    probe: () => sbQuery({ table: tableName, query: 'select=id&limit=1' }),
  });
}

function rowToPost(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: String(row.id || ''),
    channel: String(row.channel || 'x').trim().toLowerCase() || 'x',
    campaignId: String(row.campaign_id || row.campaignId || ''),
    imageUrl: String(row.image_url || row.imageUrl || ''),
    imageAlt: String(row.image_alt || row.imageAlt || ''),
    text: String(row.post_text || row.text || ''),
    status: String(row.status || 'scheduled'),
    scheduledFor: String(row.scheduled_for || row.scheduledFor || ''),
    createdAt: String(row.created_at || row.createdAt || ''),
    updatedAt: String(row.updated_at || row.updatedAt || ''),
    publishedAt: String(row.published_at || row.publishedAt || ''),
    remoteId: String(row.remote_id || row.remoteId || ''),
    error: String(row.error || ''),
    diagnostics: row.diagnostics && typeof row.diagnostics === 'object' ? row.diagnostics : null,
    projectId: String(row.project_id || row.projectId || ''),
    ownerUserId: String(row.owner_user_id || row.ownerUserId || ''),
  };
}

function postToRow(post) {
  const clean = rowToPost(post);
  if (!clean) return null;
  return {
    id: clean.id,
    channel: clean.channel,
    campaign_id: clean.campaignId,
    image_url: clean.imageUrl,
    image_alt: clean.imageAlt,
    post_text: clean.text,
    status: clean.status,
    scheduled_for: clean.scheduledFor || null,
    published_at: clean.publishedAt || null,
    remote_id: clean.remoteId,
    error: clean.error,
    diagnostics: clean.diagnostics || {},
    project_id: clean.projectId || null,
    owner_user_id: clean.ownerUserId || null,
    created_at: clean.createdAt || new Date().toISOString(),
    updated_at: clean.updatedAt || new Date().toISOString(),
  };
}

function sortPosts(posts) {
  return posts.sort((a, b) => {
    const aTime = new Date(a.scheduledFor || a.createdAt || 0).getTime();
    const bTime = new Date(b.scheduledFor || b.createdAt || 0).getTime();
    return bTime - aTime;
  });
}

async function listPosts(scope = null) {
  if (await supportsSupabasePosts()) {
    const query = await scopedListQuery(
      table(),
      'select=*&order=updated_at.desc,created_at.desc&limit=5000',
      scope
    );
    const result = await sbQuery({ table: table(), query });
    if (result.ok) {
      return (Array.isArray(result.data) ? result.data : [])
        .map(rowToPost)
        .filter(Boolean);
    }
    if (!isMissingTable(result.error, result.raw)) {
      return [];
    }
  }

  const store = readFileStore();
  return sortPosts(
    store.posts
      .map((post) => rowToPost(post))
      .filter(Boolean)
      .filter((post) => matchesScopedRecord(post, scope))
  );
}

/**
 * Same read as listPosts, but a failed database read is a failure, not [].
 * Returns { ok, status, data } (data = posts) or { ok:false, status, error }.
 * Exists so a caller that must tell "no posts" from "could not read" can
 * (SC-1008); listPosts keeps its old behaviour for its current callers.
 */
async function listPostsResult(scope = null) {
  if (await supportsSupabasePosts()) {
    const query = await scopedListQuery(
      table(),
      'select=*&order=updated_at.desc,created_at.desc&limit=5000',
      scope
    );
    const result = await sbQuery({ table: table(), query });
    if (result.ok) {
      return {
        ok: true,
        status: 200,
        data: (Array.isArray(result.data) ? result.data : []).map(rowToPost).filter(Boolean),
      };
    }
    if (!isMissingTable(result.error, result.raw)) {
      return { ok: false, status: result.status || 502, error: String(result.error || 'The posts could not be read') };
    }
  }
  return { ok: true, status: 200, data: await listPosts(scope) };
}

async function getPost(id, scope = null) {
  const postId = String(id || '').trim();
  if (!postId) return null;
  if (await supportsSupabasePosts()) {
    const query = await scopedIdQuery(table(), `select=*&id=eq.${encodeURIComponent(postId)}&limit=1`, scope);
    const result = await sbQuery({ table: table(), query });
    if (result.ok) {
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      return row ? rowToPost(row) : null;
    }
  }
  return (await listPosts(scope)).find((post) => post.id === postId) || null;
}

async function createPost(input, scope = null) {
  const text = String(input?.text || '').trim();
  const status = String(input?.status || 'scheduled').trim() || 'scheduled';
  const scheduledFor = String(input?.scheduledFor || '').trim();
  const now = new Date().toISOString();
  const scoped = normalizeScope(scope);

  const post = {
    id: nextId('spost'),
    channel: String(input?.channel || 'x').trim().toLowerCase() || 'x',
    campaignId: String(input?.campaignId || ''),
    imageUrl: String(input?.imageUrl || ''),
    imageAlt: String(input?.imageAlt || ''),
    text,
    status,
    scheduledFor,
    createdAt: now,
    updatedAt: now,
    publishedAt: '',
    remoteId: '',
    error: '',
    diagnostics: input?.diagnostics && typeof input.diagnostics === 'object' ? input.diagnostics : null,
    projectId: scoped.projectId,
    ownerUserId: scoped.userId,
  };

  if (await supportsSupabasePosts()) {
    const row = await scopedInsertRow(table(), postToRow(post), scope);
    const insert = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: row,
    });
    if (insert.ok) {
      const saved = Array.isArray(insert.data) ? insert.data[0] : insert.data;
      return rowToPost(saved);
    }
    return refuseWrite(insert, 'The scheduled post');
  }

  requireNoDatabase(isSupabaseConfigured(), 'The scheduled post');
  const store = readFileStore();
  const filePost = attachScopeFields(post, scope);
  store.posts.unshift(filePost);
  writeFileStore(store);
  return rowToPost(filePost);
}

/**
 * Same save as createPost, for a caller that must not be told "saved" when the
 * database refused (SC-1009, landmine 15). Never falls back to the local file
 * when the database is there; answers { ok, status, data } with the post read
 * back from the database, or { ok:false, status, error }.
 */
async function createPostResult(input, scope = null) {
  if (!(await supportsSupabasePosts())) {
    try {
      return { ok: true, status: 201, data: await createPost(input, scope) };
    } catch (error) {
      if (error?.name !== 'StoreWriteError') throw error;
      return { ok: false, status: error.status || 503, error: error.message };
    }
  }
  const now = new Date().toISOString();
  const scoped = normalizeScope(scope);
  const post = {
    id: nextId('spost'),
    channel: String(input?.channel || 'x').trim().toLowerCase() || 'x',
    campaignId: String(input?.campaignId || ''),
    imageUrl: String(input?.imageUrl || ''),
    imageAlt: String(input?.imageAlt || ''),
    text: String(input?.text || '').trim(),
    status: String(input?.status || 'scheduled').trim() || 'scheduled',
    scheduledFor: String(input?.scheduledFor || '').trim(),
    createdAt: now,
    updatedAt: now,
    publishedAt: '',
    remoteId: '',
    error: '',
    diagnostics: input?.diagnostics && typeof input.diagnostics === 'object' ? input.diagnostics : null,
    projectId: scoped.projectId,
    ownerUserId: scoped.userId,
  };
  const row = await scopedInsertRow(table(), postToRow(post), scope);
  const insert = await sbQuery({
    method: 'POST',
    table: table(),
    query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: row,
  });
  if (!insert.ok) return { ok: false, status: insert.status || 502, error: String(insert.error || 'The post was not saved') };
  const query = await scopedIdQuery(table(), `select=*&id=eq.${encodeURIComponent(post.id)}&limit=1`, scope);
  const back = await sbQuery({ table: table(), query });
  const saved = back.ok ? (Array.isArray(back.data) ? back.data[0] : back.data) : null;
  if (!saved) return { ok: false, status: 502, error: 'The post was saved but could not be read back' };
  return { ok: true, status: 201, data: rowToPost(saved) };
}

async function updatePost(id, patch, scope = null) {
  const postId = String(id || '').trim();
  if (!postId) return null;
  const existing = await getPost(postId, scope);
  if (!existing) return null;

  const next = {
    ...existing,
    ...patch,
    id: existing.id,
    updatedAt: new Date().toISOString(),
  };

  if (await supportsSupabasePosts()) {
    const rowPatch = await scopedPatchRow(table(), {
      channel: next.channel,
      campaign_id: next.campaignId,
      image_url: next.imageUrl,
      image_alt: next.imageAlt,
      post_text: next.text,
      status: next.status,
      scheduled_for: next.scheduledFor || null,
      published_at: next.publishedAt || null,
      remote_id: next.remoteId,
      error: next.error,
      diagnostics: next.diagnostics || {},
      updated_at: next.updatedAt,
    }, scope);
    const query = await scopedIdQuery(table(), `id=eq.${encodeURIComponent(postId)}&select=*`, scope);
    const result = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: rowPatch,
    });
    if (result.ok) {
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      return row ? rowToPost(row) : rowToPost(next);
    }
    return refuseWrite(result, 'The post change');
  }

  requireNoDatabase(isSupabaseConfigured(), 'The post change');
  const store = readFileStore();
  const idx = store.posts.findIndex((p) => String(p.id || '') === postId);
  if (idx < 0) return null;
  store.posts[idx] = attachScopeFields({ ...store.posts[idx], ...next }, scope);
  writeFileStore(store);
  return rowToPost(store.posts[idx]);
}

async function deletePost(id, scope = null) {
  const postId = String(id || '').trim();
  if (!postId) return null;
  const existing = await getPost(postId, scope);
  if (!existing) return null;

  if (await supportsSupabasePosts()) {
    const query = await scopedIdQuery(table(), `id=eq.${encodeURIComponent(postId)}&select=*`, scope);
    const result = await sbQuery({ method: 'DELETE', table: table(), query });
    if (result.ok) return existing;
    return refuseWrite(result, 'The post deletion');
  }

  requireNoDatabase(isSupabaseConfigured(), 'The post deletion');
  const store = readFileStore();
  const idx = store.posts.findIndex((p) => String(p.id || '') === postId);
  if (idx < 0) return null;
  const [removed] = store.posts.splice(idx, 1);
  writeFileStore(store);
  return rowToPost(removed);
}

/**
 * How long a post may sit on "publishing" before it counts as abandoned.
 * The sender's function is cut off at 300 seconds, so anything older than this
 * is a send that died: it will never finish writing its own status.
 */
const STALE_PUBLISHING_MINUTES = 15;
const DUE_READ_LIMIT = 500;

function isDue(post, now) {
  if (post.status !== 'scheduled') return false;
  if (!post.scheduledFor) return true;
  const scheduled = new Date(post.scheduledFor).getTime();
  return Number.isFinite(scheduled) && scheduled <= now;
}

/**
 * Posts that are due, oldest first. The database is asked for due posts only
 * (status + time), so the 5000-newest window of listPosts cannot hide an old
 * scheduled post from the sender. A read that fails THROWS: "could not look"
 * must not read as "nothing is due".
 */
async function listDuePosts(scope = null, nowIso = new Date().toISOString()) {
  const now = new Date(nowIso).getTime();
  if (await supportsSupabasePosts()) {
    const found = new Map();
    const queries = [
      `select=*&status=eq.scheduled&scheduled_for=lte.${encodeURIComponent(nowIso)}&order=scheduled_for.asc&limit=${DUE_READ_LIMIT}`,
      `select=*&status=eq.scheduled&scheduled_for=is.null&order=created_at.asc&limit=${DUE_READ_LIMIT}`,
    ];
    let usable = true;
    for (const base of queries) {
      const query = await scopedListQuery(table(), base, scope);
      const result = await sbQuery({ table: table(), query });
      if (!result.ok) {
        if (isMissingTable(result.error, result.raw)) { usable = false; break; }
        throw new Error(`The due posts could not be read: ${String(result.error || 'database error')}`);
      }
      for (const row of Array.isArray(result.data) ? result.data : []) {
        const post = rowToPost(row);
        if (post && isDue(post, now)) found.set(post.id, post);
      }
    }
    if (usable) {
      return [...found.values()].sort((a, b) => (
        new Date(a.scheduledFor || a.createdAt || 0).getTime() - new Date(b.scheduledFor || b.createdAt || 0).getTime()
      ));
    }
  }
  const posts = await listPosts(scope);
  return posts.filter((post) => isDue(post, now));
}

/**
 * Change a post ONLY IF it is still in one of `fromStatuses` (and, for the
 * stale sweep, has not been touched since `updatedBefore`). One conditional
 * write, so of two passes racing for the same post exactly one gets it.
 * Returns the updated post, or null when no row matched: someone else got
 * there first, or the post changed. A refused write throws like updatePost.
 */
async function claimPost(id, fromStatuses, patch, scope = null, { updatedBefore = '' } = {}) {
  const postId = String(id || '').trim();
  const from = (Array.isArray(fromStatuses) ? fromStatuses : [fromStatuses])
    .map((s) => String(s || '').trim()).filter(Boolean);
  if (!postId || !from.length) return null;
  const updatedAt = new Date().toISOString();

  if (await supportsSupabasePosts()) {
    const column = { updated_at: updatedAt };
    if ('status' in patch) column.status = patch.status;
    if ('error' in patch) column.error = patch.error;
    if ('diagnostics' in patch) column.diagnostics = patch.diagnostics || {};
    const rowPatch = await scopedPatchRow(table(), column, scope);
    let filter = `id=eq.${encodeURIComponent(postId)}&status=in.(${from.map(encodeURIComponent).join(',')})`;
    if (updatedBefore) filter += `&updated_at=lt.${encodeURIComponent(updatedBefore)}`;
    const query = await scopedIdQuery(table(), `${filter}&select=*`, scope);
    const result = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: rowPatch,
    });
    if (!result.ok) return refuseWrite(result, 'The post change');
    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    return row ? rowToPost(row) : null;
  }

  requireNoDatabase(isSupabaseConfigured(), 'The post change');
  const store = readFileStore();
  const idx = store.posts.findIndex((p) => String(p.id || '') === postId);
  if (idx < 0) return null;
  const current = store.posts[idx];
  if (!from.includes(String(current.status || 'scheduled'))) return null;
  if (!matchesScopedRecord(rowToPost(current), scope)) return null;
  if (updatedBefore) {
    const touched = new Date(current.updated_at || current.updatedAt || 0).getTime();
    if (!(touched < new Date(updatedBefore).getTime())) return null;
  }
  store.posts[idx] = { ...current, ...patch, updatedAt };
  writeFileStore(store);
  return rowToPost(store.posts[idx]);
}

/**
 * Posts left on "publishing" longer than `maxMinutes` are a send that died
 * mid-way. Mark each failed with a plain reason so the screen shows Publish
 * again; they are NEVER sent again by the sender, because we cannot tell
 * whether the post went out. Returns the posts it failed.
 */
async function failStalePublishing(scope = null, {
  nowIso = new Date().toISOString(),
  maxMinutes = STALE_PUBLISHING_MINUTES,
} = {}) {
  const cutoff = new Date(new Date(nowIso).getTime() - maxMinutes * 60 * 1000).toISOString();
  const error = `This post was left on "publishing" for more than ${maxMinutes} minutes, so the send did not finish. It may or may not have gone out: check the account before pressing Publish again. Nothing was resent.`;
  let stale;
  if (await supportsSupabasePosts()) {
    const query = await scopedListQuery(
      table(),
      `select=*&status=eq.publishing&updated_at=lt.${encodeURIComponent(cutoff)}&limit=${DUE_READ_LIMIT}`,
      scope
    );
    const result = await sbQuery({ table: table(), query });
    if (!result.ok) {
      if (!isMissingTable(result.error, result.raw)) {
        throw new Error(`Stuck posts could not be read: ${String(result.error || 'database error')}`);
      }
      stale = [];
    } else {
      stale = (Array.isArray(result.data) ? result.data : []).map(rowToPost).filter(Boolean);
    }
  } else {
    const limit = new Date(cutoff).getTime();
    stale = (await listPosts(scope)).filter((p) => (
      p.status === 'publishing' && new Date(p.updatedAt || p.createdAt || 0).getTime() < limit
    ));
  }
  const failed = [];
  for (const post of stale) {
    const done = await claimPost(post.id, ['publishing'], { status: 'failed', error }, scope, { updatedBefore: cutoff });
    if (done) failed.push(done);
  }
  return failed;
}

module.exports = {
  listPosts,
  listPostsResult,
  createPost,
  createPostResult,
  updatePost,
  deletePost,
  getPost,
  listDuePosts,
  claimPost,
  failStalePublishing,
  STALE_PUBLISHING_MINUTES,
};
