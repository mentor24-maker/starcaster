'use strict';

/**
 * News Headlines module (SC-1113) — the two doors.
 *
 *   GET  /api/public/news-headlines?projectId=&pageId=&moduleId=
 *        A VISITOR's page load. No login. The feed list is read from that
 *        module's SAVED settings on that PUBLISHED page; the request carries
 *        no feed address at all, so nobody can use this to make our server
 *        open an address of their choosing.
 *   POST /api/builder/news-headlines   { feeds, count }
 *        The Builder preview. Signed-in, scoped to the active project, and
 *        reads the feeds in the settings the owner has not saved yet, so they
 *        see headlines while building. It names every feed that failed.
 *
 * SECURITY. The public door sits under /api/public/, which routes/index.js
 * already lets through without a session (`isPublicSiteRoute`); no new
 * exemption was added. What keeps it narrow:
 *   - the project is RESOLVED, never believed (resolvePublicProjectForRequest,
 *     the check the booking and CRM-form doors use)
 *   - the module must exist on a published page of THAT project and be a
 *     News Headlines module; anything else is a 404
 *   - every feed is fetched through fetchPublic (public addresses only)
 *   - failed feeds are left out of the public answer and never named: a
 *     visitor has nothing to do with "BBC did not answer".
 *
 * The preview door DOES take feed addresses from its caller, which is safe
 * because the caller is a signed-in member of the project and the same
 * fetchPublic guard applies.
 *
 * Its own module rather than a branch in routes/publicSite.js or
 * routes/builder.js, per routes/CLAUDE.md.
 */

const { sendOk, sendErr, parseJsonBody, getUrlObj } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { resolvePublicProjectForRequest } = require('../lib/publicSiteHostBinding');
const { requestProjectScope } = require('../lib/requestProjectScope');
const { loadHeadlines } = require('../lib/newsFeeds');

const MODULE_TYPE = 'news-headlines';

const manifest = {
  id: 'news-headlines',
  label: 'News Headlines module (public read + Builder preview)',
  prefixes: ['/api/public/news-headlines', '/api/builder/news-headlines'],
};

/** The sections array whichever shape a page stores. */
function sectionsOf(page) {
  const layout = page && (page.layoutSections ?? page.layout_sections);
  if (Array.isArray(layout)) return layout;
  if (layout && Array.isArray(layout.sections)) return layout.sections;
  return [];
}

/** The News Headlines module with this id on this page, or null. */
function findModule(page, moduleId) {
  for (const section of sectionsOf(page)) {
    for (const mod of (section && Array.isArray(section.modules) ? section.modules : [])) {
      if (mod && String(mod.id) === moduleId && mod.type === MODULE_TYPE) return mod;
    }
  }
  return null;
}

/**
 * The page a visitor is being served: the published snapshot if there is one,
 * else the draft of a page that is published and not private (the same
 * fallback /api/public/page uses). Returns null when there is no such page.
 * Throws when the database could not be read, which is not "no such page".
 */
async function readPublishedPage(projectId, pageId) {
  const { getPublishedPageById } = require('../lib/publishedPageRead');
  const built = await getPublishedPageById(projectId, pageId);
  if (built) return built;

  const { getPage } = require('../lib/builderPagesStore');
  const found = await getPage(pageId, { projectId, userId: '' });
  if (!found.ok) {
    if (found.status === 404 || found.status === 400) return null;
    throw new Error(found.error || 'could not read the page');
  }
  const page = found.data;
  if (!page || page.isPublished === false || page.isPrivate === true) return null;
  if (String(page.projectId || page.project_id || projectId) !== String(projectId)) return null;
  return page;
}

async function handlePublic(req, res) {
  if (checkEndpointLimit(req, res, 'news.public.read')) return;
  const params = getUrlObj(req).searchParams;
  const pageId = String(params.get('pageId') || '').trim();
  const moduleId = String(params.get('moduleId') || '').trim();
  if (!pageId || !moduleId) return sendErr(res, 400, 'pageId and moduleId are required', { code: 'PARAMS_REQUIRED' });

  const bind = await resolvePublicProjectForRequest(req, params.get('projectId'));
  if (!bind.ok) return sendErr(res, bind.status || 403, bind.error, { code: bind.code });

  let page;
  try {
    page = await readPublishedPage(bind.projectId, pageId);
  } catch (err) {
    return sendErr(res, 503, 'Could not read the page right now', { code: 'PAGE_READ_FAILED' });
  }
  const mod = page ? findModule(page, moduleId) : null;
  if (!mod) return sendErr(res, 404, 'No News Headlines module like that on a published page', { code: 'MODULE_NOT_FOUND' });

  const settings = mod.settings || {};
  const { items } = await loadHeadlines(settings.feeds, settings.count);
  // Problems are deliberately not sent: a visitor can do nothing with them.
  return sendOk(res, 200, { items });
}

async function handlePreview(req, res) {
  const scope = requestProjectScope(req);
  if (!scope.projectId) return sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
  if (checkEndpointLimit(req, res, 'news.preview')) return;
  const body = await parseJsonBody(req).catch(() => ({}));
  const result = await loadHeadlines(body && body.feeds, body && body.count);
  return sendOk(res, 200, result);
}

/** true when this module answered the request. */
async function handle(req, res, pathname, method) {
  if (pathname === '/api/public/news-headlines') {
    if (method !== 'GET') sendErr(res, 405, 'Use GET', { code: 'METHOD_NOT_ALLOWED' });
    else await handlePublic(req, res);
    return true;
  }
  if (pathname === '/api/builder/news-headlines') {
    if (method !== 'POST') sendErr(res, 405, 'Use POST', { code: 'METHOD_NOT_ALLOWED' });
    else await handlePreview(req, res);
    return true;
  }
  return false;
}

module.exports = { handle, manifest, findModule, readPublishedPage };
