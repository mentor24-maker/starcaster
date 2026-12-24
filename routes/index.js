'use strict';

/**
 * routes/index.js
 * Central API dispatcher. Single source of truth for all routes.
 *
 * Both entry points import from here:
 *   - server.js          (local dev, Node HTTP server)
 *   - api/[...slug].js   (Vercel serverless)
 *
 * ── Adding a new route module ──────────────────────────────────────────────
 *   1. Create routes/myModule.js exporting { handle, manifest }
 *      manifest shape: { id: string, label: string, prefixes: string[] }
 *   2. Import it below and add it to ROUTE_MODULES — that's it.
 *      Do NOT add routes to server.js or api/[...slug].js directly.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * Rate limiting:
 *   A global ceiling is checked on every request here before routing.
 *   Per-endpoint limits are checked inside individual route handlers
 *   for expensive operations (acquire, openclaw, import).
 */

const { runWithScope } = require('../lib/requestScopeContext');
const { isCrossSiteWrite } = require('../lib/crossSiteGuard');
const { sendJson, sendErr, setCors, getUrlObj, normalizeApiPathname, getClientHost, sendAuthCheckUnavailable } = require('./http');
const { isSystemHost } = require('../lib/publicSiteHosts');
const clientDomainApiFence = require('../lib/clientDomainApiFence');
const { handleProjectDelete } = require('../lib/projectDeleteHandler');
const { checkLimit } = require('../lib/rateLimiter');
const { getProviderValues } = require('../lib/apiSettings');
const { getUserFromSessionToken, getAuthSession, AuthCheckUnavailableError } = require('../lib/authStore');
const { getAdminSession } = require('../lib/projectAdminStore');
const { resolveCurrentProject } = require('../lib/projectsStore');
const connectionsRegistry = require('../lib/connections/registry');
const { isGenericCallbackPath: isGenericConnectionCallback } = require('../lib/connections/redirectCallback');
const { requireProjectContext } = require('../lib/requireProjectContext');
const {
  acceptsProjectAdminSession,
  isPublicCrmRoute: isPublicCrmRouteForAuth,
  isPublicTenantContentReadRoute,
  resolvePublicTenantProjectContext,
} = require('../lib/projectAdminApiAuth');

const auth        = require('./auth');
const projectAdmin = require('./projectAdmin');
const projectSupport = require('./projectSupport');
const projectShares = require('./projectShares');
const inboundEmailSettings = require('./inboundEmailSettings');
const projectRedirects = require('./projectRedirects');
const projects    = require('./projects');
const invitations = require('./invitations');
const settings    = require('./settings');
const aiProviders = require('./aiProviders');
const acquire     = require('./acquire');
const promoLeads  = require('./promoLeads');
const assets      = require('./assets');
const assetRenditions = require('./assetRenditions');
const channels    = require('./channels');
const connections = require('./connections');
const contacts    = require('./contacts');
const activityLog = require('./activityLog');
const config      = require('./config');
const messaging   = require('./messaging');
const engage      = require('./engage');
const publish     = require('./publish');
const builder     = require('./builder');
const seoAltText  = require('./seoAltText');
const communityAssets = require('./communityAssets');
const observe     = require('./observe');
const aiQuota     = require('./aiQuota');
const tasks       = require('./tasks');
const polls       = require('./polls');
const platformScreenshots = require('./platformScreenshots');
const crm         = require('./crm');
const booking     = require('./booking');
const bookingPublic = require('./bookingPublic');
const bookingManage = require('./bookingManage');
const crmUnsubscribe = require('./crmUnsubscribe');
const bookingReminders = require('./bookingReminders');
const blog        = require('./blog');
const events      = require('./events');
const youtubeOutreach = require('./youtubeOutreach');
const substackNotes = require('./substackNotes');
const redditComments = require('./redditComments');
const substackMiner = require('./substackMiner');
const socialContacts = require('./socialContacts');
const activityItems = require('./activityItems');
const outreach    = require('./outreach');
const browserView = require('./browserView');
const eventCategories = require('./eventCategories');
const eventHarvest = require('./eventHarvest');
const admin       = require('./admin');
const associations = require('./associations');
const siteImport  = require('./siteImport');
const siteExport  = require('./siteExport');
const themeWizard = require('./themeWizard');
const themeUsage  = require('./themeUsage');
const builderPageLinks = require('./builderPageLinks');
const newsHeadlines = require('./newsHeadlines');
const wordCloudWeights = require('./wordCloudWeights');
const wordCloudRelated = require('./wordCloudRelated');
const wordCloudPageText = require('./wordCloudPageText');
const fonts       = require('./fonts');
const context     = require('./context');
const publicSite  = require('./publicSite');
const spirality   = require('./spirality');
const inboundEmail = require('./inboundEmail');
const anthropicCost = require('./anthropicCost');
const phoebeDoor = require('./phoebeDoor');

