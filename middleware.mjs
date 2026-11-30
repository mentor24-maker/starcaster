/**
 * Vercel Edge Middleware — custom-domain public Builder sites at clean URLs.
 *
 * Rewrites browser paths internally to serverless handlers; the address bar
 * stays at / or /{slug}. Must use .mjs (ESM) — see docs/CUSTOM_DOMAIN_PUBLIC_SITES.md.
 *
 * SYSTEM_HOST_RE must stay in sync with lib/publicSiteHosts.js
 *
 * Addresses carried over from a tenant's previous site are redirected here
 * rather than in vercel.json: that file uses `routes`, and Vercel rejects a
 * config carrying both `routes` and `redirects`. See lib/siteRedirects.mjs.
 */

import { rewrite } from '@vercel/functions';
import { resolveSiteRedirect } from './lib/siteRedirects.mjs';

// The admin app lives at app.starcaster.pro. The apex (www. is normalized
// away) and every other starcaster.pro subdomain are tenant hosts — the apex
// is the company's own Builder-built site. Keep in sync with
// lib/publicSiteHosts.js; scripts/builder/publicSiteHosts.test.js fails if
// the two drift.
const SYSTEM_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|.*\.local|.*\.vercel\.app|app\.starcaster\.pro)$/;

function normalizeHost(value) {
  const text = String(value || '').split(',')[0].trim();
  if (!text) return '';
  return text.split(':')[0].toLowerCase().replace(/^www\./, '');
}

function hasFileExtension(pathname) {
  return /\.[a-z0-9]+$/i.test(pathname);
}

// The two files a search engine asks every site for (SC-936). They carry an
// extension, so without this they skipped the rewrite and answered Vercel's
// 404 on every client site. Keep in sync with lib/publicSiteCrawlFiles.js.
const CRAWL_FILE_PATHS = new Set(['/robots.txt', '/sitemap.xml']);

export default async function middleware(request) {
  const url = new URL(request.url);
  const pathname = url.pathname || '/';

  if (pathname.startsWith('/api/')) return;
  if (hasFileExtension(pathname) && !CRAWL_FILE_PATHS.has(pathname)) return;

  const host = normalizeHost(
    request.headers.get('x-forwarded-host') || request.headers.get('host')
  );
  if (!host || SYSTEM_HOST_RE.test(host)) return;

  // An address from the tenant's previous site redirects to where that page
  // lives now. This runs BEFORE the rewrite on purpose: once rewritten, the
  // request is a blank 200 render and there is nothing left to redirect.
  const moved = resolveSiteRedirect(host, pathname);
  if (moved) {
    return Response.redirect(new URL(moved, url.origin), 301);
  }

  const target = new URL(request.url);
  target.pathname = pathname === '/' ? '/api/index' : `/api${pathname}`;

  return rewrite(target);
}

export const config = {
  matcher: [
    '/',
    '/robots.txt',
    '/sitemap.xml',
    '/((?!api/|images/|favicon.ico|.*\\..*).+)',
  ],
};
