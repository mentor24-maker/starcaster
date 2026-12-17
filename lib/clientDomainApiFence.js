'use strict';

/**
 * Which API calls a CLIENT'S OWN web address may answer (SC-943).
 *
 * The admin app lives on the system hosts (app.starcaster.pro, localhost,
 * *.local, *.vercel.app — `isSystemHost` in lib/publicSiteHosts.js). Every
 * other host is a client's public site, and until this fence every admin
 * route ALSO answered there: anyone holding a StarCaster sign-in for that
 * address could reach Settings, Projects, Observe and the rest through
 * brandonmarinoff.com. A client's domain should only serve what its public
 * site uses, so on a client host every `/api/` path falls into one of three
 * verdicts:
 *
 *   PUBLIC         — something a visitor's browser calls on a published page
 *                    (the list below). Passes the fence; the route's own
 *                    rules still apply.
 *   PROJECT_ADMIN  — a path the client's OWN admin pages use (Builder pages
 *                    made of admin-* modules, docs/TENANT_ADMIN_SCAFFOLD.md),
 *                    signed in with a project-admin session. Passes only for a
 *                    request carrying that session; routes/index.js then
 *                    validates it and ignores any StarCaster `app_session`,
 *                    so a StarCaster sign-in alone never opens it.
 *   FENCED         — everything else: answered 403 before any sign-in is read.
 *
 * The PUBLIC list is built from the same predicates the dispatcher's 401
 * exemptions use (routes/index.js imports them from here), so the two cannot
 * drift apart. That also bounds the risk: a visitor has no session, so a path
 * that is not on this list already answered 401 to every visitor before the
 * fence existed. The fence takes nothing away from a visitor; it only stops
 * a session from reaching admin routes through a client's address.
 *
 * Deliberately NOT allowed: webhooks (`/api/tasks`), cron, OAuth callbacks,
 * Resend inbound mail and invitation checks. Outside services and invitees
 * reach those on a system host, never on a client's domain.
 *
 * The address an outside service must call is `https://app.starcaster.pro`.
 * It is the only production system host. `www.starcaster.pro` and the bare
 * `starcaster.pro` are NOT system hosts: the bare one redirects to `www`, and
 * `www` is answered by this fence with 403 CLIENT_DOMAIN_API_FENCED. "The
 * StarCaster addresses" used to stand here and let `www` read as correct, so
 * Resend's inbound-mail webhook was set up on it and silently refused from
 * 2026-11-30 (SC-1046, SC-1047). Never fix a refused caller by loosening this
 * fence; move the caller to app.starcaster.pro.
 */

const { isPublicCrmRoute, isPublicTenantContentReadRoute, acceptsProjectAdminSession } = require('./projectAdminApiAuth');

const PUBLIC = 'public';
const PROJECT_ADMIN = 'project-admin';
const FENCED = 'fenced';

const FENCE_MESSAGE = 'This address only serves the public site.';
const FENCE_CODE = 'CLIENT_DOMAIN_API_FENCED';

/** Same cookie name routes/projectAdmin.js sets on a project-admin sign-in. */
const ADMIN_SESSION_COOKIE_NAME = 'app_admin_session';

function upper(method) {
  return String(method || '').toUpperCase();
}

// ── The dispatcher's own exemptions, shared with routes/index.js ───────────

/** The uptime probe: answers a fixed "API is up" and reads nothing. */
function isPingRoute(pathname, method) {
  return pathname === '/api/ping' && upper(method) === 'GET';
}

/** The public-site family: site and page lookup, fonts, favicon, booking and
 *  booking manage, bug reports, game level events (routes/publicSite*.js). */
function isPublicSiteRoute(pathname) {
  return String(pathname || '').startsWith('/api/public/');
}

/** The contact form module's submit. */
function isPublicContactSubmit(pathname, method) {
  return pathname === '/api/contact' && upper(method) === 'POST';
}

/** The Spirality Tasks module on a client's site; every call forwards the
 *  visitor's own Spirality session (see routes/index.js). */
function isSpiralityRoute(pathname) {
  return pathname === '/api/spirality' || String(pathname || '').startsWith('/api/spirality/');
}

/** The client's own admin sign-in, sign-out, "who am I" and password reset
 *  (routes/projectAdmin.js). Must answer before any session exists. */
