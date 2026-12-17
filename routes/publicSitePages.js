'use strict';

/**
 * HTML page routing: StarCaster admin shell vs tenant public Builder sites.
 *
 * Invoked early from routes/index.js for non-API browser paths and for
 * internal rewrites (/api/index, /api/{slug}) from middleware.mjs.
 *
 * See docs/CUSTOM_DOMAIN_PUBLIC_SITES.md
 */

const fs = require('fs');
const path = require('path');
const {
  normalizeApiPathname,
  getClientHost,
  getPublicSiteDomainParam,
  getPublicSiteDomainFromPath,
} = require('./http');
const { isSystemHost, isPlatformPagePath } = require('../lib/publicSiteHosts');
const { buildFaviconHeadTags, faviconVersionKey, writeProjectFaviconResponse } = require('../lib/projectFavicon');
const { isCrawlFilePath, serveCrawlFile, rawRequestHost, sendTryLater } = require('../lib/publicSiteCrawlFiles');
const { safeScriptJson } = require('../lib/safeScriptJson');
const { buildHeadInfo, applyHeadToShell, requestAddress, postSlugFromSearch } = require('../lib/publicSiteHead');

/**
 * How long the page lookup for the <head> may take before the shell goes out
 * without it (SC-937). The lookup is a nicety for crawlers; the shell is the
 * page. Past this the visitor gets the site name as the title and the page
 * still loads exactly as it did before.
 */
const HEAD_LOOKUP_TIMEOUT_MS = 1200;

function requestSearch(req) {
  const raw = String(req?.url || '');
  const at = raw.indexOf('?');
  return at === -1 ? '' : raw.slice(at);
}

/**
 * The page a visitor's address means, read the way GET /api/public/page
 * reads it: the published build first, the draft if there is none. Answers
 * `{ lookup, page }` where lookup is 'found' | 'missing' | 'private' |
 * 'failed'. Never throws.
 */
async function lookupPageForHead(projectId, address) {
  const { isPrivateSiteSlug } = require('../lib/builder-client/public-site-page-slugs');
  if (isPrivateSiteSlug(address)) return { lookup: 'private', page: null };
  try {
    const { getPublishedPage } = require('../lib/publishedPageRead');
    const built = await getPublishedPage(projectId, address);
    if (built) return { lookup: 'found', page: built };
    const { getPublishedPageForProject } = require('../lib/builderPagesStore');
    const result = await getPublishedPageForProject(projectId, address);
    if (result && result.ok && result.data) return { lookup: 'found', page: result.data };
    if (result && result.status === 404) return { lookup: 'missing', page: null };
    return { lookup: 'failed', page: null };
  } catch {
    return { lookup: 'failed', page: null };
  }
}

/**
 * The blog post a `?post=<slug>` address names, read in the site's own
 * project (SC-938), or null. Whether a visitor may see it (published, this
 * project's) is decided by buildHeadInfo, not here. Never throws.
 */
async function lookupPostForHead(projectId, slug) {
  if (!projectId || !slug) return null;
  try {
    const { getPostBySlug } = require('../lib/blogPostsStore');
    return (await getPostBySlug(slug, { projectId })) || null;
  } catch {
    return null;
  }
}

function withTimeout(promise, ms, fallback) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([Promise.resolve(promise).catch(() => fallback), late]).finally(() => clearTimeout(timer));
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