// Route modules are tried in order — first match wins.
// Put more specific / higher-traffic modules first.
const ROUTE_MODULES = [
  // One exact path, '/api/webhooks/resend/inbound', that no other module claims.
  inboundEmail,
  anthropicCost,
  // Phoebe's one door (SC-1007): only paths under /api/phoebe/.
  phoebeDoor,
  admin,
  auth,
  projectAdmin,
  projectSupport,
  // Ahead of `projects`, which answers 404 to any /api/projects path it does
  // not know — '/api/projects/:id/shares' would never arrive otherwise. It
  // also owns '/api/builder/shared', well ahead of `builder`.
  projectShares,
  // Same reason: '/api/projects/:id/inbound-email' (SC-928).
  inboundEmailSettings,
  // Same reason: '/api/projects/:id/redirects' (SC-957).
  projectRedirects,
  projects,
  invitations,
  // Ahead of `settings`, which owns the wider '/api/settings' prefix.
  aiProviders,
  settings,
  // Ahead of `acquire`: it owns the narrower '/api/acquire/substack-miner'
  // prefix, the same arrangement as substackNotes and engage below.
  substackMiner,
  acquire,
  promoLeads,
  // Ahead of `assets` on purpose: both claim '/api/assets/*'. `assets` falls
  // through today on paths it does not recognise, but the day it grows a
  // catch-all the sweep endpoints would start failing with nothing to point at.
  assetRenditions,
  assets,
  associations,
  channels,
  connections,
  contacts,
  // Ahead of `engage`: it owns the narrower '/api/engage/substack-notes'
  // prefix. engage falls through with `false` on paths it does not know today,
  // so either order works — matching first removes the dependency.
  substackNotes,
  // Ahead of `engage` for the same reason: '/api/engage/reddit-comments'.
  redditComments,
  // Ahead of `engage` for the same reason: '/api/engage/social-contacts'.
  socialContacts,
  // '/api/activity-items' and '/api/activity-tags' (SC-1133): distinct from
  // '/api/activity-log', which `activityLog` owns.
  activityItems,
  engage,
  // Ahead of `builder` on purpose. Both claim '/api/builder/*'; builder
  // currently falls through with `false` on paths it doesn't recognise, so
  // either order works today — but the day builder grows a catch-all 405, the
  // wizard's routes would start 405-ing with nothing to point at. Matching
  // first costs nothing and removes the dependency.
  themeWizard,
  // Ahead of `builder`: both claim '/api/builder/*', and publish owns the
  // narrower '/api/builder/publish' prefix.
  publish,
  // Ahead of `builder` for the same reason: it owns one path under
  // '/api/builder/themes/<id>/', which builder's one-segment regex ignores
  // today and would 405 the day it grows a catch-all.
  themeUsage,
  // Ahead of `builder` for the same reason: it owns '/api/builder/page-links/'.
  builderPageLinks,
  // Ahead of `builder` (it owns '/api/builder/news-headlines') and of
  // `publicSite` (it owns '/api/public/news-headlines'), which would answer 404.
  newsHeadlines,
  // Ahead of `builder` (it owns '/api/builder/word-cloud-weights', SC-1148).
  wordCloudWeights,
  // Ahead of `builder` (it owns '/api/builder/word-cloud-related', SC-1150).
  wordCloudRelated,
  // Ahead of `builder` (it owns '/api/builder/word-cloud-pages', SC-1149).
  wordCloudPageText,
  builder,
  siteImport,
  siteExport,
  fonts,
  context,
  seoAltText,
  communityAssets,
  messaging,
  activityLog,
  observe,
  aiQuota,
  config,
  platformScreenshots,
  tasks,
  polls,
  crm,
  // Booking reminders (SC-914) ahead of booking, which would answer
  // /api/booking/calendars/:id/reminders with a 405.
  bookingReminders,
  booking,
  // The visitor's booking door (SC-911). Ahead of publicSite, which owns the
  // rest of /api/public and would answer this path 404.
  // bookingManage (SC-912) first: it owns /api/public/booking/manage, which
  // bookingPublic would otherwise answer 404.
  bookingManage,
  // The emailed Unsubscribe link (SC-1143): ahead of publicSite, which would answer it 404.
  crmUnsubscribe,
  bookingPublic,
  blog,
  events,
  youtubeOutreach,
  outreach,
  browserView,
  eventCategories,
  eventHarvest,
  publicSite,
  spirality,
];

