'use strict';

/**
 * robots.txt and sitemap.xml for every client site (SC-936).
 *
 * The two files a search engine asks a site for first. Until 2026-11-29 every
 * StarCaster-hosted site answered both with 404 "Not found": the Edge
 * middleware (`middleware.mjs`) only forwards extension-less addresses to the
 * app, so `/robots.txt` and `/sitemap.xml` never reached a handler at all.
 * Google Search Console then had no list of pages for wavecenter.com.
 *
 * Both files are built per site from the project's OWN stored domain. The
 * request's Host only decides between `<domain>` and `www.<domain>`, whichever
 * the site really serves from (see `siteOrigin`).
 *
 * The rule that matters most: a failed page read answers 503 (try again later).
 * An empty sitemap is a statement — "this site has no pages" — and Google acts
 * on it; a 503 is only "not now".
 */

const {
  PRIVATE_SITE_SLUGS_EXACT,
  isPublicSiteSlug,
} = require('./builder-client/public-site-page-slugs');

const ROBOTS_PATH = '/robots.txt';
const SITEMAP_PATH = '/sitemap.xml';

/** The site's own "Page Not Found" page (`NOT_FOUND_PAGE_SLUG` in
 *  components/BuilderPublicSitePage.tsx). It is a real page, but listing it
 *  would ask Google to index an error message. */
const NOT_FOUND_PAGE_SLUG = 'page-not-found';

const CACHE_CONTROL = 'public, max-age=3600, s-maxage=3600';

function isCrawlFilePath(pathname) {
  const p = String(pathname || '').trim().toLowerCase();
  return p === ROBOTS_PATH || p === SITEMAP_PATH;
}

