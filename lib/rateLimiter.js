'use strict';

/**
 * lib/rateLimiter.js
 * In-memory rate limiter with per-endpoint limits and a global ceiling.
 *
 * ── How it works ──────────────────────────────────────────────────────────
 *
 *   Uses a sliding window counter per (key, ip) pair. Each request increments
 *   the counter; once the limit is hit, requests are rejected with a 429 and
 *   a Retry-After header telling the client when the window resets.
 *
 *   Two tiers:
 *     1. Per-endpoint limit — each route key has its own budget and window.
 *     2. Global ceiling     — a separate counter across ALL API calls combined.
 *        If the global ceiling is hit, ALL endpoints reject until reset.
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *
 *   const { checkLimit } = require('../lib/rateLimiter');
 *
 *   // In routes/index.js handleRequest(), before routing:
 *   const limited = checkLimit(req, res, 'global');
 *   if (limited) return;
 *
 *   // In a specific route handler:
 *   const limited = checkLimit(req, res, 'acquire.youtube');
 *   if (limited) return true;
 *
 * ── Limit configuration ───────────────────────────────────────────────────
 *
 *   Edit LIMITS below to tune budgets without touching route code.
 *   Each entry: { max: number, windowMs: number }
 *     max      — max requests allowed in the window
 *     windowMs — rolling window size in milliseconds
 */

// ---------------------------------------------------------------------------
// Limit configuration
// ---------------------------------------------------------------------------

