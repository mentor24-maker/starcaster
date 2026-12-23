'use strict';

/**
 * Outreach overview (Outreach wizard 1/19, task 86bcrmb8x).
 *
 *   GET  /api/outreach/overview                  where each channel's five stages stand
 *   POST /api/outreach/accounts/:site/choose     { account } — the account
 *                                                this channel posts as
 *   POST /api/outreach/accounts/:site/check      "Check now": ask the Mini to
 *                                                re-run its sign-in check
 *   POST /api/outreach/accounts/reddit/pace      { maxCommentsPerDay,
 *                                                minMinutesBetween }
 *   GET  /api/outreach/feedback/reasons          the chips a Reject offers: five
 *                                                defaults plus every reason Dane
 *                                                has used before (Outreach wizard
 *                                                12/19, lib/outreachFeedbackStore.js)
 *   GET  /api/outreach/lessons?channel=<c>       the Learn stage: this channel's
 *                                                lessons and the all-channel ones,
 *                                                and the score (Outreach wizard
 *                                                13/19, lib/outreachLessons.js)
 *   POST /api/outreach/lessons                   { channel, text } — his own lesson
 *   POST /api/outreach/lessons/refresh           { channel } — suggest lessons
 *                                                from his recent decisions (AI)
 *   POST /api/outreach/lessons/:id               { text?, enabled? } — change it
 *   DELETE /api/outreach/lessons/:id             delete it
 *
 *   GET  /api/outreach/substack/conversations    Find conversations: the Notes the
 *                                                scheduled read and search found,
 *                                                ranked, each with why (Outreach
 *                                                wizard 14/19, lib/substackConversations.js)
 *   POST /api/outreach/substack/conversations/reply  { url } — Write replies: line
 *                                                up the reply and write its options
 *   POST /api/outreach/substack/conversations/skip   { url, reasons, note } — Skip,
 *                                                with the reason picker's reason
 *   GET  /api/outreach/youtube/creators          the YouTube channels found, and
 *                                                the wizard's keyword list
 *   GET  /api/outreach/keywords                  the wizard's shared keyword list
 *                                                (saved, else the Substack Miner's)
 *   PUT  /api/outreach/keywords                  { keywords: [] } — the wizard's
 *                                                shared keyword list
 *   POST /api/outreach/youtube/creators/find     search YouTube for channels on
 *                                                those keywords (spends API quota)
 *   POST /api/outreach/youtube/creators/suggest  { redo?: true } — suggest Approve
 *                                                or Reject for each undecided one
 *   POST /api/outreach/youtube/creators/:id/decide  { status, decisionReasons?, note? }
 *                                                an approval also reads that channel's comments
 *                                                straight away; the reply's `commentsRead` says how it went
 *
 *   GET  /api/outreach/reddit/subreddits         the subreddits the Mini watches
 *   POST /api/outreach/reddit/subreddits         { names: [] } — add some by hand
 *   POST /api/outreach/reddit/subreddits/suggest "Find subreddits for my topics" (AI)
 *   POST /api/outreach/reddit/subreddits/:id/decide  { status }
 *   GET  /api/outreach/reddit/conversations      Find conversations: the posts the
 *                                                Mini's watch kept, ranked, each with why
 *   POST /api/outreach/reddit/conversations/read-now  Read now: ask the Mini to read
 *                                                this project's subreddits within
 *                                                about ten minutes (SC-883)
 *   POST /api/outreach/reddit/conversations/reply    { postId, commentId? } — Write replies
 *   POST /api/outreach/reddit/conversations/skip     { postId, reasons, note }
 *   POST /api/outreach/reddit/conversations/contact  { postId, author } — save as a contact
 *
 * The Reddit routes are Outreach wizard 18/19 (task 86bcrmbwm), over
 * lib/redditWatchStore.js, lib/acquire/RedditSubredditSuggest.js and
 * lib/redditConversations.js.
 *   GET  /api/outreach/youtube/conversations     Find conversations: comments on the
 *                                                approved channels' newest videos,
 *                                                grouped by video, ranked, each with
 *                                                why (Outreach wizard 16/19,
 *                                                lib/youtubeConversationFinder.js)
 *   POST /api/outreach/youtube/conversations/reply    { commentId } — Write replies:
 *                                                line up the video with this comment's
 *                                                id and write three options
 *   POST /api/outreach/youtube/conversations/video    { videoId } — Comment on the video
 *   POST /api/outreach/youtube/conversations/skip     { commentId, reasons, note }
 *   POST /api/outreach/youtube/conversations/contact  { commentId } — save the
 *                                                commenter as a contact
 *   POST /api/outreach/youtube/conversations/read-now  Read now: read THIS project's
 *                                                approved channels straight away, with
 *                                                the scheduled read's own code (SC-880)
 *   GET  /api/outreach/youtube/conversations/read-due  Vercel Cron only, every 3
 *                                                hours: read every project's approved
 *                                                channels' comments
 *                                                (lib/acquire/YoutubeCommentsReadDue.js)
 *
 * The YouTube creator routes are Outreach wizard 15/19 (task 86bcrmbrf), over
 * lib/youtubeCreatorsStore.js, lib/acquire/YoutubeCreatorsFindRun.js and
 * lib/acquire/SubstackSuggestRun.js runYoutubeSuggestions.
 *
 * The three account POSTs are Outreach wizard 2/19 (task 86bcrmba0), over
 * lib/outreachAccounts.js. Nothing on the internet can reach the Mini, so
 * "Check now" leaves a request on the channel's settings row and the posting
 * worker picks it up within about half a minute
 * (workers/youtube-outreach/poster.js).
 *
 * Read-only: it reports what the existing outreach stores hold and names the
 * screen for the next step (lib/outreachOverview.js). A stage whose read
 * fails comes back "cannot_tell" with the reason, inside a 200 — the screen
 * shows that stage as unknown rather than the whole answer as an error.
 *
 * Auth and project scope are decided centrally in routes/index.js;
 * /api/outreach is closed to a client's own site admin
 * (lib/projectAdminApiAuth.js), the same as /api/engage.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { buildOverview } = require('../lib/outreachOverview');
const outreachAccounts = require('../lib/outreachAccounts');
const outreachFeedback = require('../lib/outreachFeedbackStore');
const substackConversations = require('../lib/substackConversations');
const outreachLessons = require('../lib/outreachLessons');
const { checkEndpointLimit } = require('../lib/rateLimiter');

/** The YouTube creator list's moving parts, required on first use so the overview test loads none of them. */
const defaultCreators = {
  store: () => require('../lib/youtubeCreatorsStore'),
  find: (scope, options) => require('../lib/acquire/YoutubeCreatorsFindRun').findYoutubeCreators(scope, options),
  suggest: (scope, options) => require('../lib/acquire/SubstackSuggestRun').runYoutubeSuggestions(scope, options),
  readOnApprove: () => require('../lib/acquire/YoutubeCommentsReadDue'),
};

