'use strict';

/**
 * The <head> tags a client site's FIRST HTML carries (SC-937).
 *
 * Every page on every StarCaster site used to answer with
 * `<title>Loading…</title>`, no description and no canonical: the page is
 * drawn in the browser afterwards, so a crawler's first read of the page was a
 * placeholder. Search Console flagged wavecenter.com for it on 2026-11-29.
 *
 * This module only BUILDS the tags; `routes/publicSitePages.js` looks the page
 * up and puts them into the shell. Keeping the rules here means they are
 * testable with no database (scripts/builder/publicSiteHead.test.js).
 *
 * Three rules worth knowing before changing anything:
 *
 * 1. The canonical address is built from the page's OWN slug and the origin
 *    the sitemap uses (`siteOrigin`), so the canonical and the sitemap entry
 *    for a page are the same string by construction. `/home` and `/` both
 *    canonicalise to `/`.
 * 2. No canonical (and no description) on an address carrying a query that
 *    names content. Blog posts and events are shown on ONE page with
 *    `?post=<slug>` / `?event=<slug>`; a canonical without the query would
 *    tell Google every post is a duplicate of the post-view page, and it would
 *    drop them all. Tracking tags (utm_*, gclid, …) are the exception: those
 *    really are the same page.
 * 3. Anything not known to be fine gets no canonical: a missing page, a private
 *    page, a lookup that failed or ran out of time. No canonical is how every
 *    page was before; a WRONG canonical is worse than none.
 * 4. The one content query with its own head is a PUBLISHED blog post of THIS
 *    project (SC-938): `?post=<slug>` gets the post's SEO title (else its
 *    title), its SEO description (else its excerpt) and a canonical of the
 *    post page plus `?post=<slug>` and nothing else. A draft, another
 *    project's post or no post at all gets rule 2, so a draft's title never
 *    reaches a visitor's HTML.
 */

const { siteOrigin, encodePath, NOT_FOUND_PAGE_SLUG } = require('./publicSiteCrawlFiles');
const { isPublishedPost } = require('./blogDraftPreview');

const DESCRIPTION_MAX = 155;

/** Query parameters that never change what a page shows. */
const TRACKING_PARAM_RE = /^(utm_[a-z0-9_]+|gclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|ref|_ga|_gl)$/i;

function htmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

/**
 * The address a link preview may use for a picture, or '' when there is none
 * a visitor could fetch (rule 5). `origin` makes a site-relative `/...`
 * address absolute; with no origin a relative address is dropped.
 */
function shareImageUrl(value, origin = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    if (!origin) return '';
    if (/^\/api(\/|$)/i.test(raw)) return '';
    return `${origin}${raw}`;
  }
  return '';
}

/** The page address a request means, the way the browser reads it
 *  (`normalizePublicSlug` in components/BuilderPublicSitePage.tsx): no
 *  surrounding slashes, lower case, `.html` dropped, `home` is the root. */
function requestAddress(pathname, search = '') {
  let p = String(pathname || '/').split('?')[0].split('#')[0];
  p = p.replace(/\.html$/i, '');
  const isBootstrap = /^\/(api\/)?_site(\/|$)/.test(p);
  p = p.replace(/^\/api\/_site\/[^/]+/, '').replace(/^\/_site\/[^/]+/, '');
  if (p === '/_site' || p === '/api/_site') p = '/';
  if (isBootstrap) {
    const pathParam = new URLSearchParams(String(search || '')).get('path');
    if (pathParam) p = pathParam.replace(/\.html$/i, '');
  }
  const slug = p.replace(/^\/+/, '').replace(/\/+$/, '').toLowerCase();
  return slug === 'home' ? '' : slug;
}

/** Does the query string ask for something other than the page itself? */
function queryNamesContent(search) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  for (const key of params.keys()) {
    if (key === 'path') continue; // the bootstrap path carries the address itself
    if (!TRACKING_PARAM_RE.test(key)) return true;
  }
  return false;
}

/** The post slug a `?post=` address names, or '' when it names none. */
function postSlugFromSearch(search) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  return String(params.get('post') || '').trim();
}

