'use strict';

/**
 * Refuse a state-changing request that another website made a signed-in
 * browser send (SC-1075).
 *
 * Both sign-in cookies used to be SameSite=None, so a browser attached them
 * to a request started by ANY page, and nothing checked where the request came
 * from. A hidden form on any site could then act as whoever was signed in.
 *
 * The rule, in one place:
 *   - GET / HEAD / OPTIONS are never refused here.
 *   - A request with an `Origin` header is allowed only when that origin is the
 *     request's own host or one of the allowed origins (lib: routes/http.js).
 *   - With no `Origin`, a `Sec-Fetch-Site: cross-site` header refuses it.
 *   - With neither header (curl, a server calling a server, a cron job) it
 *     passes: a browser always sends one of the two on a cross-site write, and
 *     a caller that is not a browser holds no victim's cookie to abuse.
 *   - Routes a visitor's browser legitimately posts to from another site are
 *     listed by name below.
 */

const { isOriginAllowed } = require('../routes/http');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const ADMIN_AUTH_PUBLIC = new Set([
  '/api/admin/auth/login',
  '/api/admin/auth/forgot-password',
  '/api/admin/auth/reset-password',
]);

/** Paths that accept a cross-site write by design. Each says who needs it. */
const CROSS_SITE_OK = Object.freeze([
  // Published pages: site bootstrap, booking, polls, bug reports (no session).
  { name: 'public-site', test: (p) => p.startsWith('/api/public/') },
  // Contact form and CRM form modules on a client's site.
  { name: 'contact', test: (p) => p === '/api/contact' },
  { name: 'crm-form-submit', test: (p) => p === '/api/crm/contact-submit' },
  // The client's own admin sign-in page; carries no session yet.
  // Exact paths only: logout, me and any future auth path are NOT exempt.
  { name: 'project-admin-auth', test: (p) => ADMIN_AUTH_PUBLIC.has(p) },
  // The Spirality Tasks module forwards the visitor's own Spirality session.
  { name: 'spirality', test: (p) => p === '/api/spirality' || p.startsWith('/api/spirality/') },
  // Outside services: inbound mail, task webhook. They send no browser Origin.
  // /api/tasks is NOT one: it needs a sign-in like any other path (SC-1019).
  { name: 'webhooks', test: (p) => p.startsWith('/api/webhooks/') },
]);

function hostOf(origin) {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return '';
  }
}

function requestHosts(req) {
  const h = (req && req.headers) || {};
  const out = new Set();
  for (const v of [h.host, h['x-forwarded-host']]) {
    for (const part of String(v || '').split(',')) {
      const t = part.trim().toLowerCase();
      if (t) out.add(t);
    }
  }
  return out;
}

function isCrossSiteExempt(pathname) {
  const p = String(pathname || '');
  return CROSS_SITE_OK.some((r) => r.test(p));
}

/** True when this request must be refused as a cross-site write. */
function isCrossSiteWrite(req, pathname) {
  const method = String((req && req.method) || '').toUpperCase();
  if (SAFE_METHODS.has(method)) return false;
  if (isCrossSiteExempt(pathname)) return false;

  const headers = (req && req.headers) || {};
  const origin = String(headers.origin || '').trim();
  if (origin) {
    if (origin === 'null') return true;
    if (requestHosts(req).has(hostOf(origin))) return false;
    return !isOriginAllowed(origin);
  }
  const site = String(headers['sec-fetch-site'] || '').trim().toLowerCase();
  return site === 'cross-site';
}

module.exports = { isCrossSiteWrite, isCrossSiteExempt, CROSS_SITE_OK };