/** The Reddit watch's moving parts, required on first use for the same reason. */
const defaultReddit = {
  store: () => require('../lib/redditWatchStore'),
  conversations: () => require('../lib/redditConversations'),
  suggest: (scope) => require('../lib/acquire/RedditSubredditSuggest').suggestSubreddits(scope),
};

/** The YouTube comment finder's moving parts (Outreach wizard 16/19), required on first use like the creators'. */
const defaultYoutubeConversations = {
  finder: () => require('../lib/youtubeConversationFinder'),
  readDue: () => require('../lib/acquire/YoutubeCommentsReadDue'),
};

const PREFIX = '/api/outreach';

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId:    String(req?.authUser?.id || '').trim(),
  };
}

function reply(res, result) {
  if (result.ok) return sendOk(res, result.status || 200, result.data);
  return sendErr(res, result.status || 500, result.error, { code: result.status === 400 ? 'VALIDATION_ERROR' : undefined });
}

async function readBody(req, res) {
  try {
    const body = await parseJsonBody(req);
    return body && typeof body === 'object' ? body : {};
  } catch (err) {
    sendErr(res, 400, `The request body is not valid JSON: ${err.message}`, { code: 'VALIDATION_ERROR' });
    return null;
  }
}

/** The YouTube creator routes; false when `pathname` is not one of them. */
async function handleCreators(req, res, pathname, method, creators) {
  const base = `${PREFIX}/youtube/creators`;
  if (pathname === `${PREFIX}/keywords`) {
    // GET: the list the first-run path starts from (SC-916) — saved, else the Miner's.
    if (method === 'GET') return reply(res, await creators.store().getKeywords(requestScope(req))), true;
    if (method !== 'PUT') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await creators.store().saveKeywords(body.keywords, requestScope(req))), true;
  }
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;
  const scope = requestScope(req);

  if (pathname === base) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    const store = creators.store();
    const keywords = await store.getKeywords(scope);
    if (!keywords.ok) return reply(res, keywords), true;
    const listed = await store.listCreators(500, scope);
    if (!listed.ok) return reply(res, listed), true;
    return sendOk(res, 200, { creators: listed.data, keywords: keywords.data }), true;
  }
  if (pathname === `${base}/find`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'outreach.youtubeCreators.find')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await creators.find(scope, { perKeyword: body.perKeyword })), true;
  }
  if (pathname === `${base}/suggest`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'outreach.youtubeCreators.suggest')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await creators.suggest(scope, { redo: body.redo === true })), true;
  }
  const decide = pathname.match(/^\/api\/outreach\/youtube\/creators\/([^/]+)\/decide$/);
  if (decide) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    const decided = await creators.store().decideCreator(decodeURIComponent(decide[1]), body, scope);
    if (!decided.ok || decided.data.status !== 'approved') return reply(res, decided), true;
    return sendOk(res, decided.status || 200, await readOnApprove(decided.data, scope, creators)), true;
  }
  return sendErr(res, 404, 'Unknown outreach endpoint', { code: 'NOT_FOUND' }), true;
}