/** Plain text of a field that may carry HTML (an excerpt often does). */
function plainText(value) {
  const text = decodeEntities(String(value || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' '));
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Is this post one a visitor of this project may see? Published, and stamped
 * with this project's id. A post with no project stamp is not counted as this
 * project's: a wrong post's title is worse than none.
 */
function isVisiblePostOf(post, project) {
  if (!post || !isPublishedPost(post)) return false;
  const postProject = String(post.projectId || post.project_id || '').trim();
  const projectId = String(project?.id || '').trim();
  return Boolean(postProject && projectId && postProject === projectId);
}

/**
 * `About | WaveCenter`. The home page is the site name alone (its page name
 * if the site has none). A page whose name already carries the site name is
 * used as it is, so "WaveCenter | Dane of Earth" does not become
 * "WaveCenter | Dane of Earth | WaveCenter".
 */
function buildTitle({ pageName = '', siteName = '', isHome = false } = {}) {
  const page = String(pageName || '').replace(/\s+/g, ' ').trim();
  const site = String(siteName || '').replace(/\s+/g, ' ').trim();
  if (isHome) return site || page;
  if (!page) return site;
  if (!site) return page;
  if (page.toLowerCase().includes(site.toLowerCase())) return page;
  return `${page} | ${site}`;
}

/** A section that is a live link to a saved section is frame (header,
 *  footer) — the same test as `isFrameSection` in
 *  lib/builder-client/builder-template-frame.ts. A footer's text is not what
 *  the page is about. */
function isFrameSection(section) {
  return Boolean(section && section.canonical === true && section.savedSectionId);
}

const COLUMN_ORDER = { main: 0, left: 0, center: 1, middle: 1, right: 2 };

function isHidden(item) {
  return Boolean(item && (item.isPrivate === true || item.hidden === true));
}

/** Plain text of a text module's HTML with its headings left out — the
 *  heading is usually the page's title said again, and a description is the
 *  first paragraph. */
function paragraphText(html) {
  const text = decodeEntities(String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<h[1-6][\s\S]*?<\/h[1-6]>/gi, ' ')
    .replace(/<[^>]*>/g, ' '));
  return text.replace(/\s+/g, ' ').trim();
}

/** Cut to at most `max` characters on a word boundary, with an ellipsis when
 *  anything was cut. */
function clip(text, max = DESCRIPTION_MAX) {
  if (text.length <= max) return text;
  const room = text.slice(0, max - 1);
  const lastSpace = room.lastIndexOf(' ');
  const cut = (lastSpace > max * 0.6 ? room.slice(0, lastSpace) : room).replace(/[\s,;:.\-–—]+$/, '');
  return `${cut}…`;
}

/**
 * The first ~155 characters of the page's first text module (body sections
 * only, columns read left to right), or '' when the page has no text. '' means
 * "leave the tag out", never an empty or invented description.
 */
function buildDescription(page) {
  const sections = Array.isArray(page?.layoutSections) ? page.layoutSections : [];
  for (const section of sections) {
    if (!section || isFrameSection(section) || isHidden(section)) continue;
    const modules = (Array.isArray(section.modules) ? section.modules : [])
      .map((module, index) => ({ module, index }))
      .sort((a, b) => {
        const ca = COLUMN_ORDER[String(a.module?.column || 'main')] ?? 3;
        const cb = COLUMN_ORDER[String(b.module?.column || 'main')] ?? 3;
        return ca - cb || a.index - b.index;
      });
    for (const { module } of modules) {
      if (!module || isHidden(module)) continue;
      if (String(module.type || '').toLowerCase() !== 'text') continue;
      const text = paragraphText(module.text);
      if (text) return clip(text);
    }
  }
  return '';
}

/**
 * Everything the shell needs, as plain values (not yet HTML).
 *
 *   project   the resolved project: { name, domain }
 *   page      the page record, or null when there is none / it was not read
 *   lookup    'found' | 'missing' | 'private' | 'failed'
 *   pathname, search, requestHost   from the request
 */