const LIMITS = {
  // ── Global ceiling (all API endpoints combined) ──────────────────────────
  global: {
    max:      500,
    windowMs: 60 * 1000,          // 500 req / minute across everything
  },

  'anthropicCost.read': {
    max:      30,
    windowMs: 60 * 1000,          // 30 reads / minute of the saved Anthropic cost copy
  },

  'phoebeDoor': {
    max:      20,
    windowMs: 60 * 1000,          // 20 calls / minute to Phoebe's door, refused ones included (each leaves a log row)
  },

  // ── Acquire endpoints (expensive — hit external APIs / scrape the web) ───
  'acquire.youtube': {
    max:      10,
    windowMs: 60 * 1000,          // 10 YouTube acquire runs / minute
  },
  'acquire.youtube.rerun': {
    max:      5,
    windowMs: 60 * 1000,          // 5 reruns / minute
  },
  'youtubeOutreach.targets.create': {
    max:      30,
    windowMs: 60 * 1000,          // 30 targets added / minute (each reads the video from YouTube)
  },
  'youtubeOutreach.drafts.create': {
    max:      20,
    windowMs: 60 * 1000,          // 20 drafts / minute (each is a paid AI call)
  },
  // Paid AI calls started from one network address (SC-1068; every limit here
  // counts the caller's IP address, not the account). Each used to have no
  // limit of its own, so one stuck loop or script could spend freely. The
  // per-project daily cap in lib/aiDailyCap.js is the backstop behind these.
  'ai.suggestions': {
    max:      10,
    windowMs: 60 * 1000,          // 10 messaging content/topic suggestions / minute (each is a strong-tier AI call)
  },
  'ai.contactPersona': {
    max:      6,
    windowMs: 60 * 1000,          // 6 persona syntheses / minute (each reads many contacts and is a strong-tier AI call)
  },
  'ai.replyCandidates': {
    max:      15,
    windowMs: 60 * 1000,          // 15 Reddit/Bluesky reply drafts / minute (each is a paid AI call)
  },
  'video.generate': {
    max:      3,
    windowMs: 60 * 1000,          // 3 paid video jobs started / minute
  },
  'aiProviders.models': {
    max:      20,
    windowMs: 60 * 1000,          // 20 model lists / minute (each asks an AI provider; free, but an outside call)
  },
  // News Headlines module (SC-1113, routes/newsHeadlines.js). The feeds are
  // kept 15 minutes server-side, so these only bound how often a client can
  // make us look. The public one is a visitor's page load.
  'news.public.read': {
    max:      60,
    windowMs: 60 * 1000,          // 60 headline loads / minute from one client
  },
  'news.preview': {
    max:      20,
    windowMs: 60 * 1000,          // 20 Builder previews / minute (each may read up to 10 feeds)
  },
  'booking.write': {
    max:      60,
    windowMs: 60 * 1000,          // 60 booking-calendar saves or cancels / minute
  },
  'booking.availability': {
    max:      120,
    windowMs: 60 * 1000,          // 120 free-time lookups / minute (each works through up to 92 days)
  },
  // The visitor's booking module (SC-911, routes/bookingPublic.js). Public:
  // no login. A visitor opens the calendar a handful of times and books once,
  // so these are per client and tight; each book also writes a CRM contact.
  'booking.public.read': {
    max:      30,
    windowMs: 60 * 1000,          // 30 calendar loads / minute from one client
  },
  'booking.public.book': {
    max:      5,
    windowMs: 10 * 60 * 1000,     // 5 bookings / 10 minutes from one client
  },
  // Counted in the database (lib/sharedRateLimit.js, SC-1069), all visitors
  // together: a script that changes address cannot fill a client's calendar.
  'booking.calendar.hour': {
    max:      20,
    windowMs: 60 * 60 * 1000,     // 20 bookings / hour to any one booking calendar
  },
  'booking.calendar.alert': {
    max:      1,
    windowMs: 24 * 60 * 60 * 1000, // the site's staff are told once a day that a calendar hit its cap
  },
  'booking.email.staff': {
    max:      30,
    windowMs: 60 * 60 * 1000,     // 30 booking emails / hour to a site's staff per calendar (books, moves and cancels together)
  },
  // The emailed Unsubscribe page (SC-1143): one page load and one press.
  'crm.public.unsubscribe': {
    max:      20,
    windowMs: 10 * 60 * 1000,     // 20 unsubscribe page loads or presses / 10 minutes from one client
  },
  // A staff member emailing a contact from the CRM (SC-1143).
  'crm.email.send': {
    max:      60,
    windowMs: 60 * 60 * 1000,     // 60 CRM emails / hour from one client
  },
  // A spreadsheet import into the CRM and a duplicate merge (SC-1145): staff-only, heavy.
  'crm.import.run': {
    max:      10,
    windowMs: 60 * 60 * 1000,     // 10 imports / hour from one client
  },
  'crm.merge': {
    max:      120,
    windowMs: 60 * 60 * 1000,     // 120 merges / hour from one client
  },
  // The visitor's cancel/reschedule page (SC-912). One visitor, one meeting:
  // a few page loads and one or two changes.
  'booking.public.manage': {
    max:      20,
    windowMs: 10 * 60 * 1000,     // 20 manage-page reads or changes / 10 minutes from one client
  },
  // Booking emails to the VISITOR's address (SC-912), checked with
  // allowQuietly. The address comes from a public form, so without this a
  // script could have our sending domain email a stranger over and over.
  // A booking, a move and a cancel is three; six leaves room for a second try.
  'booking.email.recipient': {
    max:      6,
    windowMs: 60 * 60 * 1000,     // 6 booking emails / hour to any one address
  },
  'browserView.open': {
    max:      6,
    windowMs: 60 * 1000,          // 6 sign-in windows / minute (each starts a Chrome on the Mini)
  },
  'outreach.lessons.refresh': {
    max:      3,
    windowMs: 60 * 1000,          // 3 lesson refreshes / minute (each is one paid AI call)
  },
  'activityItems.add': {
    max:      30,
    windowMs: 60 * 1000,          // 30 activity batches / minute (each writes up to 200 items)
  },
  'activityItems.tag': {
    max:      60,
    windowMs: 60 * 1000,          // 60 tag changes / minute (each reads the tag list and may create tags)
  },
  'socialContacts.import': {
    max:      10,
    windowMs: 60 * 1000,          // 10 DM-list imports / minute (each reads a whole file and writes in batches)
  },
  'substackMiner.suggest': {
    max:      2,
    windowMs: 60 * 1000,          // 2 suggestion runs / minute (each is one paid AI call per undecided writer)
  },
  'outreach.youtubeCreators.find': {
    max:      2,
    windowMs: 60 * 1000,          // 2 channel searches / minute (each spends YouTube API quota, 100 units a keyword)
  },
  'outreach.youtubeConversations.readNow': {
    max:      2,
    windowMs: 60 * 1000,          // 2 Read now presses / minute (each spends up to 6 YouTube units per approved channel)
  },
  'outreach.redditConversations.readNow': {
    max:      2,
    windowMs: 60 * 1000,          // 2 Read now presses / minute (each leaves a request the Mini reads on Dane's Reddit account)
  },
  'outreach.youtubeCreators.suggest': {
    max:      2,
    windowMs: 60 * 1000,          // 2 suggestion runs / minute (each is one paid AI call per undecided channel)
  },
  'outreach.redditSubreddits.suggest': {
    max:      2,
    windowMs: 60 * 1000,          // 2 subreddit suggestions / minute (each is one paid AI call)
  },
  'substackMiner.snowball': {
    max:      3,
    windowMs: 60 * 1000,          // 3 snowball runs / minute (each reads up to 100 Substack pages)
  },
  'substackMiner.subscribers.import': {
    max:      6,
    windowMs: 60 * 1000,          // 6 subscriber imports / minute (each reads every contact and may write many)
  },
  'substackMiner.readNotes': {
    max:      3,
    windowMs: 60 * 1000,          // 3 Notes-reading runs / minute (each reads up to 3 Substack addresses per writer)
  },
  'substackMiner.readPosts': {
    max:      3,
    windowMs: 60 * 1000,          // 3 posts-reading runs / minute (each reads up to 2 Substack addresses per writer)
  },
  'substackMiner.readPostsOne': {
    max:      20,
    windowMs: 60 * 1000,          // 20 one-writer re-reads / minute (each reads up to 2 Substack addresses)
  },
  'substackMiner.keywordsGrow': {
    max:      3,
    windowMs: 60 * 1000,          // 3 keyword-growing runs / minute (each is one AI call)
  },
  'substackMiner.notesSearch': {
    max:      10,
    windowMs: 60 * 1000,          // 10 Notes-search results / minute (each reads one Substack profile per author)
  },
  'substackNotes.drafts.create': {
    max:      20,
    windowMs: 60 * 1000,          // 20 Substack Notes drafts / minute (each is a paid AI call)
  },
  'redditComments.add': {
    max:      10,
    windowMs: 60 * 1000,          // 10 Reddit comment adds / minute (each reads one post from Reddit)
  },
  'redditComments.drafts.create': {
    max:      20,
    windowMs: 60 * 1000,          // 20 Reddit comment drafts / minute (each is a paid AI call)
  },
  'observe.pingYoutube': {
    max:      10,
    windowMs: 60 * 60 * 1000,     // 10 YouTube key checks / hour (each spends quota shared with research and outreach)
  },
  'acquire.direct': {
    max:      20,
    windowMs: 60 * 1000,          // 20 direct website acquire runs / minute
  },
  'siteExport.wordpress': {
    max:      20,
    windowMs: 60 * 1000,          // 20 WordPress exports / minute (reads every page + post)
  },
  'builder.capture': {
    max:      10,
    windowMs: 60 * 1000,          // 10 screenshot / PDF-thumbnail captures / minute (each launches a browser)
  },
  'builder.trainingAcquire': {
    max:      3,
    windowMs: 60 * 60 * 1000,     // 3 training-acquire runs / hour (runs maintenance scripts)
  },
  'siteImport.jobs': {
    max:      10,
    windowMs: 60 * 1000,          // 10 import jobs queued / minute (staff tool)
  },
  'siteImport.theme': {
    max:      10,
    windowMs: 60 * 1000,          // 10 import themes created / minute (staff tool)
  },
  'siteImport.build': {
    max:      10,
    windowMs: 60 * 1000,          // 10 build previews/builds queued / minute (staff tool)
  },
  'blog.import': {
    max:      30,
    windowMs: 60 * 1000,          // blog bulk-import: candidates + batched writes (admin tool)
  },
  'themeWizard.generate': {
    max:      10,
    windowMs: 60 * 1000,          // 10 rounds / minute — each is 3 model calls
  },
  'acquire.x': {
    max:      10,
    windowMs: 60 * 1000,
  },
  'acquire.reddit': {
    max:      10,
    windowMs: 60 * 1000,
  },

  // ── OpenClaw / external API relay ────────────────────────────────────────
  'openclaw': {
    max:      30,
    windowMs: 60 * 1000,          // 30 relay calls / minute
  },

  // ── Bulk writes ──────────────────────────────────────────────────────────
  'import': {
    max:      10,
    windowMs: 60 * 1000,          // 10 import operations / minute
  },

  // The Images page sweep: each call downloads up to four originals, resizes
  // each into four or five copies, and uploads them. Deliberately generous —
  // the browser walks a whole library through this a few images at a time, and
  // a limit that stops a legitimate sweep halfway is worse than none.
  'assets.renditions': {
    max:      120,
    windowMs: 60 * 1000,          // ~480 images / minute of sustained sweeping
  },

  // ── Credential verification (each call is a live authenticated request to
  //    an outside provider; hammering it can trip THEIR rate limits and make a
  //    working integration look broken) ──────────────────────────────────────
  'settings.verifyCredentials': {
    max:      20,
    windowMs: 60 * 1000,          // 20 live credential checks / minute
  },

  // ── Revealing a stored secret (the only endpoint that returns one in
  //    plaintext). Tight on purpose: a human clicking Reveal needs a handful,
  //    while anything enumerating them needs many. ────────────────────────────
  'settings.revealCredential': {
    max:      10,
    windowMs: 60 * 1000,          // 10 reveals / minute
  },

  // ── SEO Alt Text extension (one page/request; each image = a Brave search
  //    + an AI call, so this is deliberately tight) ─────────────────────────
  // Reading a schedule flyer with Claude (task 86bbztj0e). Platform-only, and
  // each call is a large PDF or image, so the ceiling is per hour, not minute.
  'events.harvest': {
    max:      12,
    windowMs: 60 * 60 * 1000,     // 12 flyers / hour per client
  },
  'builder.seoAltText': {
    max:      20,
    windowMs: 60 * 1000,          // 20 pages / minute per client
  },
  // Word cloud "Suggest weights with AI" (SC-1148): every call spends AI money.
  'builder.wordCloudWeights': {
    max:      10,
    windowMs: 60 * 1000,          // 10 suggestions / minute per client
  },
  // Word cloud Discovery web search (SC-1150): each call is billed for up to 3 searches.
  'builder.wordCloudRelated': {
    max:      5,
    windowMs: 60 * 1000,          // 5 searches / minute per client
  },
  // Word cloud Discovery (SC-1149): each call opens up to 10 web addresses.
  'builder.wordCloudPages': {
    max:      10,
    windowMs: 60 * 1000,          // 10 reads / minute per client
  },

  // ── Tenant-admin password reset (public, unauthenticated, sends email) ────
  //    Tight on purpose: caps both reset-email spamming of a third party and
  //    brute-force guessing of the 6-digit code.
  'admin.passwordReset': {
    max:      5,
    windowMs: 15 * 60 * 1000,     // 5 attempts / 15 minutes per client
  },

  // ── StarCaster password reset (public, unauthenticated, sends email) ─────
  //    Both steps share it. This one is per caller and per server copy; the
  //    limits that hold everywhere are per ACCOUNT and counted in the
  //    database (lib/authPasswordReset.js): 5 guesses a code, 3 codes an hour.
  'auth.passwordReset': {
    max:      5,
    windowMs: 15 * 60 * 1000,     // 5 attempts / 15 minutes per client
  },

  // ── Tenant-admin support requests (authenticated; uploads a blob + emails) ─
  //    Login-gated, so this is a runaway-client backstop rather than an
  //    anti-abuse measure: each submission can push several MB into blob
  //    storage and send mail. Comfortably above any human filing rate.
  'admin.supportRequest': {
    max:      10,
    windowMs: 10 * 60 * 1000,     // 10 submissions / 10 minutes per client
  },

  // ── Public bug-report intake (unauthenticated; any tenant site visitor
  //    can hit this). Tight on purpose — a human filing a bug does it once
  //    or twice, and a runaway script hammering it is exactly what this
  //    guards against.
  'public.bugReport': {
    max:      8,
    windowMs: 10 * 60 * 1000,     // 8 submissions / 10 minutes per client
  },
  // Screenshot uploads for those reports: one request per file (see
  // lib/projectBugReportScreenshots.js for why), up to 5 files a report, so
  // the budget is a few reports' worth — not a free public image host.
  'public.bugReportScreenshot': {
    max:      20,
    windowMs: 10 * 60 * 1000,     // 20 files / 10 minutes per client
  },
  // "Which tier is this browser?" — asked once per page load by a gated
  // Bug Report module, so the budget is a browsing session's worth of pages,
  // not a submission budget. Declared explicitly rather than left to fall
  // through to `global`: an undeclared key still limits, but at a rate nobody
  // chose and nobody can find by reading this file.
  'public.bugReportViewer': {
    max:      120,
    windowMs: 10 * 60 * 1000,     // 120 page loads / 10 minutes per client
  },
  // "Which Bug Report is site-wide?" (SC-804) — asked by the module's settings
  // panel when it opens, never by a visitor's page (the page response already
  // carries the answer). An editing session's worth, not a browsing one's.
  'public.bugReportSiteWide': {
    max:      60,
    windowMs: 10 * 60 * 1000,     // 60 panel opens / 10 minutes per client
  },

  // ── Public CRM form submissions (SC-963). Counted in the database through
  //    lib/sharedRateLimit.js, never answered with a 429. Over the address
  //    limit the sender is thanked and nothing is saved or emailed; over the
  //    form limit the message is saved and only the emails are skipped. ──────
  // The page-visit stamp a form fetches when it appears (SC-964). Generous: an
  // office shares one address, and a refused fetch only means an unstamped send.
  'crm.formStamp': {
    max:      120,
    windowMs: 60 * 1000,          // 120 stamps / minute from any one internet address
  },
  'contacts.invite.user': {
    max:      20,
    windowMs: 60 * 60 * 1000,     // 20 invitation emails / hour from any one account (each goes out from our own sender)
  },
  'crm.submit.ip': {
    max:      5,
    windowMs: 60 * 1000,          // 5 submissions / minute from any one internet address
  },
  'crm.submit.form': {
    max:      60,
    windowMs: 60 * 60 * 1000,     // 60 submissions / hour to any one form, all addresses together
  },

  // ── Visitor confirmation emails (task 86bcx18bg). The submit endpoint is
  //    public and the address comes from the POST body, so without these a
  //    script could have our sending domain email any stranger, with its own
  //    text in the placeholders. Counted by lib/sharedRateLimit.js: over
  //    the limit, the email is skipped and the submission still succeeds. ─────────────
  'crm.confirmation.recipient': {
    max:      1,
    windowMs: 60 * 60 * 1000,     // 1 confirmation / hour to any one address
  },
  'crm.confirmation.ip': {
    max:      5,
    windowMs: 60 * 60 * 1000,     // 5 confirmations / hour from any one client
  },

  // ── Spirality Tasks module (routes/spirality.js) ─────────────────────────
  //    Public: a visitor on a client site has no StarCaster login. Each call
  //    is one request to the Spirality tracker. The account calls (sign in,
  //    forgot, emailed links) get a tighter limit of their own; the
  //    tracker also locks an email for 15 minutes after 5 failed sign-ins. ──
  spirality: {
    max:      120,
    windowMs: 60 * 1000,          // 120 tracker calls / minute from any one client
  },
  'spirality.account': {
    max:      10,
    windowMs: 60 * 1000,          // 10 sign-in / reset / link tries / minute from any one client
  },
};