/**
 * A channel just approved is read straight away (SC-881), inside this request
 * because Vercel may freeze work started after the reply. The approval is
 * already saved: nothing here can turn it into a failure. The reply is the
 * channel as stored plus `commentsRead`, the outcome Find creators shows.
 */
async function readOnApprove(approved, scope, creators) {
  let read;
  try {
    const due = creators.readOnApprove ? creators.readOnApprove() : null;
    if (!due) return approved;
    read = await due.readApprovedChannel(scope, approved);
    const line = due.formatApprovedReadLog(scope, approved, read);
    if (read.state === 'failed') console.error(line); else console.log(line);
  } catch (err) {
    read = { state: 'failed', comments: 0, videos: 0, quota: false, creator: null, error: `the read stopped: ${(err && err.message) || 'unknown error'}` };
    console.error(`[youtube-conversations] read-on-approve FAILED project=${scope.projectId} channel="${approved.name || approved.channelId}": ${read.error}`);
  }
  const { creator, ...outcome } = read;
  return { ...(creator || approved), commentsRead: outcome };
}

/** The Reddit watch routes; false when `pathname` is not one of them. */
async function handleReddit(req, res, pathname, method, reddit) {
  const base = `${PREFIX}/reddit`;
  if (!pathname.startsWith(`${base}/`)) return false;
  const scope = requestScope(req);

  if (pathname === `${base}/subreddits`) {
    if (method === 'GET') return reply(res, await reddit.store().listSubreddits(500, scope)), true;
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await reddit.store().addSubreddits(body.names, scope, { suggestedBy: 'hand' })), true;
  }
  if (pathname === `${base}/subreddits/suggest`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'outreach.redditSubreddits.suggest')) return true;
    return reply(res, await reddit.suggest(scope)), true;
  }
  const decide = pathname.match(/^\/api\/outreach\/reddit\/subreddits\/([^/]+)\/decide$/);
  if (decide) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await reddit.store().decideSubreddit(decodeURIComponent(decide[1]), body.status, scope)), true;
  }
  if (pathname === `${base}/conversations`) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    return reply(res, await reddit.conversations().listRedditConversations(scope)), true;
  }
  // Read now (SC-883): only the Mini's browser reads Reddit, so this leaves a
  // request it picks up within ten minutes. The scope is the session's, never
  // the body's; a second press while one waits changes nothing.
  if (pathname === `${base}/conversations/read-now`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'outreach.redditConversations.readNow')) return true;
    return reply(res, await reddit.conversations().requestReadNow(scope)), true;
  }
  const verb = pathname.match(/^\/api\/outreach\/reddit\/conversations\/(reply|skip|contact)$/);
  if (verb) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    // Write replies is an AI call (three options), so it shares the Reddit drafting limit.
    if (verb[1] === 'reply' && checkEndpointLimit(req, res, 'redditComments.drafts.create')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    const conversations = reddit.conversations();
    if (verb[1] === 'reply') return reply(res, await conversations.writeRepliesFor(body, scope)), true;
    if (verb[1] === 'skip') return reply(res, await conversations.skipConversation(body, scope)), true;
    return reply(res, await conversations.saveContact(body, scope)), true;
  }
  return sendErr(res, 404, 'Unknown outreach endpoint', { code: 'NOT_FOUND' }), true;
}