function isProjectAdminAuthRoute(pathname) {
  return String(pathname || '').startsWith('/api/admin/auth');
}

/** A provider's return address (the paths routes/index.js lets through unsigned-in). */
function isOAuthReturnPath(pathname) {
  const registry = require('./connections/registry');
  return pathname === '/api/promote/social/facebook/oauth/callback'
    || pathname === registry.getEntry('x')?.adapter?.callbackPath
    || require('./connections/redirectCallback').isGenericCallbackPath(pathname);
}

/**
 * Everything a visitor's browser may call on a client's domain. One entry
 * per public feature, each naming who needs it.
 */
const PUBLIC_ROUTES = Object.freeze([
  // Uptime monitors and the deploy check ping whichever address they watch.
  { name: 'ping', test: (p, m) => isPingRoute(p, m) },
  // Public site bootstrap, pages, fonts, favicon, booking, booking manage,
  // bug reports and game level events.
  { name: 'public-site', test: (p) => isPublicSiteRoute(p) },
  // The contact form module posts here.
  { name: 'contact', test: (p, m) => isPublicContactSubmit(p, m) },
  // CRM form modules: read the form's fields, post a submission.
  { name: 'crm-forms', test: (p, m) => isPublicCrmRoute(p, m) },
  // Blog, events, event categories, tags/topics, community assets, themes,
  // polls and the blog card template, as the published modules read them.
  { name: 'tenant-content-reads', test: (p, m, req) => isPublicTenantContentReadRoute(p, m, req) },
  // The Spirality Tasks module.
  { name: 'spirality', test: (p) => isSpiralityRoute(p) },
  // A provider sign-in finishing on the address it STARTED on (Facebook,
  // Instagram, X, Google Calendar). The app's return address sends the browser
  // back here so the cookie set at the start can be checked; the route itself
  // refuses without a signed state and that cookie, exactly as on the app.
  { name: 'oauth-return', test: (p, m) => upper(m) === 'GET' && isOAuthReturnPath(p) },
  // The client's own admin sign-in page (admin-login module).
  { name: 'project-admin-auth', test: (p) => isProjectAdminAuthRoute(p) },
]);

/** True when the request carries a project-admin credential: the session
 *  cookie, or the bearer token the admin modules send as its backup
 *  (lib/builder-client/public-admin-session.ts). Presence only — the
 *  dispatcher validates it, and refuses with the fence if it is not one. */
function hasProjectAdminCredential(req) {
  const headers = (req && req.headers) || {};
  const cookieHeader = String(headers.cookie || '');
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === ADMIN_SESSION_COOKIE_NAME && part.slice(eq + 1).trim()) return true;
  }
  const authHeader = String(headers.authorization || '').trim();
  return authHeader.toLowerCase().startsWith('bearer ') && Boolean(authHeader.slice(7).trim());
}

/** PUBLIC, PROJECT_ADMIN or FENCED for an `/api/` path on a client's host. */
function classifyClientDomainApiRequest(pathname, method, req) {
  const p = String(pathname || '');
  for (const route of PUBLIC_ROUTES) {
    if (route.test(p, method, req)) return PUBLIC;
  }
  const isCrm = isPublicCrmRoute(p, method);
  if (acceptsProjectAdminSession(p, { isPublicCrmRoute: isCrm, method, req })) return PROJECT_ADMIN;
  return FENCED;
}

/**
 * Whether this `/api/` call may be answered on a client's domain at all.
 * A project-admin path passes only when the request carries a project-admin
 * credential; a StarCaster `app_session` does not count.
 */
function isApiPathAllowedOnClientDomain(pathname, method, req) {
  const verdict = classifyClientDomainApiRequest(pathname, method, req);
  if (verdict === PUBLIC) return true;
  if (verdict === PROJECT_ADMIN) return hasProjectAdminCredential(req);
  return false;
}

module.exports = {
  PUBLIC,
  PROJECT_ADMIN,
  FENCED,
  FENCE_MESSAGE,
  FENCE_CODE,
  PUBLIC_ROUTES,
  isPingRoute,
  isPublicSiteRoute,
  isPublicContactSubmit,
  isSpiralityRoute,
  isProjectAdminAuthRoute,
  hasProjectAdminCredential,
  classifyClientDomainApiRequest,
  isApiPathAllowedOnClientDomain,
};