function buildHeadInfo({ project, page = null, lookup = 'failed', pathname = '/', search = '', requestHost = '', post = null } = {}) {
  const siteName = String(project?.name || '').trim();
  const address = requestAddress(pathname, search);
  const isHome = address === '';
  const origin = siteOrigin(project, requestHost);
  const logo = shareImageUrl(project?.logoDataUrl || project?.logo_data_url, origin);
  const share = { siteName, ogType: 'website', image: logo };

  if (lookup !== 'found' || !page) {
    return {
      ...share,
      title: siteName,
      description: '',
      canonical: '',
      // Only a page that is known NOT to exist is kept out of the index. A
      // lookup that failed says nothing about the page, and the root with no
      // page shows "coming soon", which is not an error either.
      noindex: lookup === 'missing' && !isHome,
    };
  }

  let pageSlug = String(page.slug ?? '').trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (pageSlug === 'home') pageSlug = '';
  const pageIsHome = pageSlug === '';
  const title = buildTitle({ pageName: page.name, siteName, isHome: pageIsHome });

  if (pageSlug === NOT_FOUND_PAGE_SLUG) {
    return { ...share, title: siteName || title, description: '', canonical: '', noindex: true };
  }

  // A published post of this project, opened on its post page (rule 4).
  const postSlug = postSlugFromSearch(search);
  if (postSlug && isVisiblePostOf(post, project)
    && String(post.slug || '').trim().toLowerCase() === postSlug.toLowerCase()) {
    const postName = plainText(post.seoTitle) || plainText(post.title);
    const postDescription = plainText(post.seoDescription) || plainText(post.excerpt);
    const base = pageIsHome ? `${origin}/` : `${origin}/${encodePath(pageSlug)}`;
    return {
      ...share,
      ogType: 'article',
      image: shareImageUrl(post.featuredImageUrl || post.featured_image_url, origin) || logo,
      title: postName ? buildTitle({ pageName: postName, siteName, isHome: false }) : title,
      // Both blank: no description, as rule 2 gives this address. The post
      // page's own text is the same on every post, so it is not this post's.
      description: postDescription ? clip(postDescription) : '',
      canonical: origin ? `${base}?post=${encodeURIComponent(String(post.slug).trim())}` : '',
      noindex: false,
      post: true,
    };
  }

  const content = queryNamesContent(search);
  const canonical = !origin || content
    ? ''
    : (pageIsHome ? `${origin}/` : `${origin}/${encodePath(pageSlug)}`);

  return {
    ...share,
    title,
    description: content ? '' : buildDescription(page),
    canonical,
    noindex: false,
  };
}

/**
 * The link preview tags (rule 5), escaped, one per line. Every value is one
 * the page's own head already carries, so the card and the page agree.
 */
function renderShareTags(info) {
  const lines = [];
  const meta = (attr, key, value) => lines.push(`<meta ${attr}="${key}" content="${htmlEscape(value)}" />`);
  const title = String(info?.title || '');
  const image = String(info?.image || '');
  if (title) meta('property', 'og:title', title);
  if (info?.description) meta('property', 'og:description', info.description);
  if (info?.canonical) meta('property', 'og:url', info.canonical);
  if (info?.siteName) meta('property', 'og:site_name', info.siteName);
  meta('property', 'og:type', info?.ogType === 'article' ? 'article' : 'website');
  if (image) meta('property', 'og:image', image);
  meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary');
  if (title) meta('name', 'twitter:title', title);
  if (info?.description) meta('name', 'twitter:description', info.description);
  if (image) meta('name', 'twitter:image', image);
  return lines;
}

/** The tags, escaped, one per line. */
function renderHeadTags(info) {
  const lines = [];
  if (info?.description) lines.push(`<meta name="description" content="${htmlEscape(info.description)}" />`);
  if (info?.canonical) lines.push(`<link rel="canonical" href="${htmlEscape(info.canonical)}" />`);
  if (info?.noindex) lines.push('<meta name="robots" content="noindex" />');
  lines.push(...renderShareTags(info));
  return lines;
}

/**
 * Put the head into the shell's HTML: the `<title>` is replaced (whatever the
 * template says), the other tags go just before `</head>`. Returns the shell
 * unchanged if it has no `</head>`.
 */
function applyHeadToShell(html, info) {
  let out = String(html || '');
  const title = `<title>${htmlEscape(info?.title || '')}</title>`;
  if (/<title>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, () => title);
  } else {
    out = out.replace('</head>', () => `  ${title}\n</head>`);
  }
  const tags = renderHeadTags(info);
  if (tags.length) {
    out = out.replace('</head>', () => `  ${tags.join('\n  ')}\n</head>`);
  }
  return out;
}

module.exports = {
  DESCRIPTION_MAX,
  htmlEscape,
  requestAddress,
  queryNamesContent,
  postSlugFromSearch,
  isVisiblePostOf,
  buildTitle,
  buildDescription,
  buildHeadInfo,
  shareImageUrl,
  renderShareTags,
  renderHeadTags,
  applyHeadToShell,
};
