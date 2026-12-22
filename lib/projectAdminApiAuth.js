'use strict';

/**
 * Tenant admin + public tenant site API auth helpers.
 *
 * Project admins on custom domains use app_admin_session (not platform app_session).
 * Public tenant pages read blog/CRM/theme data with X-Project-ID only.
 */

const { resolvePublicProjectForRequest } = require('./publicSiteHostBinding');

function readSearchParams(req) {
  try {
    if (req && req.url) {
      return new URL(String(req.url), 'https://site.local').searchParams;
    }
  } catch {
    /* ignore */
  }
  return new URLSearchParams();
}

/** Platform-only prefixes — never synthesize project-admin auth for these. */
const PROJECT_ADMIN_SESSION_DENY_PREFIXES = Object.freeze([
  '/api/auth',
  '/api/admin/auth',
  '/api/admin/platform-users',
  '/api/public/',
  '/api/acquire',
  '/api/promote',
  // The old leads address, served by the contacts store like /api/contacts
  // below; '/api/promote' does not match it (SC-1057).
  '/api/promo-leads',
  '/api/settings',
  // The OpenClaw relay is served by routes/settings.js and spends the
  // platform's own key (SC-1055).
  '/api/openclaw',
  '/api/tasks',
  '/api/observe',
  '/api/anthropic-cost',
  '/api/platform-screenshots',
  '/api/config',
  '/api/channels',
  '/api/engage',
  // YouTube outreach comments as the agency's own accounts (Dane of Earth
  // first). Same reasoning as /api/engage: a client's site admin never steers it.
  '/api/youtube-outreach',
  // The Outreach overview reads every one of those channels at once.
  '/api/outreach',
  // The sign-in window opens a project's signed-in browser on the Mac Mini
  // (docs/LIVE_BROWSER_VIEW.md §4): Starcaster project owners and admins only.
  '/api/browser-view',
  // Studio reads every recording's transcript, approves cuts that upload to
  // YouTube and sets the daily AI spend limit on the Mac Mini's worker: the
  // agency's own resources, never a client site admin's (SC-1100).
  '/api/studio',
  '/api/contacts',
  // The other addresses routes/contacts.js serves: the agency's audience lists,
  // its campaigns, and the personas matched to contacts. Only agency screens
  // call them, and they are kept out for the same reason as '/api/contacts'
  // (SC-1103).
  '/api/contact-personas',
  '/api/segments',
  '/api/campaigns',
  '/api/activity-log',
  // The activity list is the agency's own outreach reading (SC-1133), never a
  // client site admin's: nothing about a client's visitors lives in it.
  '/api/activity-items',
  '/api/activity-tags',
  '/api/roger',
  '/api/projects',
  // Site Import is Alphire-staff-only (ratified decision 3): it captures
  // un-reviewed third-party sites, so tenant admins never see it.
  '/api/site-import',
  // Site Export hands over every page and draft post in one file — staff only.
  '/api/site-export',
  // Theme Wizard is agency-only for v1 (spec §2). It spends model tokens and
  // its apply step rewrites every page in the project, so the guardrail goes
  // in now rather than when tenants are eventually let in.
  '/api/builder/theme-wizard',
  // Assets › Context is reference material our agent sessions read (SC-808,
  // SC-810): text a client's site admin wrote must never reach them.
  '/api/context',

  // ── Asset endpoints a tenant admin does NOT get ──────────────────────────
  //
  // Most of /api/assets IS a tenant admin's own media and stays reachable —
  // that is what the Media Manager module runs on. These are the exceptions,
  // and the line between them is whose resources get spent, not whose data
  // gets touched. Everything below either bills the platform or reaches into
  // an Alphire-owned third-party account.
  //
  // AI generation bills Alphire's model account per call, and nothing caps a
  // tenant's use of it. Covers /generate, /generate/status, /generate/cancel.
  '/api/assets/generate',
  // Stock video search runs on a platform API key with a shared quota; one
  // tenant could exhaust it for every other tenant.
  '/api/assets/video/',
  // These three reach Alphire's own Google Drive with Alphire's credentials.
  // A tenant admin uploading there would be writing into the agency's Drive.
  '/api/assets/upload-google-drive',
  '/api/assets/import-drive-folder',
  '/api/assets/drive-file/',
  // Server-side image processing (sharp/sips) on platform compute, per asset
  // and unbounded. The Media Manager module does not need it; if a tenant
  // feature ever does, that is a decision to make with the feature.
  '/api/assets/bulk-resize',
  // Platform marketing tooling — pours asset fields into draft tweets on
  // Alphire's own channels. Not a tenant surface.
  '/api/assets/import-from-fields',
]);

function isPublicCrmRoute(pathname, method) {
  const requestMethod = String(method || '').toUpperCase();
  return (pathname === '/api/crm/contact-submit' && requestMethod === 'POST')
    || (/^\/api\/crm\/forms\/[^/]+$/.test(pathname) && requestMethod === 'GET')
    // SECURITY: public (SC-964). Returns only the signed current time.
    || (pathname === '/api/crm/form-stamp' && requestMethod === 'GET');
}