// ---------------------------------------------------------------------------
// In-memory store — Map<key, { count, resetAt }>
// ---------------------------------------------------------------------------

const store = new Map();

/**
 * Get or create a counter entry for a (limitKey, ip) pair.
 */
function getEntry(limitKey, ip) {
  const storeKey = `${limitKey}::${ip}`;
  const now      = Date.now();
  let entry      = store.get(storeKey);

  if (!entry || now >= entry.resetAt) {
    const config = LIMITS[limitKey] || LIMITS.global;
    entry = { count: 0, resetAt: now + config.windowMs };
    store.set(storeKey, entry);
  }

  return { entry, storeKey };
}

// ---------------------------------------------------------------------------
// Periodic cleanup — prevent unbounded memory growth in long-running processes
// ---------------------------------------------------------------------------

// .unref() so this timer does not, by itself, keep the Node process alive. In a
// server the HTTP listener holds the event loop open and cleanup still runs; in
// a short-lived script or a test that merely requires this module (directly or
// through a route), the process can now exit instead of hanging for five
// minutes. Without it, `node --test` on anything that reaches a route never
// finishes.
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store.entries()) {
    if (now >= entry.resetAt) store.delete(key);
  }
}, 5 * 60 * 1000);   // clean up every 5 minutes
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

/**
 * The caller's address, as every limit here counts it.
 */
