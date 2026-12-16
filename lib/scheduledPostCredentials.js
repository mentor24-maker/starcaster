'use strict';

/**
 * Which account a SCHEDULED post is sent from (SC-1011).
 *
 * "Publish now" resolves the post's project's own connection (the Connections
 * screen) and, when the project has none, quietly falls back to StarCaster's
 * shared keys. That fallback is right for a person pressing a button on their
 * own screen. It is wrong for the every-5-minutes sender: nobody is watching,
 * and a client's post going out from StarCaster's own account looks exactly
 * like success. Until now the sender sidestepped the question by always using
 * the shared keys (`envOnly`), so every client's scheduled post went out from
 * StarCaster's account, or failed.
 *
 * The rule here:
 *   - a post with no project             -> the shared keys, exactly as before
 *   - a channel with no connection kind  -> the shared keys, as before
 *     (Telegram, Facebook Personal)
 *   - a project post on a connectable channel -> that project's own connection,
 *     and if the project has none, REFUSE with a plain sentence. Never the
 *     shared keys.
 */

/** Post channel -> connection-registry provider key. */
const CHANNEL_PROVIDER = {
  x: 'x',
  facebook: 'facebook_page',
  instagram: 'instagram',
  threads: 'threads',
  bluesky: 'bluesky',
  buffer: 'buffer',
};

const CHANNEL_LABEL = {
  x: 'X',
  facebook: 'Facebook',
  instagram: 'Instagram',
  threads: 'Threads',
  bluesky: 'Bluesky',
  buffer: 'Buffer',
  telegram: 'Telegram',
  facebook_personal: 'Facebook Personal',
};

function safeText(value) {
  return String(value == null ? '' : value).trim();
}

/**
 * @param {object} post   a stored social post (channel, projectId, ownerUserId)
 * @param {object} deps   { resolveCredentials(provider, projectId, opts), getProjectName(projectId) }
 * @returns {Promise<{ok:true, credOpts:object, source:string}|{ok:false, status:number, error:string}>}
 */
async function planScheduledCredentials(post, deps) {
  const channel = safeText(post?.channel || 'x').toLowerCase();
  const projectId = safeText(post?.projectId);
  const userId = safeText(post?.ownerUserId);
  const provider = CHANNEL_PROVIDER[channel];

  if (!projectId || !provider) {
    return { ok: true, credOpts: { envOnly: true }, source: 'shared' };
  }

  const label = CHANNEL_LABEL[channel] || channel.toUpperCase();
  const resolved = await deps.resolveCredentials(provider, projectId, { userId });
  if (!resolved?.ok) {
    // The lookup could not answer, or the connection cannot be used right now.
    // Either way nothing is sent; the resolver's own sentence says which.
    return {
      ok: false,
      status: Number(resolved?.status) || 503,
      error: safeText(resolved?.error) || `Could not check the ${label} connection, so nothing was sent.`,
      code: safeText(resolved?.code),
    };
  }
  if (resolved.data?.source !== 'connection') {
    let name = '';
    try { name = safeText(await deps.getProjectName(projectId)); } catch (_) { name = ''; }
    const who = name || `Project ${projectId}`;
    return {
      ok: false,
      status: 409,
      error: `${who} has no ${label} account connected, so this scheduled post was not sent. `
        + "It was NOT sent from StarCaster's own account. Connect one on the Connections screen, then reschedule the post.",
    };
  }
  return { ok: true, credOpts: { projectId, userId }, source: 'connection' };
}


/** Channels that have no per-project connection: always the platform's own bot or browser profile. */
const PLATFORM_ONLY_CHANNELS = new Set(['telegram', 'facebook_personal']);

/**
 * Refusal for a post that could only ever go out from the platform's own
 * account, when the person creating it is not a platform owner or admin
 * (SC-1065). Checked when a post is created or cloned, so scheduling it for
 * later is no way round the Send now rule. null means allowed.
 */