/** The YouTube conversation routes; false when `pathname` is not one of them. */
async function handleYoutubeConversations(req, res, pathname, method, yt) {
  const base = `${PREFIX}/youtube/conversations`;
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return false;

  // CRON ONLY: it reads every project's approved channels at once, so a
  // session is deliberately not enough. `req.cronPublish` is set in
  // routes/index.js only for a CRON_PATHS path carrying the
  // CRON_SECRET bearer token. Vercel's scheduler sends GET.
  if (pathname === `${base}/read-due`) {
    if (method !== 'GET' && method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (!req.cronPublish) {
      return sendErr(res, 403, 'The scheduled YouTube comments read runs on a schedule only', { code: 'CRON_ONLY' }), true;
    }
    const due = yt.readDue();
    const result = await due.runCommentsReadDue();
    if (!result.ok) {
      console.error(`[youtube-conversations] read-due REFUSED: ${result.error}`);
      return reply(res, result), true;
    }
    // Logged on every run, the quiet ones too: "nothing was due" and "never
    // ran" must not look the same in the log.
    for (const line of due.formatCommentsReadLog(result.data)) {
      if (/ (FAILED|NOT REACHED|QUOTA) /.test(line)) console.error(line);
      else console.log(line);
    }
    return reply(res, result), true;
  }

  const scope = requestScope(req);
  if (pathname === base) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    return reply(res, await yt.finder().listYoutubeConversations(scope)), true;
  }
  // Read now (SC-880): the scheduled read, for the session's own project only.
  // The scope comes from the session, never the body, so it cannot name another
  // project; it spends YouTube quota, so a quick repeat is refused politely.
  if (pathname === `${base}/read-now`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (!scope.projectId) {
      return sendErr(res, 400, 'No project is selected, so there are no approved channels to read. Pick a project in the project menu.', { code: 'VALIDATION_ERROR' }), true;
    }
    if (checkEndpointLimit(req, res, 'outreach.youtubeConversations.readNow')) return true;
    const due = yt.readDue();
    const result = await due.readProjectComments(scope);
    if (!result.ok) console.error(`[youtube-conversations] read-now REFUSED project=${scope.projectId}: ${result.error}`);
    else {
      for (const line of due.formatCommentsReadLog(result.data)) {
        const tagged = line.replace('read-due', 'read-now');
        if (/ (FAILED|NOT REACHED|QUOTA) /.test(tagged)) console.error(tagged);
        else console.log(tagged);
      }
    }
    return reply(res, result), true;
  }
  const verb = pathname.match(/^\/api\/outreach\/youtube\/conversations\/(reply|video|skip|contact)$/);
  if (!verb) return sendErr(res, 404, 'Unknown outreach endpoint', { code: 'NOT_FOUND' }), true;
  if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
  // Write replies and Comment on the video are AI calls (three options), so
  // they share the YouTube drafting limit.
  if ((verb[1] === 'reply' || verb[1] === 'video') && checkEndpointLimit(req, res, 'youtubeOutreach.drafts.create')) return true;
  const body = await readBody(req, res);
  if (!body) return true;
  const finder = yt.finder();
  if (verb[1] === 'reply') return reply(res, await finder.writeRepliesFor(body, scope)), true;
  if (verb[1] === 'video') return reply(res, await finder.commentOnVideo(body, scope)), true;
  if (verb[1] === 'skip') return reply(res, await finder.skipConversation(body, scope)), true;
  return reply(res, await finder.saveCommenterAsContact(body, scope)), true;
}