function maskSecret(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.length <= 8) return '********';
  return `${text.slice(0, 4)}...${text.slice(-4)}`;
}

function providerDebug(provider, envVar) {
  const fromEnv = String(process.env[envVar] || '').trim();
  const fromStore = String(getProviderValues(provider)?.api_key || '').trim();
  const selected = fromEnv || fromStore;
  const source = fromEnv ? 'env' : (fromStore ? 'settings' : 'none');
  return {
    provider,
    configured: Boolean(selected),
    source,
    key_hint: maskSecret(selected),
  };
}

const CRON_PATHS = new Set([
  '/api/engage/youtube-comment-agents/run-due',
  '/api/promote/social/posts/publish-due',
  '/api/engage/social/posts/publish-due',
  '/api/support/bug-reports/sweep-orphans',
  '/api/youtube-outreach/run-due',
  '/api/engage/substack-notes/run-due',
  '/api/engage/substack-notes/watch-content',
  '/api/acquire/substack-miner/read-notes-due',
  '/api/acquire/substack-miner/read-posts-due',
  '/api/outreach/youtube/conversations/read-due',
  '/api/ai-quota/check',
  '/api/observe/usage-logs/prune',
  '/api/booking/reminders/run-due',
  '/api/anthropic-cost/refresh',
]);

// Only Vercel's scheduler holds CRON_SECRET, and it sends it as
// `Authorization: Bearer <CRON_SECRET>`. The `x-vercel-cron` header alone proves
// nothing: anyone can send it, so it must never authorize a job (SC-1020).
function isAuthorizedCronRequest(req, pathname) {
  if (!CRON_PATHS.has(pathname)) return false;
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  if (!cronSecret) return false;
  const authHeader = String(req?.headers?.authorization || '').trim();
  if (!authHeader.startsWith('Bearer ')) return false;
  const given = Buffer.from(authHeader.slice('Bearer '.length).trim());
  const wanted = Buffer.from(cronSecret);
  if (given.length !== wanted.length) return false;
  return require('crypto').timingSafeEqual(given, wanted);
}

// ---------------------------------------------------------------------------
// Route registry
// ---------------------------------------------------------------------------

function logRegistry() {
  console.log('[APP] Route registry:');
  for (const mod of ROUTE_MODULES) {
    const { id, label, prefixes } = mod.manifest;
    console.log(`  [${id}] ${label}`);
    for (const prefix of prefixes) {
      console.log(`        ${prefix}/*`);
    }
  }
}

// ---------------------------------------------------------------------------
// Request handler
// ---------------------------------------------------------------------------

