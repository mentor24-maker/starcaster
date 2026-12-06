'use strict';

/**
 * A project's old-address redirects, kept in the database (SC-957).
 *
 * Table: docs/SQL/site_redirects_setup.sql. Until it was added the only home
 * for these was lib/siteRedirects.mjs, so changing one meant a code change and
 * a deploy.
 *
 * Two jobs live here, kept apart on purpose:
 *   1. the EDITOR side (list / add / change / delete, with the refusals), used
 *      by routes/projectRedirects.js;
 *   2. the SERVING side (`resolveRedirect`), used by server.js before a public
 *      page is served. It must NEVER block or break a page: any failure here
 *      is logged and the request carries on (answering from the code table).
 *
 * Every store function returns `{ ok, status, data }` and takes the limit
 * FIRST, then the project (landmine 12). The database is the only store —
 * no local-file fallback (landmines 6, 15) — except that the SERVING side
 * falls back to the code table in lib/siteRedirects.mjs for a host with no
 * rows yet, so nothing changes before the import is run.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { normalizePublicSiteHost } = require('./publicSiteHosts');

const SQL_FILE = 'docs/SQL/site_redirects_setup.sql';
const MAX_PATH_LENGTH = 500;
/** How long the serving side trusts what it read. A save shows up within this. */
const CACHE_TTL_MS = 30 * 1000;
const CACHE_MAX_HOSTS = 500;

function table() {
  return tableConfig().siteRedirects || 'site_redirects';
}

function safeText(value) {
  return String(value ?? '').trim();
}

// ---------------------------------------------------------------- shapes

/** `/Course/Fees/` → `/course/fees`; the same rule resolveSiteRedirect uses. */
function normalizeFromPath(value) {
  const text = safeText(value).toLowerCase().replace(/\/+$/, '');
  return text || '/';
}