async function handle(req, res, pathname, method, {
  build = buildOverview, accounts = outreachAccounts, feedback = outreachFeedback,
  conversations = substackConversations, lessons = outreachLessons, creators = defaultCreators,
  reddit = defaultReddit,
  youtubeConversations = defaultYoutubeConversations,
} = {}) {
  if (pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`)) return false;

  if (pathname === `${PREFIX}/overview`) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    const scope = requestScope(req);
    if (!scope.projectId) {
      return sendErr(res, 400, 'No project is selected, so there is no outreach to report on. Pick a project in the project menu.', { code: 'VALIDATION_ERROR' }), true;
    }
    return sendOk(res, 200, await build(scope)), true;
  }

  if (pathname === `${PREFIX}/feedback/reasons`) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    return reply(res, await feedback.listReasons(requestScope(req))), true;
  }

  if (await handleCreators(req, res, pathname, method, creators)) return true;
  if (await handleReddit(req, res, pathname, method, reddit)) return true;
  if (await handleYoutubeConversations(req, res, pathname, method, youtubeConversations)) return true;

  if (pathname === `${PREFIX}/substack/conversations`) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    return reply(res, await conversations.listSubstackConversations(requestScope(req))), true;
  }

  const verb14 = pathname.match(/^\/api\/outreach\/substack\/conversations\/(reply|skip)$/);
  if (verb14) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    // Write replies is an AI call (three options), so it shares the drafting limit.
    if (verb14[1] === 'reply' && checkEndpointLimit(req, res, 'substackNotes.drafts.create')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    const scope = requestScope(req);
    if (verb14[1] === 'reply') return reply(res, await conversations.writeRepliesFor(body, scope)), true;
    return reply(res, await conversations.skipConversation(body, scope)), true;
  }

  if (pathname === `${PREFIX}/lessons`) {
    const scope = requestScope(req);
    if (method === 'GET') {
      const channel = new URL(req.url || '', 'http://localhost').searchParams.get('channel') || '';
      return reply(res, await lessons.learnView(channel, scope)), true;
    }
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await lessons.createLesson(body, scope)), true;
  }

  if (pathname === `${PREFIX}/lessons/refresh`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'outreach.lessons.refresh')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await lessons.refreshLessons(body.channel, requestScope(req))), true;
  }

  const lesson = pathname.match(/^\/api\/outreach\/lessons\/([^/]+)$/);
  if (lesson) {
    const id = decodeURIComponent(lesson[1]);
    if (method === 'DELETE') return reply(res, await lessons.deleteLesson(id, requestScope(req))), true;
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await lessons.updateLesson(id, body, requestScope(req))), true;
  }

  const action = pathname.match(/^\/api\/outreach\/accounts\/([a-z]+)\/(choose|check|pace)$/);
  if (action) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    const [, site, verb] = action;
    if (!accounts.SITES[site] || (verb === 'pace' && site !== 'reddit')) {
      return sendErr(res, 404, 'Unknown outreach endpoint', { code: 'NOT_FOUND' }), true;
    }
    const scope = requestScope(req);
    if (verb === 'check') return reply(res, await accounts.requestCheck(site, scope)), true;
    const body = await readBody(req, res);
    if (!body) return true;
    if (verb === 'choose') return reply(res, await accounts.chooseAccount(site, body.account, scope)), true;
    return reply(res, await accounts.saveRedditPace(body, scope)), true;
  }

  return sendErr(res, 404, 'Unknown outreach endpoint', { code: 'NOT_FOUND' }), true;
}

const manifest = {
  id:       'outreach',
  label:    'Outreach',
  prefixes: [PREFIX],
};

module.exports = { handle, PREFIX, manifest };