async function handleRequest(req, res) {
  setCors(res, req);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const urlObjEarly = getUrlObj(req);
  const pathnameEarly = normalizeApiPathname(urlObjEarly.pathname);
  const methodEarly = String(req.method || '').toUpperCase();

  // A write another website made this browser send is refused before any
  // routing or sign-in (SC-1075). lib/crossSiteGuard.js holds the rule.
  if (pathnameEarly.startsWith('/api/') && isCrossSiteWrite(req, pathnameEarly)) {
    return sendJson(res, 403, {
      ok: false,
      error: { message: 'This request came from another website and was refused.', code: 'CROSS_SITE_REQUEST' },
    });
  }

  if (pathnameEarly === '/api/ping' && methodEarly === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      app: 'starcaster',
      message: 'API is up. Log in via the app, then use Import From Folder.',
    });
  }

  // ── Client-domain API fence (SC-943) ─────────────────────────────────────
  // On a client's own web address only the public site's API calls answer,
  // and the client's own admin pages with their project-admin sign-in. Every
  // other /api/ path is refused here, BEFORE any sign-in is read, so a valid
  // StarCaster session cannot reach admin routes through a client's domain.
  // Page requests are not API calls and pass untouched (on Vercel a page
  // arrives as /api/<page path>, which isPageRequestPath recognises).
  // lib/clientDomainApiFence.js holds the list and the reasoning.
  let clientDomainAdminOnly = false;
  if (
    pathnameEarly.startsWith('/api/')
    && !isSystemHost(getClientHost(req))
    && !isPageRequestPath(pathnameEarly, req)
  ) {
    if (!clientDomainApiFence.isApiPathAllowedOnClientDomain(pathnameEarly, methodEarly, req)) {
      return sendClientDomainFence(res);
    }
    clientDomainAdminOnly = clientDomainApiFence.classifyClientDomainApiRequest(pathnameEarly, methodEarly, req)
      === clientDomainApiFence.PROJECT_ADMIN;
  }

  if (pathnameEarly === '/api/assets/import-drive-folder' && methodEarly === 'GET') {
    let importModuleOk = false;
    try {
      require('../lib/assetDriveFolderImport');
      importModuleOk = true;
    } catch {
      importModuleOk = false;
    }
    return sendJson(res, 200, {
      ok: true,
      registered: true,
      available: importModuleOk,
      path: '/api/assets/import-drive-folder',
      note: 'POST requires login. After login, use Assets → Import From Google Drive Folder.',
    });
  }

  if (pathnameEarly === '/api/assets/import-from-fields/status' && methodEarly === 'GET') {
    let importModuleOk = false;
    try {
      require('../lib/assetFieldImport');
      importModuleOk = true;
    } catch (err) {
      importModuleOk = false;
    }
    return sendJson(res, 200, {
      ok: true,
      registered: true,
      available: importModuleOk,
      path: '/api/assets/import-from-fields',
      handler: typeof assets.handleImportFromFields === 'function',
      note: 'POST requires login. After login, use Assets → Images or Messaging → Headlines → Import from Assets.',
    });
  }

  // ── Non-API page requests (custom domain routing) ───────────────────────
  if (isPageRequestPath(pathnameEarly, req)) {
    await handlePageRequest(req, res, pagePathnameForRequest(pathnameEarly));
    return;
  }

  // ── Global rate limit ceiling ────────────────────────────────────────────
  // Applied to every API request before any routing logic runs.
  // Expensive endpoints additionally check their own per-endpoint limit
  // inside their route handlers via checkEndpointLimit().
  if (checkLimit(req, res, 'global')) return;

  const urlObj   = getUrlObj(req);
  const pathname = normalizeApiPathname(urlObj.pathname);
  const method   = req.method;
  const isAuthRoute = pathname === '/api/auth' || pathname.startsWith('/api/auth/');
  const isAdminAuthRoute = pathname.startsWith('/api/admin/auth');
  const isAdminRoute = pathname.startsWith('/api/admin');
  const isDebugRoute = pathname === '/api/debug-routes';
  // SECURITY: this list NARROWED when the Dev Agent was retired —
  // '/api/builder/devAgent/worker' no longer gets an unauthenticated exemption,
  // because the route serving it is gone. (It was already a path nothing
  // answered: routes/devAgent.js declared the prefix '/api/develop/devAgent',
  // not '/api/builder/'.) '/api/tasks' LOST its exemption too (SC-1019): it
  // was waved through as a "webhook route", but routes/tasks.js verifies no
  // secret and nothing calls it (its caller, the Dev Agent / Roger worker,
  // was retired 2026-08-17), so it let anyone write dev_tasks rows. It now
  // needs a sign-in like every other /api/ path.
  // These four predicates are shared with the client-domain fence
  // (lib/clientDomainApiFence.js), so its allowlist cannot drift from them.
  const isPublicContactSubmit = clientDomainApiFence.isPublicContactSubmit(pathname, method);
  const isPublicCrmRoute = isPublicCrmRouteForAuth(pathname, method);
  const isPublicTenantReadRoute = isPublicTenantContentReadRoute(pathname, method, req);
  const isPublicSiteRoute = clientDomainApiFence.isPublicSiteRoute(pathname);
  // SECURITY EXEMPTION: the Spirality Tasks module runs on a client's public
  // site, where a visitor has no StarCaster login. routes/spirality.js grants
  // nothing by itself: every call but sign-in and the emailed-link calls
  // forwards the visitor's own Spirality session, and the tracker checks it.
  // The project comes from the site's host binding, never the page alone.
  const isSpiralityRoute = clientDomainApiFence.isSpiralityRoute(pathname);
  // SECURITY EXEMPTION: an invited person has no account yet, so checking
  // their invitation link cannot require a session. Read-only, token-keyed,
  // and answers only with the invited email and project name — the same
  // facts the invitation email already told them. It never lists invitations
  // and never redeems one; redemption is in POST /api/auth/register.
  const isInviteVerifyRoute = pathname === '/api/invitations/verify' && method === 'GET';
  // SECURITY EXEMPTION: Resend calls this when an email arrives for one of our
  // domains (SC-926), and Resend has no session. EXACT path and POST only —
  // never a prefix, so it cannot open any neighbouring route. It grants
  // nothing by itself: routes/inboundEmail.js refuses (401) any call whose
  // Svix signature, made with RESEND_WEBHOOK_SECRET over the raw body within
  // five minutes, does not check out, and refuses everything (503) while that
  // secret is unset.
  const isResendInboundRoute = pathname === inboundEmail.PATH && String(method || '').toUpperCase() === 'POST';
  // SECURITY EXEMPTION (SC-971): Phoebe reads the saved Anthropic cost copy and has
  // no StarCaster login. EXACT path and GET only. It grants nothing by itself:
  // routes/anthropicCost.js refuses (401) any call without the bearer token in
  // ANTHROPIC_COST_READ_TOKEN (or a signed-in platform owner), and refuses
  // everything (503) while that token is unset. It opens one read of billing
  // summaries; the Admin key is never in an answer.
  const isAnthropicCostRead = pathname === anthropicCost.DAILY_PATH && String(method || '').toUpperCase() === 'GET';
  // SECURITY EXEMPTION (SC-1007): Phoebe's door, the PREFIX /api/phoebe/ and
  // nothing else. Phoebe has no StarCaster login. It grants nothing by itself:
  // routes/phoebeDoor.js refuses everything (503) while PHOEBE_DOOR_TOKEN is
  // unset, refuses (401) any call without that bearer token, 404s any path not
  // on lib/phoebeDoor.js's list, and 403s any listed ability not turned on in
  // PHOEBE_DOOR_ALLOWED. The key is never in an answer.
  const isPhoebeDoor = String(pathname || '').startsWith('/api/phoebe/');
  /**
   * The OAuth callbacks a provider redirects a browser back to.
   *
   * SECURITY EXEMPTION, and a narrow one: a browser arriving from Meta or X
   * carries no session cookie for us and no `x-project-id` header, so requiring
   * either would refuse every completed sign-in. What authorises the request is
   * the SIGNED STATE it carries — the route reads the project and user from
   * there and nowhere else (lib/metaOAuthState.js), and refuses a state whose
   * signature, expiry or provider does not check out.
   *
   * X's path is read from its adapter rather than typed again, so the
   * registered URL, the route that answers it and this exemption cannot drift
   * apart — a mismatch here would show up as X sign-ins failing with
   * "Not authenticated", which names nothing about the real cause
   * (Connections 7 of 7, 86bbpz1hu).
   */
  const isOAuthCallback = method === 'GET' && (
    pathname === '/api/promote/social/facebook/oauth/callback'
    || pathname === connectionsRegistry.getEntry('x')?.adapter?.callbackPath
    // /api/connections/<provider>/callback for any registered adapter that
    // finishes there (Google Calendar, SC-913): the same signed-state rule,
    // in lib/connections/redirectCallback.js.
    || isGenericConnectionCallback(pathname)
  );
  const isImportDriveFolderHealth =
    pathname === assets.IMPORT_DRIVE_FOLDER_PATH && method === 'GET';
  const isCronAuthorized = isAuthorizedCronRequest(req, pathname);
  const sessionToken = auth.readSessionToken(req);
  // On a client's domain a project-admin path answers only to the client's
  // own admin sign-in: the StarCaster session is not even looked up, so it
  // can neither stand in for one nor outrank one sent alongside it.
  // A session that could not be checked grants nothing, and is never reported
  // as signed out: routes/http.js turns any AUTH_REQUIRED refusal below into a
  // "try again" 503 while this flag is set (SC-979). Routes open to everybody
  // carry on as for an anonymous visitor.
  let authSession = null;
  if (!clientDomainAdminOnly) {
    try {
      authSession = await getAuthSession(sessionToken);
    } catch (error) {
      if (!(error instanceof AuthCheckUnavailableError)) throw error;
      res.authCheckUnavailable = true;
    }
  }
  let authUser = authSession?.user || null;

  req.authSession = authSession || null;
  req.authUser = authUser || null;
  req.projectContext = null;
  req.cronPublish = isCronAuthorized;

  // Tenant admin sites: accept project-admin session for CMS APIs (blog, CRM,
  // assets, builder, messaging, etc.) when no platform session is present.
  if (!authUser && acceptsProjectAdminSession(pathname, { isPublicCrmRoute, method, req })) {
    const adminToken = projectAdmin.readAdminSessionToken(req);
    if (adminToken) {
      let adminSession = null;
      try {
        adminSession = await getAdminSession(adminToken);
      } catch (error) {
        if (!(error instanceof AuthCheckUnavailableError)) throw error;
        // Same flag as the StarCaster sign-in above: nothing is granted, and
        // a refusal below becomes "try again" rather than "signed out" (SC-980).
        res.authCheckUnavailable = true;
      }
      if (adminSession) {
        authUser = {
          id: adminSession.adminUserId,
          email: adminSession.adminUser.email,
          role: adminSession.adminUser.role,
          isProjectAdmin: true,
        };
        req.authUser = authUser;
        req.projectContext = {
          project: { id: adminSession.projectId },
          projects: [{ id: adminSession.projectId }],
          membership: null,
          resolvedFrom: 'admin_session',
        };
      }
    }
  }

  if (clientDomainAdminOnly && !authUser?.isProjectAdmin) {
    // It carried something that looked like a project-admin credential, but
    // it is not a live project-admin session — or we could not find out which.
    if (res.authCheckUnavailable) return sendAuthCheckUnavailable(res);
    return sendClientDomainFence(res);
  }

  // Public tenant pages: scoped read-only content (blog list, themes, etc.)
  // via X-Project-ID on the site host — no login required.
  if (!authUser && isPublicTenantReadRoute) {
    const publicCtx = await resolvePublicTenantProjectContext(req);
    if (publicCtx) {
      req.projectContext = publicCtx;
    }
  }

  if (isImportDriveFolderHealth) {
    const handled = await assets.handleImportDriveFolder(req, res, {}, 'GET');
    if (handled) return;
  }

  const hasPublicTenantReadAccess = isPublicTenantReadRoute && req.projectContext?.project?.id;
  // Note: /api/debug-routes intentionally has NO bypass here — it leaks
  // config/deployment details and requires a logged-in session.
  if (
    !isAuthRoute
    && !isAdminAuthRoute
    && !isCronAuthorized
    && !isOAuthCallback
    && !isPublicContactSubmit
    && !isPublicCrmRoute
    && !isPublicSiteRoute
    && !isSpiralityRoute
    && !isInviteVerifyRoute
    && !isResendInboundRoute
    && !hasPublicTenantReadAccess
    && !isAnthropicCostRead
    && !isPhoebeDoor
    && !authUser
  ) {

    return sendErr(res, 401, 'Not authenticated', { code: 'AUTH_REQUIRED' });
  }

  if (authUser && !authUser.isProjectAdmin && pathname.startsWith('/api/') && !isAuthRoute && !isAdminRoute && !isDebugRoute) {
    const requestedProjectId = String(req.headers['x-project-id'] || '').trim();
    const projectContextResult = await resolveCurrentProject({
      userId: String(authUser.id || '').trim(),
      requestedProjectId,
      sessionActiveProjectId: String(authSession?.activeProjectId || '').trim(),
      autoCreateDefault: false,
    });
    if (projectContextResult.ok) {
      req.projectContext = projectContextResult.data || null;
    }
  }

  if (
    authUser
    && pathname.startsWith('/api/')
    && !isAuthRoute
    && !isAdminRoute
    && !isDebugRoute
    && !isResendInboundRoute
    && !isAnthropicCostRead
    && !isPhoebeDoor
    && !isCronAuthorized
    && !isOAuthCallback
  ) {
    const projectRequired = requireProjectContext(req, pathname, method);
    if (!projectRequired.ok) {
      return sendErr(res, projectRequired.status || 400, projectRequired.message, { code: projectRequired.code });
    }
  }

  // Globally track the invocation to model Vercel edge/serverless boundaries natively
  if (pathname.startsWith('/api/') && req.projectContext) {
     const { logUsage } = require('../lib/observeStore');
     const scope = {
        projectId: req.projectContext.project?.id || '',
        userId: authUser?.id || ''
     };
     // Fire and forget to not block execution
     logUsage('vercel', 'api_request', 1, scope);
  }

  if (pathname === '/api/debug-routes' && method === 'GET') {
    const google = getProviderValues('google_drive');
    const openclaw = getProviderValues('openclaw');
    const openclawEnvBase = String(process.env.OPENCLAW_BASE_URL || '').trim();
    const openclawEnvKey = String(process.env.OPENCLAW_API_KEY || '').trim();
    const openclawEnvTimeout = String(process.env.OPENCLAW_TIMEOUT_MS || '').trim();
    const payload = {
      now: new Date().toISOString(),
      build: {
        commit: String(process.env.VERCEL_GIT_COMMIT_SHA || '').trim() || null,
        branch: String(process.env.VERCEL_GIT_COMMIT_REF || '').trim() || null,
        deployment_url: String(process.env.VERCEL_URL || '').trim() || null,
        region: String(process.env.VERCEL_REGION || '').trim() || null,
      },
      routeModules: ROUTE_MODULES.map((mod) => ({
        id: mod?.manifest?.id || '',
        label: mod?.manifest?.label || '',
        prefixes: Array.isArray(mod?.manifest?.prefixes) ? mod.manifest.prefixes : [],
      })),
      llmProviders: [
        providerDebug('openai', 'OPENAI_API_KEY'),
        providerDebug('anthropic', 'ANTHROPIC_API_KEY'),
      ],
      googleOAuth: {
        configured: Boolean(
          String(google?.client_id || '').trim() &&
          String(google?.client_secret || '').trim() &&
          String(google?.refresh_token || '').trim()
        ),
        client_id_hint: maskSecret(google?.client_id || ''),
        refresh_token_hint: maskSecret(google?.refresh_token || ''),
      },
      openclawConfig: {
        configured: Boolean(String(openclaw?.base_url || '').trim() && String(openclaw?.api_key || '').trim()),
        base_url: String(openclaw?.base_url || '').trim(),
        api_key_hint: maskSecret(openclaw?.api_key || ''),
        timeout_ms: String(openclaw?.timeout_ms || '').trim(),
        base_url_source: openclawEnvBase ? 'env' : 'settings',
        api_key_source: openclawEnvKey ? 'env' : 'settings',
        timeout_source: openclawEnvTimeout ? 'env' : 'settings',
      },
      expectedAcquireRoutes: [
        'POST /api/acquire/youtube-comment-suggestions',
        'POST /api/acquire/youtube-comment',
      ],
      assetFeatures: {
        importDriveFolder: typeof assets.handleImportDriveFolder === 'function',
        importDriveFolderPath: assets.IMPORT_DRIVE_FOLDER_PATH || null,
        importFromFields: typeof assets.handleImportFromFields === 'function',
        importFromFieldsPath: assets.IMPORT_FROM_FIELDS_PATH || null,
        importDriveFolderModule: (() => {
          try {
            require('../lib/assetDriveFolderImport');
            return true;
          } catch {
            return false;
          }
        })(),
      },
    };
    return sendJson(res, 200, { ok: true, data: payload, ...payload });
  }

  try {
    if (assets.isImportDriveFolderPath(pathname) && (method === 'POST' || method === 'GET')) {
      const scope = {
        projectId: String(req?.projectContext?.project?.id || '').trim(),
        userId: String(req?.authUser?.id || '').trim(),
        projectIds: Array.isArray(req?.projectContext?.projects)
          ? req.projectContext.projects.map((project) => String(project?.id || '').trim()).filter(Boolean)
          : [],
      };
      const handled = await assets.handleImportDriveFolder(req, res, scope, String(method || '').toUpperCase());
      if (handled) return;
    }

    if (assets.isImportFromFieldsPath(pathname) && (method === 'POST' || method === 'GET')) {
      const scope = {
        projectId: String(req?.projectContext?.project?.id || '').trim(),
        userId: String(req?.authUser?.id || '').trim(),
        projectIds: Array.isArray(req?.projectContext?.projects)
          ? req.projectContext.projects.map((project) => String(project?.id || '').trim()).filter(Boolean)
          : [],
      };
      const handled = await assets.handleImportFromFields(req, res, scope, String(method || '').toUpperCase());
      if (handled) return;
    }

    if (messaging.isMessagingFormatImportPath(pathname) && method === 'POST') {
      const handled = await messaging.handleFormatImport(req, res, pathname, String(method || '').toUpperCase());
      if (handled) return;
    }

    const requestMethod = String(method || '').toUpperCase();
    if (authUser && pathname.startsWith('/api/projects')) {
      const deleteByIdMatch = pathname.match(/^\/api\/projects\/([^/]+)\/delete\/?$/);
      if (deleteByIdMatch && requestMethod === 'POST') {
        const projectId = decodeURIComponent(deleteByIdMatch[1] || '').trim();
        await handleProjectDelete(req, res, projectId, authUser.id);
        return;
      }
      if (pathname === '/api/projects/delete' && requestMethod === 'POST') {
        await handleProjectDelete(req, res, '', authUser.id);
        return;
      }
    }

    const requestScope = {
      projectId: String(req.projectContext?.project?.id || '').trim(),
      userId: String(authUser?.id || '').trim(),
    };
    for (const mod of ROUTE_MODULES) {
      const handled = await runWithScope(requestScope, () => mod.handle(req, res, pathname, method));
      if (handled) return;
    }
    sendErr(res, 404, `API route not found: ${method} ${pathname}`, { code: 'NOT_FOUND' });
  } catch (err) {
    console.error(`[routes] Unhandled error for ${method} ${pathname}:`, err);
    // A store that refused a write says so with its own status (lib/missingTable.js).
    if (err && err.name === 'StoreWriteError') {
      sendErr(res, err.status || 500, err.message, { code: 'SAVE_FAILED' });
      return;
    }
    if (err && err.statusCode === 415) {
      sendErr(res, 415, err.message, { code: 'NOT_JSON' });
      return;
    }
    sendErr(res, 500, err.message || 'Internal server error', { code: 'INTERNAL_ERROR' });
  }
}