/** The path part of a destination (no query, no #fragment), lowercase, no trailing slash. */
function destinationPath(to) {
  return normalizeFromPath(safeText(to).split(/[?#]/)[0]);
}

/**
 * Check one pair. Pure: the caller supplies the facts it needs
 * (`pageSlugs`, a Set of lowercase slugs) so this runs in a test with no
 * database. Returns `{ ok: true, from, to }` or `{ ok: false, error }`.
 * Every refusal names the value and the cause (landmine 17).
 */
function validatePair(input, { pageSlugs = new Set() } = {}) {
  const rawFrom = safeText(input?.from);
  const rawTo = safeText(input?.to);

  if (!rawFrom) return { ok: false, error: 'The old address is empty. Give the address visitors used to open, like /course/fees.' };
  if (!rawFrom.startsWith('/')) return { ok: false, error: `"${rawFrom}" is not an address on this site: the old address must start with / (for example /course/fees).` };
  if (rawFrom.startsWith('//')) return { ok: false, error: `"${rawFrom}" is not an address on this site: it starts with // (a different website).` };
  if (/\s/.test(rawFrom)) return { ok: false, error: `"${rawFrom}" has a space in it. Addresses cannot contain spaces.` };
  if (/[?#]/.test(rawFrom)) return { ok: false, error: `"${rawFrom}" carries a ? or # part. Only the path is matched, so this would never fire. Use the path alone.` };
  if (rawFrom.length > MAX_PATH_LENGTH) return { ok: false, error: `The old address is ${rawFrom.length} characters long; the limit is ${MAX_PATH_LENGTH}.` };

  if (!rawTo) return { ok: false, error: `The new page for ${rawFrom} is empty. Give the page it should go to, like /course-fees.` };
  if (!rawTo.startsWith('/') || rawTo.startsWith('//')) {
    return { ok: false, error: `"${rawTo}" is not a page on this site: the destination must start with a single / (for example /course-fees).` };
  }
  if (/\s/.test(rawTo)) return { ok: false, error: `"${rawTo}" has a space in it. Addresses cannot contain spaces.` };
  if (rawTo.length > MAX_PATH_LENGTH) return { ok: false, error: `The destination is ${rawTo.length} characters long; the limit is ${MAX_PATH_LENGTH}.` };

  const from = normalizeFromPath(rawFrom);
  if (from === '/') return { ok: false, error: 'The home page (/) cannot be redirected: it would hide the home page.' };

  // The client lowercases every address, so "/Events" and "/events" are the
  // same address and a redirect between them sends the page to itself forever.
  if (from === destinationPath(rawTo)) {
    return {
      ok: false,
      error: `"${rawFrom}" and "${rawTo}" are the same address: this site ignores capital letters and a trailing slash, so the redirect would send the page to itself forever.`,
    };
  }

  const slug = from.slice(1);
  if (pageSlugs.has(slug)) {
    return { ok: false, error: `"${rawFrom}" is a page that exists on this site (the page with the address "${slug}"). A redirect on it would hide that page. Change or unpublish the page first.` };
  }

  return { ok: true, from, to: rawTo };
}

/**
 * A warning, never a refusal: the destination reads as /<slug>, no page has
 * that address, but a blog post does. A migrated post lives at
 * /blog-post?post=<slug>, so /<slug> would land on a blank page.
 */
function postCandidateSlug(to, pageSlugs = new Set()) {
  const text = safeText(to);
  if (/[?#]/.test(text)) return '';
  const slug = destinationPath(text).slice(1);
  if (!slug || slug.includes('/') || pageSlugs.has(slug)) return '';
  return slug;
}

function destinationWarnings(to, { pageSlugs = new Set(), postSlugs = new Set() } = {}) {
  const slug = postCandidateSlug(to, pageSlugs);
  if (!slug || !postSlugs.has(slug)) return [];
  return [`"${safeText(to)}" is not a page, but a blog post with the address "${slug}" exists. A blog post is opened at /blog-post?post=${slug}, so this redirect would land on a blank page.`];
}

function rowToModel(row) {
  return {
    id: safeText(row?.id),
    from: safeText(row?.from_path),
    to: safeText(row?.to_path),
    createdAt: safeText(row?.created_at),
    updatedAt: safeText(row?.updated_at),
  };
}

// ---------------------------------------------------------------- database

function missingTable(res) {
  const text = `${res?.error || ''} ${JSON.stringify(res?.data || '')}`;
  return res?.status === 404 || /42P01|does not exist|could not find the table/i.test(text);
}

function fail(res, what) {
  if (missingTable(res)) {
    return { ok: false, status: 503, error: `${what}: the site_redirects table is missing — run ${SQL_FILE}`, code: 'TABLES_MISSING' };
  }
  return { ok: false, status: res?.status || 500, error: `${what}: ${res?.error || `the database answered ${res?.status}`}` };
}

function needProject(projectId) {
  const id = safeText(projectId);
  return id ? { ok: true, id } : { ok: false, status: 400, error: 'a project is required (projectId)' };
}

function clampLimit(limit, fallback, max) {
  const n = Number(limit);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
}

/** One project's redirects, oldest first. Limit FIRST (landmine 12). */
async function listRedirects(limit, projectId) {
  const p = needProject(projectId);
  if (!p.ok) return p;
  const res = await sbQuery({
    table: table(),
    query: `select=*&project_id=eq.${encodeURIComponent(p.id)}&order=from_path.asc&limit=${clampLimit(limit, 1000, 5000)}`,
  });
  if (!res.ok) return fail(res, 'could not read this project\'s redirects');
  return { ok: true, status: 200, data: Array.isArray(res.data) ? res.data : [] };
}

async function getRedirect(redirectId, projectId) {
  const p = needProject(projectId);
  if (!p.ok) return p;
  const id = safeText(redirectId);
  if (!id) return { ok: false, status: 400, error: 'a redirect id is required' };
  const res = await sbQuery({
    table: table(),
    query: `select=*&id=eq.${encodeURIComponent(id)}&project_id=eq.${encodeURIComponent(p.id)}&limit=1`,
  });
  if (!res.ok) return fail(res, `could not read redirect ${id}`);
  return { ok: true, status: 200, data: Array.isArray(res.data) ? (res.data[0] || null) : null };
}

/**
 * Add one pair. The caller has already run validatePair; this writes BOTH
 * tenant columns explicitly (landmine 12) and reads the row back.
 */
async function addRedirect({ from, to } = {}, scope = {}) {
  const projectId = safeText(scope.projectId);
  const userId = safeText(scope.userId);
  if (!projectId || !userId) return { ok: false, status: 400, error: 'a redirect needs a project and an owner (scope.projectId and scope.userId)' };
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    body: { project_id: projectId, owner_user_id: userId, from_path: from, to_path: to },
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) {
    if (res.status === 409) return { ok: false, status: 409, error: `${from} already redirects somewhere on this site. Change that one instead.` };
    return fail(res, `could not add the redirect for ${from}`);
  }
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row || row.project_id !== projectId || row.owner_user_id !== userId) {
    return { ok: false, status: 500, error: `the redirect for ${from} was written but did not read back with its project and owner` };
  }
  clearCache();
  return { ok: true, status: 201, data: row };
}

/** Change one pair. Guarded on the project as well as the id; the row is read back. */
async function updateRedirect(redirectId, { from, to } = {}, projectId) {
  const current = await getRedirect(redirectId, projectId);
  if (!current.ok) return current;
  if (!current.data) return { ok: false, status: 404, error: 'that redirect is not one of this project\'s' };
  const row = current.data;
  const body = { updated_at: new Date().toISOString() };
  if (from !== undefined) body.from_path = from;
  if (to !== undefined) body.to_path = to;
  const res = await sbQuery({
    method: 'PATCH',
    table: table(),
    query: `id=eq.${encodeURIComponent(row.id)}&project_id=eq.${encodeURIComponent(row.project_id)}`,
    body,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) {
    if (res.status === 409) return { ok: false, status: 409, error: `${from} already redirects somewhere on this site. Change that one instead.` };
    return fail(res, 'could not change the redirect');
  }
  const saved = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!saved || saved.id !== row.id) return { ok: false, status: 500, error: 'the redirect was changed but did not read back' };
  if ((from !== undefined && saved.from_path !== from) || (to !== undefined && saved.to_path !== to)) {
    return { ok: false, status: 500, error: 'the redirect was saved but read back with different values' };
  }
  clearCache();
  return { ok: true, status: 200, data: saved };
}

async function deleteRedirect(redirectId, projectId) {
  const current = await getRedirect(redirectId, projectId);
  if (!current.ok) return current;
  if (!current.data) return { ok: false, status: 404, error: 'that redirect is not one of this project\'s' };
  const res = await sbQuery({
    method: 'DELETE',
    table: table(),
    query: `id=eq.${encodeURIComponent(current.data.id)}&project_id=eq.${encodeURIComponent(current.data.project_id)}`,
  });
  if (!res.ok) return fail(res, 'could not delete the redirect');
  const after = await getRedirect(redirectId, projectId);
  if (!after.ok) return after;
  if (after.data) return { ok: false, status: 500, error: 'the redirect was deleted but still reads back' };
  clearCache();
  return { ok: true, status: 200, data: { id: current.data.id } };
}

// ----------------------------------------------- facts the refusals need

/** Lowercase slugs of the project's live pages (published, not private). */
async function listPageSlugs(projectId) {
  const p = needProject(projectId);
  if (!p.ok) return p;
  const res = await sbQuery({
    table: tableConfig().builderPages || 'builder_landing_page',
    query: `select=slug&project_id=eq.${encodeURIComponent(p.id)}&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false&limit=5000`,
  });
  if (!res.ok) return { ok: false, status: res.status || 500, error: `could not read this project's pages: ${res.error || res.status}` };
  const slugs = new Set((Array.isArray(res.data) ? res.data : []).map((r) => safeText(r.slug).toLowerCase().replace(/^\/+|\/+$/g, '')));
  // The home page answers '' and 'home' alike; a redirect on /home hides it.
  if (slugs.has('') ) slugs.add('home');
  slugs.delete('');
  return { ok: true, status: 200, data: slugs };
}

/** Lowercase slugs of the project's published blog posts. */
async function listPostSlugs(projectId) {
  const { listPublishedPostsForProject } = require('./blogPostsStore');
  const res = await listPublishedPostsForProject(projectId);
  if (!res.ok) return res;
  return { ok: true, status: 200, data: new Set(res.data.map((p) => safeText(p.slug).toLowerCase()).filter(Boolean)) };
}

// ------------------------------------------------------------ serving side

const cache = new Map(); // host -> { at, projectId, map: Map(from -> to) | null }

function clearCache() {
  cache.clear();
}

async function loadHost(host) {
  const { findProjectByDomain } = require('./projectsStore');
  const project = await findProjectByDomain(host);
  if (!project.ok) {
    // 404 = no project owns this host: a definite answer. Anything else is a
    // failure to read, which is thrown so it is never cached as "no rows".
    if (project.status === 404) return { projectId: '', map: null };
    throw new Error(`project lookup for ${host} failed: ${project.error || project.status}`);
  }
  const projectId = safeText(project.data.id);
  const rows = await listRedirects(5000, projectId);
  if (!rows.ok) {
    // The table not existing yet is the pre-SQL state: serve from the code table.
    if (rows.code === 'TABLES_MISSING') return { projectId, map: null };
    throw new Error(rows.error);
  }
  if (!rows.data.length) return { projectId, map: null };
  return { projectId, map: new Map(rows.data.map((r) => [safeText(r.from_path).toLowerCase(), safeText(r.to_path)])) };
}

/**
 * The redirect target for one public request, or null.
 *
 * The project's database rows win. A host with no rows yet falls back to the
 * code table (lib/siteRedirects.mjs). Any failure reading the database is
 * logged and ALSO falls back, never throws: a slow or failing lookup must not
 * take a client's page down.
 */
async function resolveRedirect(host, pathname, { now = Date.now(), loader = loadHost } = {}) {
  const key = normalizePublicSiteHost(host);
  const path = normalizeFromPath(pathname);
  let entry = cache.get(key);
  if (!entry || now - entry.at > CACHE_TTL_MS) {
    try {
      entry = { at: now, ...(await loader(key)) };
      if (cache.size >= CACHE_MAX_HOSTS) cache.clear();
      cache.set(key, entry);
    } catch (err) {
      console.error(`[siteRedirects] could not read redirects for ${key}; using the built-in table:`, err?.message || err);
      entry = null;
    }
  }
  if (entry?.map) return entry.map.get(path) || null;
  const { resolveSiteRedirect } = await import('./siteRedirects.mjs');
  return resolveSiteRedirect(key, path);
}

module.exports = {
  SQL_FILE,
  CACHE_TTL_MS,
  normalizeFromPath,
  destinationPath,
  validatePair,
  destinationWarnings,
  postCandidateSlug,
  rowToModel,
  listRedirects,
  getRedirect,
  addRedirect,
  updateRedirect,
  deleteRedirect,
  listPageSlugs,
  listPostSlugs,
  resolveRedirect,
  clearCache,
};