function createPublicSitePageHandlers({
  isRegisteredApiPath,
  // Injectable so the tests can make the lookup hang or fail.
  lookupPage = lookupPageForHead,
  lookupPost = lookupPostForHead,
  headLookupTimeoutMs = HEAD_LOOKUP_TIMEOUT_MS,
} = {}) {
  function isPageRequestPath(pathname, req) {
    const p = normalizeApiPathname(pathname);
    if (p === '/api') return true;
    if (p === '/api/app-shell.html') return true;
    if (p === '/api/_site' || p.startsWith('/api/_site/')) return true;
    if (!p.startsWith('/api/')) return true;
    if (!isRegisteredApiPath(p)) {
      const host = getClientHost(req);
      if (host && !isSystemHost(host)) return true;
    }
    return false;
  }

  function pagePathnameForRequest(pathname) {
    const p = normalizeApiPathname(pathname);
    if (p === '/api' || p === '/api/index') return '/';
    if (p === '/api/app-shell.html') return '/app-shell.html';
    if (p === '/api/_site') return '/_site';
    if (p.startsWith('/api/_site/')) return p.slice(4);
    if (p.startsWith('/api/') && !isRegisteredApiPath(p)) {
      return p.slice(4) || '/';
    }
    return p;
  }

  function isBootstrapPath(pathname) {
    const p = normalizeApiPathname(pathname || '');
    return p === '/_site' || p === '/api/_site'
      || p.startsWith('/_site/') || p.startsWith('/api/_site/');
  }

  async function resolvePublicSiteProject(req, pathname) {
    const { findProjectByDomain } = require('../lib/projectsStore');
    const pathDomain = getPublicSiteDomainFromPath(pathname || '');
    const domainParam = getPublicSiteDomainParam(req);
    const host = getClientHost(req);
    const candidates = [];
    if (pathDomain) candidates.push(pathDomain);
    if (domainParam) candidates.push(domainParam);
    if (host && !isSystemHost(host)) candidates.push(host);
    const seen = new Set();
    // A 404 (no project has this domain) and a 400 (no domain) are real
    // misses; anything else means the database did not answer (SC-936). Most
    // callers treat both as a miss, but the crawl files must not: a 404 on
    // /sitemap.xml during an outage tells Google the site is gone.
    let lookupFailed = false;
    for (const domain of candidates) {
      const key = String(domain || '').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      let result;
      try {
        result = await findProjectByDomain(key);
      } catch {
        result = { ok: false, status: 0 };
      }
      if (result && result.ok) return result;
      if (!result || (result.status !== 404 && result.status !== 400)) lookupFailed = true;
    }
    return { ok: false, lookupFailed };
  }

  async function servePublicSiteHtml(res, project, req = null, pathname = '/') {
    let siteHtml;
    try {
      siteHtml = fs.readFileSync(path.join(__dirname, '../public/site.html'), 'utf8');
    } catch {
      res.statusCode = 500;
      res.end('Site template unavailable');
      return true;
    }
    const projectId = String(project?.id || '').trim();
    const projectName = String(project?.name || '').trim();
    const config = safeScriptJson({
      projectId,
      projectName,
      faviconVersion: faviconVersionKey(project),
    });
    // The page's real title, description and canonical in the FIRST HTML
    // (SC-937). Whatever goes wrong here, the shell still goes out: a failed
    // or slow lookup leaves the site name as the title and nothing else.
    const search = requestSearch(req);
    let headInfo;
    // Whether the address is a page that does not exist (SC-940). Only a
    // lookup that clearly answered "no such page" earns a 404: a failed or
    // slow lookup says nothing about the page, and a wrong 404 on a real page
    // pushes it out of Google. The home page with no page is "coming soon",
    // not an error, so it never 404s either.
    let pageMissing = false;
    try {
      // The post (SC-938) is read alongside the page, under the same limit: a
      // slow post read costs the post's head, never the page.
      const postSlug = projectId ? postSlugFromSearch(search) : '';
      const [found, post] = await Promise.all([
        projectId
          ? withTimeout(
            lookupPage(projectId, requestAddress(pathname, search)),
            headLookupTimeoutMs,
            { lookup: 'failed', page: null },
          )
          : { lookup: 'failed', page: null },
        postSlug
          ? withTimeout(Promise.resolve().then(() => lookupPost(projectId, postSlug)), headLookupTimeoutMs, null)
          : null,
      ]);
      pageMissing = found.lookup === 'missing' && requestAddress(pathname, search) !== '';
      headInfo = buildHeadInfo({
        project,
        page: found.page,
        lookup: found.lookup,
        post,
        pathname,
        search,
        requestHost: rawRequestHost(req),
      });
    } catch {
      headInfo = { title: projectName, siteName: projectName, ogType: 'website', image: '', description: '', canonical: '', noindex: false };
      pageMissing = false;
    }
    siteHtml = applyHeadToShell(siteHtml, headInfo);
    res.setHeader('X-Site-Head', headInfo.post ? 'post' : (headInfo.canonical ? 'page' : 'site'));
    const faviconTags = buildFaviconHeadTags(project);
    siteHtml = siteHtml.replace(
      '</head>',
      `  ${faviconTags}\n  <script>window.__SITE_CONFIG__ = ${config};</script>\n</head>`
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    // The body is the same site shell either way, so a visitor still sees the
    // site's own Page Not Found page; the status is what tells a crawler.
    res.statusCode = pageMissing ? 404 : 200;
    res.end(siteHtml);
    return true;
  }

  function serveStaticPage(res, pathname) {
    const safePath = pathname.replace(/\.\./g, '').replace(/\/+/g, '/') || '/';
    if (isBootstrapPath(safePath)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Public site bootstrap path unavailable');
      return;
    }
    if (safePath === '/app-shell.html') {
      const filePath = path.join(__dirname, '../public/app-shell.html');
      try {
        const content = fs.readFileSync(filePath);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.statusCode = 200;
        return res.end(content);
      } catch {
        res.statusCode = 404;
        return res.end('Not found');
      }
    }
    let filePath;
    if (safePath === '/') {
      filePath = path.join(__dirname, '../public/app-shell.html');
    } else {
      const rel = safePath.replace(/^\//, '');
      filePath = path.join(__dirname, '../public', rel);
      if (!path.extname(safePath) && !fs.existsSync(filePath)) {
        filePath += '.html';
      }
    }
    if (!fs.existsSync(filePath)) {
      filePath = path.join(__dirname, '../public/app-shell.html');
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_MAP[ext] || 'application/octet-stream';
    try {
      const content = fs.readFileSync(filePath);
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.statusCode = 200;
      return res.end(content);
    } catch {
      res.statusCode = 404;
      return res.end('Not found');
    }
  }

  async function handlePageRequest(req, res, pathname) {
    const safePath = String(pathname || '/').replace(/\.\./g, '').replace(/\/+/g, '/') || '/';
    const isFaviconRequest = safePath === '/favicon.ico';

    if (isBootstrapPath(pathname)) {
      const result = await resolvePublicSiteProject(req, pathname);
      if (result.ok) {
        res.setHeader('X-Site-Handler', 'bootstrap-resolved');
        if (isFaviconRequest) {
          await writeProjectFaviconResponse(res, result.data, {
            cacheControl: 'public, max-age=3600, stale-while-revalidate=86400',
          });
          return;
        }
        await servePublicSiteHtml(res, result.data, req, pathname);
        return;
      }
      res.setHeader('X-Site-Handler', 'bootstrap-miss');
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('Public site not found for this domain');
      return;
    }

    // The company apex is a tenant site (the "Starcaster" project), but the
    // legal pages registered with Meta/TikTok app review keep their addresses
    // there whatever that site publishes — a Builder page at the same slug, or
    // a blank render where there is none, would silently break app review.
    if (isPlatformPagePath(getClientHost(req), safePath)) {
      res.setHeader('X-Site-Handler', 'platform-page');
      // Without the trailing slash: `privacy-policy/.html` is no file, and the
      // static server's fallback for a missing file is the ADMIN shell.
      serveStaticPage(res, safePath.replace(/\/+$/, '') || '/');
      return;
    }

    const result = await resolvePublicSiteProject(req, pathname);
    if (result.ok) {
      res.setHeader('X-Site-Handler', isFaviconRequest ? 'favicon-resolved' : 'resolved');
      if (isFaviconRequest) {
        await writeProjectFaviconResponse(res, result.data, {
          cacheControl: 'public, max-age=3600, stale-while-revalidate=86400',
        });
        return;
      }
      // robots.txt / sitemap.xml (SC-936). middleware.mjs forwards exactly
      // these two file addresses here; everything else with an extension
      // still never reaches this handler on a client domain.
      if (isCrawlFilePath(safePath)) {
        res.setHeader('X-Site-Handler', 'crawl-file');
        // Addresses and dates only: the sitemap never shows a page (SC-1044).
        const { listPublicPageAddressesForProject } = require('../lib/builderPagesStore');
        const { listPublishedPostsForProject } = require('../lib/blogPostsStore');
        const { listPublishedEventsForProject } = require('../lib/eventsStore');
        await serveCrawlFile(res, safePath, result.data, {
          listPages: listPublicPageAddressesForProject,
          listPosts: listPublishedPostsForProject,
          listEvents: listPublishedEventsForProject,
          requestHost: rawRequestHost(req),
        });
        return;
      }
      await servePublicSiteHtml(res, result.data, req, safePath);
      return;
    }

    if (result.lookupFailed && isCrawlFilePath(safePath)) {
      res.setHeader('X-Site-Handler', 'crawl-file-lookup-failed');
      sendTryLater(res, 'This site could not be looked up');
      return;
    }

    const host = getClientHost(req);
    if (host && !isSystemHost(host)) {
      res.setHeader('X-Site-Handler', 'domain-miss');
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('No published site for this domain');
      return;
    }

    res.setHeader('X-Site-Handler', 'app-shell');
    serveStaticPage(res, pathname);
  }

  return {
    handlePageRequest,
    isPageRequestPath,
    pagePathnameForRequest,
    servePublicSiteHtml,
  };
}

module.exports = { createPublicSitePageHandlers };