/**
 * Is this `?by=` value a by-slug lookup? The ONE place that decides, read by
 * this file's public-route test and by the blog and events handlers, so the
 * route test and the handler can never read the same address two ways (a
 * lowercased test and an exact handler once let `?by=SLUG` look public, then
 * fall through to a by-id read that skipped the published check).
 */
function isBySlugParam(value) {
  return String(value || '').trim().toLowerCase() === 'slug';
}

/**
 * Read-only routes public tenant pages may call without login.
 * Requires a valid X-Project-ID bound to the request host.
 */
function isPublicTenantContentReadRoute(pathname, method, req) {
  const requestMethod = String(method || '').toUpperCase();
  if (requestMethod !== 'GET' && requestMethod !== 'HEAD') return false;

  if (pathname === '/api/blog/posts') {
    const status = String(readSearchParams(req).get('status') || '').trim().toLowerCase();
    return status === 'published';
  }
  if (/^\/api\/blog\/posts\/[^/]+$/.test(pathname)) {
    return isBySlugParam(readSearchParams(req).get('by'));
  }
  if (pathname === '/api/blog/categories' || /^\/api\/blog\/categories\/[^/]+$/.test(pathname)) return true;

  /*
   * EVENTS — the public calendar's read path, and nothing more.
   *
   * Deliberately the same two openings the blog has, for the same reason: a
   * visitor on a tenant site has no login, and a calendar that cannot be read
   * without one is not a public calendar. Both are narrow:
   *
   *   - the LIST only when it explicitly asks for published events, so an
   *     unauthenticated caller cannot ask for drafts by leaving the filter off;
   *   - a SINGLE event only by slug, and routes/events.js additionally refuses
   *     any event that is not published when there is no session — a draft or a
   *     cancelled-but-unpublished event 404s to a visitor.
   *
   * Everything else about /api/events — creating, editing, deleting, and the
   * unfiltered list the admin manager uses — still requires a session.
   */
  if (pathname === '/api/events') {
    const status = String(readSearchParams(req).get('status') || '').trim().toLowerCase();
    return status === 'published';
  }
  if (/^\/api\/events\/[^/]+$/.test(pathname)) {
    return isBySlugParam(readSearchParams(req).get('by'));
  }
  /*
   * EVENT CATEGORIES — the calendar's venue names and colours (task 86bbzt25g).
   * The list only: a visitor's calendar draws its legend from it, and every
   * name and colour in it is painted on the page anyway. routes/eventCategories.js
   * strips it to id/name/colour/order for a caller with no session. Creating,
   * renaming, recolouring and deleting still need one, and so does a single
   * category by id, which no public module asks for.
   */
  if (pathname === '/api/event-categories') return true;
  /*
   * BLOG RELATIONS — one post's hand-picked related list, and nothing more.
   *
   * The blog-related-posts module renders on a PUBLISHED tenant page, where
   * the visitor has no login. Without this opening the module's hand-picked
   * mode 401s for every visitor, so the Relate Checked button in the blog
   * links manager would write rows that nothing on a live site can ever read.
   *
   * Narrow on purpose, matching the blog and events shape above: only the
   * single-post form. The unfiltered list — every relation in the project —
   * still needs a session, so an unauthenticated caller cannot enumerate the
   * whole graph by leaving the filter off.
   */
  if (pathname === '/api/blog/relations') {
    return Boolean(String(readSearchParams(req).get('postId') || '').trim());
  }
  if (pathname === '/api/messaging/tags' || pathname === '/api/messaging/topics') return true;
  if (pathname === '/api/community-assets') return true;
  if (pathname === '/api/builder/themes') return true;
  if (/^\/api\/polls(\/|$)/.test(pathname)) return true;
  if (pathname === '/api/blog/card-template') return true;

  return false;
}

function acceptsProjectAdminSession(pathname, options = {}) {
  const path = String(pathname || '');
  if (!path.startsWith('/api/')) return false;
  if (options.isPublicCrmRoute) return false;
  if (isPublicTenantContentReadRoute(path, options.method, options.req)) return false;
  if (path === '/api/contact' || path === '/api/debug-routes') return false;

  for (const prefix of PROJECT_ADMIN_SESSION_DENY_PREFIXES) {
    if (path.startsWith(prefix)) return false;
  }

  return true;
}

/**
 * Mint a project context for an unauthenticated public tenant page.
 *
 * These are reads of already-public content, but this is also what lets the
 * request past the 401 in routes/index.js — so it uses the verifying resolver
 * rather than the read-only host check. On a system host that means a
 * fabricated X-Project-ID now gets no context (and therefore a 401) instead of
 * an empty 200 pretending a tenant exists.
 */
async function resolvePublicTenantProjectContext(req) {
  const projectId = String(req.headers['x-project-id'] || '').trim();
  if (!projectId) return null;

  const bind = await resolvePublicProjectForRequest(req, projectId);
  if (!bind.ok) return null;

  const scopedId = bind.projectId;
  return {
    project: { id: scopedId },
    projects: [{ id: scopedId }],
    membership: null,
    resolvedFrom: 'public_tenant_header',
  };
}

module.exports = {
  isBySlugParam,
  PROJECT_ADMIN_SESSION_DENY_PREFIXES,
  acceptsProjectAdminSession,
  isPublicCrmRoute,
  isPublicTenantContentReadRoute,
  resolvePublicTenantProjectContext,
};
