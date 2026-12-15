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
 * `pages` is what `listPublicPageAddressesForProject` returns — already published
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

/**
 * The blog post page (SC-939): the first of `blog-post-view`, `blog-post`
 * that is among the site's sitemap pages. The same order as
 * POST_PAGE_SLUG_CANDIDATES in lib/builder-client/blog-post-editor-meta.ts,
 * so the sitemap names the page the post editor and the canonical tag
 * (SC-938) name. '' when the site has neither.
 */
const POST_PAGE_SLUG_CANDIDATES = ['blog-post-view', 'blog-post'];

/** The addresses sitemapEntries would list for these pages, as a Set. */
function listedAddresses(pages) {
  const out = new Set();
  for (const page of Array.isArray(pages) ? pages : []) {
    if (!page || page.isPublished === false || page.isPrivate === true) continue;
    const address = pageAddress(page);
    if (!address || address === 'home' || address === NOT_FOUND_PAGE_SLUG) continue;
    if (!isPublicSiteSlug(address) || isBlockedByRobots(address)) continue;
    out.add(address);
  }
  return out;
}

function postPageAddress(pages) {
  const listed = listedAddresses(pages);
  return POST_PAGE_SLUG_CANDIDATES.find((slug) => listed.has(slug)) || '';
}

/** Does this page hold a module of this type anywhere in its sections? */
function pageHoldsModule(page, type) {
  const stack = [page?.layoutSections];
  const seen = new Set();
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (!Array.isArray(node) && node.type === type) return true;
    for (const value of Array.isArray(node) ? node : Object.values(node)) {
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return false;
}

/**
 * The event page (SC-939): a sitemap page holding an `event-detail` module.
 * Events have no fixed page name — the calendar links to whatever page its
 * settings name — so the page is found by what it holds. Two such pages:
 * the first alphabetically, so the file does not change from run to run.
 */
function eventPageAddress(pages) {
  const listed = listedAddresses(pages);
  const found = (Array.isArray(pages) ? pages : [])
    .filter((page) => listed.has(pageAddress(page)) && pageHoldsModule(page, 'event-detail'))
    .map(pageAddress)
    .sort();
  return found[0] || '';
}

function isFuture(value, now) {
  if (!value) return false;
  const t = new Date(value).getTime();
  return Number.isFinite(t) && t > now;
}

/**
 * One entry per published post at `<origin>/<post page>?post=<slug>` — the
 * exact address SC-938's canonical tag names for it, or Google treats the two
 * as different pages. Posts scheduled for later are left out.
 */
function postEntries(posts, postPage, origin, now = Date.now()) {
  if (!postPage || !origin) return [];
  const seen = new Set();
  const entries = [];
  for (const post of Array.isArray(posts) ? posts : []) {
    if (!post || String(post.status || '').trim() !== 'published') continue;
    const slug = String(post.slug || '').trim();
    if (!slug || seen.has(slug)) continue;
    if (isFuture(post.publishedAt, now)) continue;
    seen.add(slug);
    entries.push({
      loc: `${origin}/${encodePath(postPage)}?post=${encodeURIComponent(slug)}`,
      lastmod: lastmodOf({ updatedAt: post.updatedAt || post.publishedAt }),
    });
  }
  return entries.sort((a, b) => a.loc.localeCompare(b.loc));
}

/** One entry per published event (a repeating one is ONE entry). */
function eventEntries(events, eventPage, origin) {
  if (!eventPage || !origin) return [];
  const seen = new Set();
  const entries = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || String(event.status || '').trim() !== 'published') continue;
    const slug = String(event.slug || '').trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    entries.push({
      loc: `${origin}/${encodePath(eventPage)}?event=${encodeURIComponent(slug)}`,
      lastmod: lastmodOf(event),
    });
  }
  return entries.sort((a, b) => a.loc.localeCompare(b.loc));
}

/**
 * The sitemap: pages as before, then posts, then events, each alphabetical.
 * `posts` and `events` are optional so a page-only caller still works; the
 * request handler always passes both (or answers 503).
 */
function buildSitemapXml(project, pages, requestHost = '', { posts = [], events = [], now = Date.now() } = {}) {
  const origin = siteOrigin(project, requestHost);
  const entries = [
    ...sitemapEntries(pages, origin),
    ...postEntries(posts, postPageAddress(pages), origin, now),
    ...eventEntries(events, eventPageAddress(pages), origin),
  ];
  const body = entries.map((entry) => {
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

/** Call a store read; anything but a good envelope with an array is null. */
async function readList(reader, projectId) {
  if (typeof reader !== 'function') return null;
  let result;
  try {
    result = await reader(projectId);
  } catch {
    return null;
  }
  return result && result.ok === true && Array.isArray(result.data) ? result.data : null;
}

/**
 * Answer `/robots.txt` or `/sitemap.xml` for a resolved client project.
 *
 * The three reads are injected so the tests need no database. In production
 * they are `listPublishedPagesForProject`, `listPublishedPostsForProject` and
 * `listPublishedEventsForProject`, each returning the store envelope. Any of
 * them failing — or not being passed at all — answers 503, never a shorter
 * sitemap: a sitemap missing every article tells Google they are gone. Posts
 * are read only when the site has a post page, events only when it has an
 * event page: without one they are not listed, so their read cannot matter.
 */
async function serveCrawlFile(res, pathname, project, { listPages, listPosts, listEvents, requestHost = '' } = {}) {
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
    const projectId = String(project?.id || '').trim();
    const pages = await readList(listPages, projectId);
    if (!pages) {
      sendTryLater(res, 'The page list could not be read');
      return true;
    }
    // Posts and events are read only when the site has a page to show them
    // on. Without one they would not be listed anyway, so a failed read there
    // must not take down a pages-only site's sitemap.
    const [posts, events] = await Promise.all([
      postPageAddress(pages) ? readList(listPosts, projectId) : [],
      eventPageAddress(pages) ? readList(listEvents, projectId) : [],
    ]);
    if (!posts) {
      sendTryLater(res, 'The blog posts could not be read');
      return true;
    }
    if (!events) {
      sendTryLater(res, 'The events could not be read');
      return true;
    }
    send(res, 200, 'application/xml; charset=utf-8', buildSitemapXml(project, pages, requestHost, { posts, events }), {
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
  POST_PAGE_SLUG_CANDIDATES,
  postPageAddress,
  eventPageAddress,
  postEntries,
  eventEntries,
  serveCrawlFile,
};