function platformAccountRefusal(channel, projectId, isPlatformAdmin) {
  if (isPlatformAdmin) return null;
  const ch = safeText(channel || 'x').toLowerCase();
  const label = CHANNEL_LABEL[ch] || ch.toUpperCase();
  if (PLATFORM_ONLY_CHANNELS.has(ch) || !CHANNEL_PROVIDER[ch]) {
    return `${label} posts go out from StarCaster's own account, which only a StarCaster owner or admin can use. Nothing was saved.`;
  }
  if (!safeText(projectId)) {
    return `This post is not in a project, so it would go out from StarCaster's own ${label} account, which only a StarCaster owner or admin can use. Nothing was saved.`;
  }
  return null;
}

/**
 * Which account a "Send now" press is sent from (SC-1065).
 *
 * The shared accounts (Dane's own X, the agency's pages and Buffer, the
 * platform Telegram bot) are for a platform owner or admin. Anyone else in a
 * project uses that project's own connection and is REFUSED when there is
 * none, with the same plain sentence the scheduled sender uses. Telegram and
 * Facebook Personal have no project connection at all, so they are refused.
 *
 * @param {object} post   the stored post (channel, projectId)
 * @param {object} deps   { resolveCredentials, getProjectName, isPlatformAdmin:boolean, userId }
 */
async function planCallerCredentials(post, deps) {
  const channel = safeText(post?.channel || 'x').toLowerCase();
  const projectId = safeText(post?.projectId);
  const label = CHANNEL_LABEL[channel] || channel.toUpperCase();
  if (deps.isPlatformAdmin) {
    return { ok: true, credOpts: { projectId, userId: safeText(deps.userId) }, source: 'platform' };
  }
  if (PLATFORM_ONLY_CHANNELS.has(channel) || !CHANNEL_PROVIDER[channel]) {
    return {
      ok: false,
      status: 403,
      error: `${label} posts go out from StarCaster's own account, which only a StarCaster owner or admin can use. Nothing was sent.`,
    };
  }
  if (!projectId) {
    return {
      ok: false,
      status: 403,
      error: `This post is not in a project, so it would go out from StarCaster's own ${label} account, which only a StarCaster owner or admin can use. Nothing was sent.`,
    };
  }
  const plan = await planScheduledCredentials({ ...post, ownerUserId: safeText(deps.userId) || post.ownerUserId }, {
    resolveCredentials: deps.resolveCredentials,
    getProjectName: deps.getProjectName,
  });
  if (plan.ok) return { ...plan, source: 'connection' };
  if (plan.status === 409) {
    return {
      ...plan,
      error: plan.error.replace('so this scheduled post was not sent', 'so nothing was sent').replace(', then reschedule the post.', ', then send again.'),
    };
  }
  return plan;
}

/** How long past its time a refused post keeps being retried before it is failed for good. */
const RETRY_WINDOW_MS = 60 * 60 * 1000;

/** Resolver codes that mean "may well work on the next pass": the lookup did not answer, or the connection lapsed. */
const RETRYABLE_CODES = new Set(['CONNECTION_LOOKUP_FAILED', 'CONNECTION_UNUSABLE']);

/**
 * Should a refused scheduled post stay `scheduled` for the next 5-minute pass?
 * Decided by the resolver's `code`, never its status number (a 502 or 500 from
 * the store is still "retry"), and never forever: a revoked connection is
 * refused again on every pass, and a post sent a week late ("the solstice is
 * tomorrow", after the solstice) is worse than a failed one that says why.
 */
function shouldRetryScheduled(plan, post, nowMs = Date.now()) {
  if (!plan || plan.ok || !RETRYABLE_CODES.has(plan.code)) return false;
  const due = new Date(post?.scheduledFor || '').getTime();
  if (!Number.isFinite(due)) return false;
  return nowMs - due <= RETRY_WINDOW_MS;
}

module.exports = { planScheduledCredentials, planCallerCredentials, platformAccountRefusal, shouldRetryScheduled, RETRY_WINDOW_MS, CHANNEL_PROVIDER };