function bareDomain(value) {
  return String(value || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
}

/** The host exactly as the request named it (www. kept), port dropped. */
function rawRequestHost(req) {
  const headers = req?.headers || {};
  const pick = (v) => String(v || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  return pick(headers['x-forwarded-host']) || pick(headers.host);
}

/**
 * `https://<host>` for the address the site really serves from, or '' if the
 * project has no stored domain.
 *
 * The stored domain is kept without `www.`, but a site's main address may be
 * either: brandonmarinoff.com redirects to www., wavecenter.com the other way.
 * Vercel's domain redirect runs before our function, so the Host that reaches
 * us IS the main address. It is used only when it is the stored domain or
 * `www.` + the stored domain; any other host (a preview, a stranger's Host
 * header) gets the stored domain, so the file can never name a foreign site.
 * Every address in the sitemap must not redirect: Search Console reports a
 * redirecting sitemap address as "Page with redirect" and does not index it.
 */
function siteOrigin(project, requestHost = '') {
  const domain = bareDomain(project?.domain);
  if (!domain) return '';
  const host = String(requestHost || '').trim().toLowerCase().replace(/:\d+$/, '');
  if (host === domain || host === `www.${domain}`) return `https://${host}`;
  return `https://${domain}`;
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function pageAddress(page) {
  return String(page?.slug ?? '').trim().toLowerCase().replace(/^\/+|\/+$/g, '');
}

/** A path segment per slug part, percent-encoded, slashes kept. */
function encodePath(address) {
  return address.split('/').map((part) => encodeURIComponent(part)).join('/');
}

function lastmodOf(page) {
  const raw = page?.updatedAt || page?.createdAt || '';
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

/**
 * robots.txt: crawl everything except the private editor / admin addresses,
 * and say where the sitemap is.
 *
 * `$` anchors an exact address (Google and Bing both honour it), so a public
 * page slugged `crm-tips` is not caught by the private `crm` rule. The admin
 * family is a prefix by design: every `admin-*` slug is private.
 */
/** Would robots.txt below block this address? The sitemap leaves out
 *  whatever it blocks: listing a blocked page is an error Search Console
 *  reports ("Submitted URL blocked by robots.txt"). That is how the public
 *  sign-in page `admin-login` is kept out. */
function isBlockedByRobots(address) {
  const a = String(address || '').toLowerCase();
  return a === 'admin' || a.startsWith('admin-') || PRIVATE_SITE_SLUGS_EXACT.has(a);
}

function buildRobotsTxt(project, requestHost = '') {
  const origin = siteOrigin(project, requestHost);
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /admin$', 'Disallow: /admin-'];
  for (const slug of Array.from(PRIVATE_SITE_SLUGS_EXACT).sort()) {
    lines.push(`Disallow: /${slug}$`);
  }
  if (origin) {
    lines.push('');
    lines.push(`Sitemap: ${origin}${SITEMAP_PATH}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The pages that belong in the sitemap, one entry per address.
 *
 * `pages` is what `listPublishedPagesForProject` returns — already published
 * and not private — but the slug rules are applied again here, so this
 * function's answer does not depend on a filter living somewhere else.
 * '' and 'home' are both the home page and become one `/` entry.
 */
function sitemapEntries(pages, origin) {
  const seen = new Set();
  const entries = [];
  for (const page of Array.isArray(pages) ? pages : []) {
    if (!page || page.isPublished === false || page.isPrivate === true) continue;
    let address = pageAddress(page);
    if (address === 'home') address = '';
    if (address === NOT_FOUND_PAGE_SLUG) continue;
    if (address && !isPublicSiteSlug(address)) continue;
    if (isBlockedByRobots(address)) continue;
    if (seen.has(address)) continue;
    seen.add(address);
    entries.push({
      loc: address ? `${origin}/${encodePath(address)}` : `${origin}/`,
      lastmod: lastmodOf(page),
      isHome: address === '',
    });
  }
  // Home first, then alphabetical: a stable file, so a crawler sees no change
  // where there was none.
  entries.sort((a, b) => (a.isHome === b.isHome ? a.loc.localeCompare(b.loc) : a.isHome ? -1 : 1));
  return entries;
}

function buildSitemapXml(project, pages, requestHost = '') {
  const origin = siteOrigin(project, requestHost);
  const body = sitemapEntries(pages, origin).map((entry) => {
    const lastmod = entry.lastmod ? `<lastmod>${xmlEscape(entry.lastmod)}</lastmod>` : '';
    return `  <url><loc>${xmlEscape(entry.loc)}</loc>${lastmod}</url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...body,
    '</urlset>',
    '',
  ].join('\n');
}

function send(res, status, contentType, body, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', contentType);
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(body);
}

function sendTryLater(res, why) {
  send(res, 503, 'text/plain; charset=utf-8', `${why}. Please try again later.\n`, {
    'Cache-Control': 'no-store',
    'Retry-After': '300',
  });
}

/**
 * Answer `/robots.txt` or `/sitemap.xml` for a resolved client project.
 * `listPages(projectId)` is injected so the tests need no database; it is
 * `listPublishedPagesForProject` in production and returns the store envelope.
 */
async function serveCrawlFile(res, pathname, project, { listPages, requestHost = '' } = {}) {
  const p = String(pathname || '').trim().toLowerCase();
  if (!siteOrigin(project, requestHost)) {
    // No stored domain means no address to put in either file. Saying "try
    // later" is wrong (it will not change) and an address-less file is worse.
    send(res, 404, 'text/plain; charset=utf-8', 'This site has no domain set.\n');
    return true;
  }
  if (p === ROBOTS_PATH) {
    send(res, 200, 'text/plain; charset=utf-8', buildRobotsTxt(project, requestHost), { 'Cache-Control': CACHE_CONTROL });
    return true;
  }
  if (p === SITEMAP_PATH) {
    let result;
    try {
      result = await listPages(String(project?.id || ''));
    } catch {
      result = null;
    }
    if (!result || result.ok !== true || !Array.isArray(result.data)) {
      sendTryLater(res, 'The page list could not be read');
      return true;
    }
    send(res, 200, 'application/xml; charset=utf-8', buildSitemapXml(project, result.data, requestHost), {
      'Cache-Control': CACHE_CONTROL,
    });
    return true;
  }
  return false;
}

module.exports = {
  ROBOTS_PATH,
  SITEMAP_PATH,
  NOT_FOUND_PAGE_SLUG,
  isCrawlFilePath,
  siteOrigin,
  rawRequestHost,
  sendTryLater,
  xmlEscape,
  isBlockedByRobots,
  buildRobotsTxt,
  sitemapEntries,
  encodePath,
  buildSitemapXml,
  serveCrawlFile,
};