// ---------------------------------------------------------------------------
// Non-API page requests (custom domain public sites + StarCaster admin shell)
// See docs/CUSTOM_DOMAIN_PUBLIC_SITES.md
// ---------------------------------------------------------------------------

function sendClientDomainFence(res) {
  return sendErr(res, 403, clientDomainApiFence.FENCE_MESSAGE, { code: clientDomainApiFence.FENCE_CODE });
}

function isRegisteredApiPath(pathname) {
  const p = normalizeApiPathname(pathname);
  if (p === '/api') return true;
  if (CRON_PATHS.has(p)) return true;
  if (p === '/api/ping') return true;
  if (p === '/api/debug-routes') return true;
  if (p === '/api/contact') return true;
  if (p === '/api/assets/import-drive-folder') return true;
  if (p === '/api/assets/import-from-fields/status') return true;
  if (p === '/api/assets/import-from-fields') return true;
  for (const mod of ROUTE_MODULES) {
    const prefixes = Array.isArray(mod?.manifest?.prefixes) ? mod.manifest.prefixes : [];
    for (const prefix of prefixes) {
      const norm = normalizeApiPathname(prefix);
      if (p === norm || p.startsWith(`${norm}/`)) return true;
    }
  }
  return false;
}

const {
  handlePageRequest,
  isPageRequestPath,
  pagePathnameForRequest,
} = require('./publicSitePages').createPublicSitePageHandlers({ isRegisteredApiPath });

module.exports = { handleRequest, logRegistry, ROUTE_MODULES, isAuthorizedCronRequest };
