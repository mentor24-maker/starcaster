'use strict';

/**
 * Activity list API (SC-1133 slice 2) — the videos, sites, bookmarks and
 * flagged profiles a project keeps for outreach, and their tags. A thin layer
 * over lib/activityItemsStore.js.
 *
 *   GET    /api/activity-items?kind&from&to&tag&q&feed&status&limit&offset   one page, newest first
 *   POST   /api/activity-items          { items: [...] } or one item — add, de-duplicated by URL
 *   PATCH  /api/activity-items/:id      { title?, notes? }
 *   DELETE /api/activity-items/:id
 *   GET    /api/activity-items/flagged-profiles   ids of the people already flagged
 *   POST   /api/activity-items/feed-status  { itemIds, status } — move videos through the YouTube Feed
 *   POST   /api/activity-items/tags     { itemIds, add: [tag], remove: [tag] } — tag a batch
 *   GET    /api/activity-tags           the tag list
 *   POST   /api/activity-tags           { tag }
 *   PATCH  /api/activity-tags/:id       { tag } — rename
 *   DELETE /api/activity-tags/:id
 *
 * Auth and project scope are decided centrally in routes/index.js. These paths
 * are on the deny list in lib/projectAdminApiAuth.js: the list is the agency's
 * own outreach, never a client site admin's.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const store = require('../lib/activityItemsStore');

const ITEMS = '/api/activity-items';
const TAGS = '/api/activity-tags';

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

function reply(res, result) {
  if (!result.ok) {
    const status = result.status || 500;
    const code = status === 400 ? 'VALIDATION_ERROR' : status === 404 ? 'NOT_FOUND' : status === 409 ? 'CONFLICT' : undefined;
    sendErr(res, status, result.error || 'The activity list could not be read or saved', { code });
    return true;
  }
  sendOk(res, result.status || 200, result.data);
  return true;
}

async function readBody(req, res) {
  try {
    const body = await parseJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendErr(res, 400, 'The request body must be a JSON object', { code: 'VALIDATION_ERROR' });
      return null;
    }
    return body;
  } catch (err) {
    sendErr(res, 400, `The request body is not valid JSON: ${err.message}`, { code: 'VALIDATION_ERROR' });
    return null;
  }
}

function queryOf(req) {
  try {
    return new URL(String(req.url || ''), 'http://local').searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/** The part of the path after the prefix, decoded; `null` when it is not valid. */
function tail(pathname, prefix) {
  const rest = pathname.slice(prefix.length + 1);
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

async function handleItems(req, res, pathname, method, scope) {
  if (pathname === ITEMS) {
    if (method === 'GET') {
      const q = queryOf(req);
      const filters = {
        kind: q.get('kind') || '', from: q.get('from') || '', to: q.get('to') || '',
        tag: q.get('tag') || '', q: q.get('q') || '', feed: q.get('feed') || '', status: q.get('status') || '', offset: q.get('offset') || 0, tz: q.get('tz') || '',
      };
      return reply(res, await store.listItems(q.get('limit') || undefined, scope, filters));
    }
    if (method === 'POST') {
      if (checkEndpointLimit(req, res, 'activityItems.add')) return true;
      const body = await readBody(req, res);
      if (!body) return true;
      const items = Array.isArray(body.items) ? body.items : [body];
      return reply(res, await store.addItems(items, scope));
    }
    return sendErr(res, 405, 'Method not allowed'), true;
  }

  if (pathname === `${ITEMS}/flagged-profiles`) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    return reply(res, await store.flaggedContacts(scope));
  }

  if (pathname === `${ITEMS}/tags`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'activityItems.tag')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await store.changeTags(body, scope));
  }

  if (pathname === `${ITEMS}/feed-status`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'activityItems.tag')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await store.setFeedStatus(body, scope));
  }

  const id = tail(pathname, ITEMS);
  if (id === null || !id || id.includes('/')) {
    return sendErr(res, 404, 'Unknown activity list endpoint', { code: 'NOT_FOUND' }), true;
  }
  if (method === 'DELETE') return reply(res, await store.deleteItem(id, scope));
  if (method === 'PATCH' || method === 'PUT') {
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await store.updateItem(id, body, scope));
  }
  return sendErr(res, 405, 'Method not allowed'), true;
}

async function handleTags(req, res, pathname, method, scope) {
  if (pathname === TAGS) {
    if (method === 'GET') return reply(res, await store.listTags(undefined, scope));
    if (method === 'POST') {
      const body = await readBody(req, res);
      if (!body) return true;
      return reply(res, await store.createTag(body, scope));
    }
    return sendErr(res, 405, 'Method not allowed'), true;
  }
  const id = tail(pathname, TAGS);
  if (id === null || !id || id.includes('/')) {
    return sendErr(res, 404, 'Unknown activity list endpoint', { code: 'NOT_FOUND' }), true;
  }
  if (method === 'DELETE') return reply(res, await store.deleteTag(id, scope));
  if (method === 'PATCH' || method === 'PUT') {
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await store.renameTag(id, body, scope));
  }
  return sendErr(res, 405, 'Method not allowed'), true;
}

async function handle(req, res, pathname, method) {
  const scope = requestScope(req);
  if (pathname === ITEMS || pathname.startsWith(`${ITEMS}/`)) return handleItems(req, res, pathname, method, scope);
  if (pathname === TAGS || pathname.startsWith(`${TAGS}/`)) return handleTags(req, res, pathname, method, scope);
  return false;
}

const manifest = { id: 'activityItems', label: 'Activity list', prefixes: [ITEMS, TAGS] };

module.exports = { handle, manifest };