function clientIp(req) {
  return (
    req?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ||
    req?.socket?.remoteAddress ||
    'unknown'
  );
}

// ---------------------------------------------------------------------------
// Core check function
// ---------------------------------------------------------------------------

/**
 * Check a rate limit and send a 429 if exceeded.
 *
 * @param   {object}  req      - Node IncomingMessage
 * @param   {object}  res      - Node ServerResponse
 * @param   {string}  limitKey - Key from LIMITS (e.g. 'acquire.youtube', 'global')
 * @returns {boolean} true if the request was rate-limited (response already sent),
 *                    false if the request is within limits and may proceed.
 */
function checkLimit(req, res, limitKey) {
  const config = LIMITS[limitKey];
  if (!config) {
    // Unknown key — log a warning but don't block
    console.warn(`[rateLimiter] Unknown limit key: "${limitKey}" — request allowed through`);
    return false;
  }

  const ip = clientIp(req);

  const { entry } = getEntry(limitKey, ip);
  entry.count++;

  const retryAfterSec = Math.ceil((entry.resetAt - Date.now()) / 1000);
  const remaining     = Math.max(0, config.max - entry.count);

  // Always set rate limit headers so the frontend can read them
  res.setHeader('X-RateLimit-Limit',     String(config.max));
  res.setHeader('X-RateLimit-Remaining', String(remaining));
  res.setHeader('X-RateLimit-Reset',     String(Math.ceil(entry.resetAt / 1000)));

  if (entry.count > config.max) {
    res.setHeader('Retry-After', String(retryAfterSec));

    const { sendErr } = require('../routes/http');
    sendErr(res, 429,
      `Rate limit exceeded. Try again in ${retryAfterSec} second${retryAfterSec !== 1 ? 's' : ''}.`,
      { code: 'RATE_LIMITED', details: [`Limit: ${config.max} requests per ${config.windowMs / 1000}s`, `Retry after: ${retryAfterSec}s`] }
    );

    console.warn(`[rateLimiter] ${limitKey} — limit hit for IP ${ip} (${entry.count}/${config.max}), retry in ${retryAfterSec}s`);
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Convenience: check both a specific limit AND the global ceiling.
// Returns true (limited) if either check fails.
// ---------------------------------------------------------------------------

/**
 * Check a named endpoint limit plus the global ceiling in one call.
 * Use this in route handlers for endpoints that need per-endpoint limits.
 *
 * @param   {object} req
 * @param   {object} res
 * @param   {string} limitKey  - Specific endpoint key from LIMITS
 * @returns {boolean}
 */
function checkEndpointLimit(req, res, limitKey) {
  if (checkLimit(req, res, 'global'))   return true;
  if (checkLimit(req, res, limitKey))   return true;
  return false;
}

// ---------------------------------------------------------------------------
// Quiet check: count against a limit WITHOUT responding.
// ---------------------------------------------------------------------------

/**
 * Count one use of `limitKey` by `subject` (an IP, an email address — any
 * string) and say whether it is still within the limit. Unlike checkLimit it
 * never touches the response, so a route can skip one side effect (an email)
 * and still answer the request normally.
 *
 * @param   {string}  limitKey - Key from LIMITS
 * @param   {string}  subject  - What is being counted
 * @returns {boolean} true if allowed, false if over the limit
 */
function allowQuietly(limitKey, subject) {
  const config = LIMITS[limitKey];
  if (!config) {
    console.warn(`[rateLimiter] Unknown limit key: "${limitKey}" — allowed through`);
    return true;
  }
  const { entry } = getEntry(limitKey, String(subject || 'unknown'));
  entry.count++;
  if (entry.count > config.max) {
    console.warn(`[rateLimiter] ${limitKey} — quiet limit hit (${entry.count}/${config.max})`);
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Expose current store state (for a /api/admin/rate-limits debug endpoint)
// ---------------------------------------------------------------------------

function getStats() {
  const now    = Date.now();
  const result = [];
  for (const [key, entry] of store.entries()) {
    const [limitKey, ip] = key.split('::');
    const config = LIMITS[limitKey] || {};
    result.push({
      key:        limitKey,
      ip,
      count:      entry.count,
      max:        config.max,
      remaining:  Math.max(0, config.max - entry.count),
      resetsIn:   Math.max(0, Math.ceil((entry.resetAt - now) / 1000)),
    });
  }
  return result;
}

module.exports = { checkLimit, checkEndpointLimit, allowQuietly, clientIp, getStats, LIMITS };
