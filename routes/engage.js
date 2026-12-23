'use strict';

const { sendOk, sendErr, parseJsonBody, getUrlObj } = require('./http');
const { logActivity } = require('../lib/activityLog');
const { getProviderValues, getProviderCredentialDiagnostics } = require('../lib/apiSettings');
const { listCampaigns, rowToCampaign } = require('../lib/store');
const { getAssetById, rowToAsset } = require('../lib/assetsStore');
const { fetchDriveFileMedia } = require('../lib/googleDrive');
const {
  resolveAssetPublicMediaUrl,
  configuredPublicOrigin,
  originIsBufferReachable,
  isProbablyDirectMediaUrl,
} = require('../lib/assetPublicMediaUrl');
const socialStore = require('../lib/promoteSocialStore');

/**
 * Mark a post published AFTER it went out. The post is already live on the
 * channel, so a refused database write must not turn the answer into a failure
 * that invites a second send; it is logged and the caller says the record
 * could not be updated.
 */
const RECORD_NOT_SAVED_WARNING = 'The post went out, but its record could not be updated and still reads as publishing. Do not send it again.';

// Records a "failed" status without letting a refused save hide the real reason
// the post did not go out: the caller still answers with the execution error.
async function markFailedKeepingReason(post, patch, scope) {
  try {
    return await socialStore.updatePost(post.id, patch, scope);
  } catch (error) {
    if (error?.name !== 'StoreWriteError') throw error;
    console.error(`[engage] post ${post.id} failed to go out and the failure could not be recorded: ${error.message}`);
    return { ...post, ...patch, recordNotSaved: true };
  }
}

// A refusal written BEFORE this pass has claimed the post: it applies only if the
// post is still in the status this caller read, so it can never overwrite another
// pass's "publishing" or "published" (SC-1066). Returns the updated post, or null
// when the post changed underneath us (the caller then skips it).
async function refuseUnclaimed(post, patch, scope) {
  try {
    return await socialStore.claimPost(post.id, [post.status || 'scheduled'], patch, scope);
  } catch (error) {
    if (error?.name !== 'StoreWriteError') throw error;
    console.error(`[engage] post ${post.id} was refused and the refusal could not be recorded: ${error.message}`);
    return { ...post, ...patch, recordNotSaved: true };
  }
}

const POST_CHANGED_RESULT = {
  ok: false,
  status: 409,
  skipped: true,
  error: 'This post is already being sent, or it changed after it was read. Nothing was sent.',
};

async function markPublishedAfterSend(post, patch, scope) {
  try {
    return await socialStore.updatePost(post.id, patch, scope);
  } catch (error) {
    if (error?.name !== 'StoreWriteError') throw error;
    console.error(`[engage] post ${post.id} went out but its record could not be updated: ${error.message}`);
    return { ...post, ...patch, recordNotSaved: true };
  }
}

const { requestProjectScope } = require('../lib/requestProjectScope');
const { wallLocalToUtcIso } = require('../lib/wallTimeUtc');
const { getProjectTimezoneForUser, getPublicProjectById } = require('../lib/projectsStore');
const { planScheduledCredentials, planCallerCredentials, platformAccountRefusal, shouldRetryScheduled } = require('../lib/scheduledPostCredentials');
const connectionCredentials = require('../lib/connections/resolveCredentials');
const { isPlatformAdmin } = require('../lib/platformRole');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const xClient = require('../lib/xClient');
const telegramClient = require('../lib/telegramClient');
const blueskyClient = require('../lib/blueskyClient');
const bufferClient = require('../lib/bufferClient');
const { stageCampaignVideoForBuffer } = require('../lib/bufferVideoStaging');
const metaClients = require('../lib/metaClients');
const metaOAuth = require('../lib/metaOAuth');
const connectionsRegistry = require('../lib/connections/registry');
const { readsAsClientProse } = require('../lib/connections/clientProse');
const { storeAccounts } = require('../lib/connections/completeConnection');
const { verifyOAuthState } = require('../lib/metaOAuthState');
const projectSocialCredentialsStore = require('../lib/projectSocialCredentialsStore');
const { getAppPublicOrigin } = require('../lib/appOrigin');
const connectionOpsStore = require('../lib/connectionOpsStore');
const redditClient = require('../lib/redditClient');
const { discoverRedditThreads } = require('../lib/redditThreadDiscovery');
const { generateRedditReplyCandidates } = require('../lib/redditReplyCandidates');
const { discoverBlueskyThreads } = require('../lib/blueskyThreadDiscovery');
const { generateBlueskyReplyCandidates } = require('../lib/blueskyReplyCandidates');
const { relayOpenClaw } = require('../lib/openclawGateway');
const facebookPersonalPublisher = require('../lib/facebookPersonalPublisher');
const { resolveTaggedPeopleForCampaign } = require('../lib/messagingPostTagMeta');
const {
  getChannelOpenClawProfile,
  isFacebookPersonalChannelName,
} = require('../lib/channelsStore');
const {
  listAgents: listYoutubeCommentAgents,
  createAgent: createYoutubeCommentAgent,
  updateAgent: updateYoutubeCommentAgent,
  getAgent: getYoutubeCommentAgent,
} = require('../lib/youtubeCommentAgentStore');
const {
  computeNextRunAt,
  scheduleStatus: youtubeAgentScheduleStatus,
  isDue: isYoutubeAgentDue,
  totalPostsLimit: youtubeAgentTotalPostsLimit,
} = require('../lib/youtubeCommentAgentScheduler');
const { runYoutubeAcquire } = require('../lib/acquire/YoutubeDetailsRun');
const {
  buildYoutubeCommentSuggestionInput,
  generateYoutubeCommentSuggestions
} = require('../lib/acquire/YoutubeCommentSuggestions');
const { postYoutubeComment } = require('../lib/acquire/YoutubeCommentPost');
const { getAccessToken, config: getGoogleDriveConfig } = require('../lib/googleDrive');
const { PUBLISH_NOW_CHANNELS, postTextProblem, isDraftOnlyChannel, channelName } = require('../lib/socialPostRules');
const oauthBinding = require('../lib/oauthBrowserBinding');

function safeText(value) {
  return String(value || '').trim();
}

function maskSecret(value) {
  const text = safeText(value);
  if (!text) return '';
  if (text.length <= 8) return '********';
  return `${text.slice(0, 4)}...${text.slice(-4)}`;
}

function providerRuntimeDebug(provider, envVar) {
  const fromEnv = safeText(process.env[envVar]);
  const fromStore = safeText(getProviderValues(provider)?.api_key);
  const selected = fromEnv || fromStore;
  return {
    provider,
    configured: Boolean(selected),
    source: fromEnv ? 'env' : (fromStore ? 'settings' : 'none'),
    keyHint: maskSecret(selected),
  };
}

function parseJsonObject(raw) {
  try {
    const obj = JSON.parse(String(raw || '{}'));
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

/** Map third-party auth failures to 502 so App.api does not treat them as session expiry. */
function socialPublishHttpStatus(statusInput) {
  const status = Number(statusInput || 0) || 0;
  if (status === 401 || status === 403) return 502;
  if (status >= 400 && status < 600) return status;
  return 500;
}

function formatXPublishError(result, mediaUpload) {
  const tweetErr = safeText(result?.error);
  const mediaErr = safeText(mediaUpload?.error);
  if (mediaErr && mediaUpload?.attempted && !mediaUpload?.ok) {
    if (tweetErr && tweetErr !== mediaErr) return `${mediaErr} (tweet: ${tweetErr})`;
    return mediaErr;
  }
  return tweetErr || 'Unknown publish error';
}

function requestOrigin(req) {
  const host = safeText(req?.headers?.['x-forwarded-host'] || req?.headers?.host);
  const proto = safeText(req?.headers?.['x-forwarded-proto']) || 'http';
  if (!host) return '';
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function clampInteger(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function normalizeYoutubeCommentAgentPayload(body) {
  const timeframe = safeText(body?.timeframe).toLowerCase() || 'month';
  const allowedTimeframes = new Set(['minute', 'hour', 'day', 'week', 'month', 'year']);
  return {
    videoUrl: safeText(body?.videoUrl || body?.video_url),
    fromDate: safeText(body?.fromDate || body?.from_date),
    toDate: safeText(body?.toDate || body?.to_date),
    frequency: clampInteger(body?.frequency, 1, 60, 1),
    timeframe: allowedTimeframes.has(timeframe) ? timeframe : 'month',
    maxPosts: clampInteger(body?.maxPosts || body?.max_posts, 1, 20, 1),
    videoCommentRatio: safeText(body?.videoCommentRatio || body?.video_comment_ratio) || '100/0',
    jitterHours: 10,
    scheduleEnabled: body?.scheduleEnabled === false ? false : true,
    scheduleStatus: body?.scheduleEnabled === false ? 'disabled' : 'scheduled',
    scheduleNote: body?.scheduleEnabled === false
      ? 'Scheduling is disabled.'
      : 'Scheduling is active. Posts will run automatically when due.',
  };
}

function hasYoutubePostingScope(scopes) {
  return (Array.isArray(scopes) ? scopes : []).some((scope) => {
    const text = safeText(scope);
    return text === 'https://www.googleapis.com/auth/youtube.force-ssl'
      || text === 'https://www.googleapis.com/auth/youtube'
      || text === 'https://www.googleapis.com/auth/youtube.upload';
  });
}

async function fetchGoogleTokenInfo(accessToken) {
  const token = safeText(accessToken);
  if (!token) return { ok: false, status: 400, error: 'access token is required' };
  let res;
  try {
    res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`, {
      method: 'GET',
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not reach Google token info: ${err.message}` };
  }
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status || 500,
      error: safeText(payload?.error_description || payload?.error || 'Google token info lookup failed'),
    };
  }
  const scopes = safeText(payload?.scope).split(/\s+/).map(safeText).filter(Boolean);
  return {
    ok: true,
    status: 200,
    data: {
      scope: scopes,
      expiresIn: Number(payload?.expires_in || 0) || 0,
      audience: safeText(payload?.aud),
    },
  };
}

async function fetchYoutubePostingIdentity(accessToken) {
  const token = safeText(accessToken);
  if (!token) return { ok: false, status: 400, error: 'access token is required' };
  let res;
  try {
    res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=id,snippet&mine=true&maxResults=1', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        accept: 'application/json',
        'user-agent': 'APH-YoutubeCommentPreflight/1.0',
      },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not reach YouTube API: ${err.message}` };
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status || 500,
      error: safeText(body?.error?.message || body?.error?.errors?.[0]?.message || 'YouTube identity lookup failed'),
    };
  }
  const item = Array.isArray(body?.items) ? body.items[0] : null;
  return {
    ok: true,
    status: 200,
    data: {
      channelId: safeText(item?.id),
      channelTitle: safeText(item?.snippet?.title),
    },
  };
}

async function buildYoutubeCommentAgentPreflight(payload, scope = null) {
  const videoUrl = safeText(payload?.videoUrl);
  const issues = [];
  const result = {
    ready: false,
    providers: {
      anthropic: providerRuntimeDebug('anthropic', 'ANTHROPIC_API_KEY'),
    },
    checks: {
      videoSelection: {
        ok: Boolean(videoUrl),
        videoUrl,
      },
      acquire: { ok: false },
      commentGeneration: { ok: false },
      googleOAuth: { ok: false },
      youtubePosting: { ok: false },
    },
    acquire: null,
    suggestionInput: null,
    suggestions: [],
  };

  if (!videoUrl) {
    issues.push('Select a repository video before posting.');
    result.issues = issues;
    return result;
  }

  const acquireResult = await runYoutubeAcquire({ video_url: videoUrl });
  result.acquire = acquireResult;
  result.checks.acquire = {
    ok: Boolean(acquireResult?.video?.id || acquireResult?.video?.title || acquireResult?.video?.description),
    videoId: safeText(acquireResult?.video?.id),
    title: safeText(acquireResult?.video?.title),
    channelName: safeText(acquireResult?.channel_owner?.name),
    transcriptStatus: safeText(acquireResult?.video?.transcript_status),
  };
  if (!result.checks.acquire.ok) {
    issues.push('Could not acquire enough video context to generate a comment.');
  }

  const suggestionInput = buildYoutubeCommentSuggestionInput({
    video_url: videoUrl,
    title: safeText(acquireResult?.video?.title),
    channel_name: safeText(acquireResult?.channel_owner?.name),
    description: safeText(acquireResult?.video?.description),
    transcript: safeText(acquireResult?.video?.transcript),
  });
  result.suggestionInput = suggestionInput;

  const suggestionRes = await generateYoutubeCommentSuggestions(suggestionInput, scope);
  result.suggestions = Array.isArray(suggestionRes?.data) ? suggestionRes.data : [];
  result.checks.commentGeneration = {
    ok: Boolean(suggestionRes?.ok),
    provider: safeText(suggestionRes?.provider),
    count: result.suggestions.length,
    error: safeText(suggestionRes?.error),
  };
  if (!suggestionRes?.ok) {
    issues.push(safeText(suggestionRes?.error) || 'Could not generate a YouTube comment suggestion.');
  }

  const tokenRes = await getAccessToken();
  const googleCfg = getGoogleDriveConfig();
  if (!tokenRes.ok) {
    result.checks.googleOAuth = {
      ok: false,
      clientIdSource: safeText(googleCfg?.clientIdSource),
      clientSecretSource: safeText(googleCfg?.clientSecretSource),
      refreshTokenSource: safeText(googleCfg?.refreshTokenSource),
      error: safeText(tokenRes.error),
    };
    issues.push(safeText(tokenRes.error) || 'Google OAuth is not configured.');
    result.issues = issues;
    return result;
  }

  const accessToken = safeText(tokenRes?.data?.accessToken);
  const tokenInfoRes = await fetchGoogleTokenInfo(accessToken);
  const scopes = Array.isArray(tokenInfoRes?.data?.scope) ? tokenInfoRes.data.scope : [];
  const scopeReady = hasYoutubePostingScope(scopes);
  result.checks.googleOAuth = {
    ok: Boolean(tokenRes.ok && tokenInfoRes.ok),
    clientIdSource: safeText(googleCfg?.clientIdSource),
    clientSecretSource: safeText(googleCfg?.clientSecretSource),
    refreshTokenSource: safeText(googleCfg?.refreshTokenSource),
    scopeLookupOk: Boolean(tokenInfoRes.ok),
    scopes,
    hasYoutubePostingScope: scopeReady,
    expiresIn: Number(tokenInfoRes?.data?.expiresIn || 0) || 0,
    audience: safeText(tokenInfoRes?.data?.audience),
    error: safeText(tokenInfoRes?.error),
  };
  if (!scopeReady) {
    issues.push('Google OAuth token is missing YouTube posting scope (youtube.force-ssl recommended).');
  }

  const youtubeIdentityRes = await fetchYoutubePostingIdentity(accessToken);
  result.checks.youtubePosting = {
    ok: Boolean(youtubeIdentityRes.ok && scopeReady),
    channelId: safeText(youtubeIdentityRes?.data?.channelId),
    channelTitle: safeText(youtubeIdentityRes?.data?.channelTitle),
    error: safeText(youtubeIdentityRes?.error),
  };
  if (!youtubeIdentityRes.ok) {
    issues.push(safeText(youtubeIdentityRes.error) || 'Could not verify YouTube posting account.');
  }

  result.ready = issues.length === 0;
  result.issues = issues;
  return result;
}

function normalizeSavedYoutubeAgent(agent, nowIso = new Date().toISOString()) {
  const current = agent || {};
  const nextRunAt = safeText(current.nextRunAt) || computeNextRunAt(current);
  const totalPostsCount = Math.max(0, Number(current.totalPostsCount || 0) || 0);
  const maxPosts = youtubeAgentTotalPostsLimit(current);
  const scheduleStatus = youtubeAgentScheduleStatus({ ...current, nextRunAt }, nowIso);
  const scheduleEnabled = current.scheduleEnabled === true && scheduleStatus !== 'completed';
  const scheduleNote = scheduleEnabled
    ? (nextRunAt ? `Next scheduled post: ${nextRunAt}` : 'Scheduling is active.')
    : (scheduleStatus === 'completed'
      ? `Completed after ${totalPostsCount} of ${maxPosts} allowed posts.`
      : safeText(current.scheduleNote) || 'Scheduling is disabled.');
  return {
    ...current,
    nextRunAt,
    totalPostsCount,
    scheduleEnabled,
    scheduleStatus,
    scheduleNote,
  };
}

async function executeYoutubeCommentAgent(agentInput, { mode = 'scheduled' } = {}) {
  const agent = normalizeSavedYoutubeAgent(agentInput);
  const payload = normalizeYoutubeCommentAgentPayload(agent);
  const nowIso = new Date().toISOString();
  const preflight = await buildYoutubeCommentAgentPreflight(payload);
  if (!preflight.ready) {
    const issues = Array.isArray(preflight.issues) ? preflight.issues : [];
    return {
      ok: false,
      status: 412,
      error: issues[0] || 'YouTube comment posting preflight failed',
      preflight,
      patch: {
        lastRunAttemptedAt: nowIso,
        lastError: issues.join(' | '),
        scheduleStatus: 'error',
        scheduleNote: issues[0] || 'YouTube comment posting preflight failed',
      },
    };
  }

  const suggestions = Array.isArray(preflight.suggestions) ? preflight.suggestions : [];
  const selectedComment = safeText(suggestions[0]);
  if (!selectedComment) {
    return {
      ok: false,
      status: 500,
      error: 'No usable YouTube comment suggestion was generated',
      preflight,
      patch: {
        lastRunAttemptedAt: nowIso,
        lastError: 'No usable YouTube comment suggestion was generated',
        scheduleStatus: 'error',
        scheduleNote: 'No usable YouTube comment suggestion was generated',
      },
    };
  }

  const postRes = await postYoutubeComment({
    video_url: payload.videoUrl,
    comment_text: selectedComment,
  });
  if (!postRes.ok) {
    return {
      ok: false,
      status: postRes.status || 500,
      error: safeText(postRes.error) || 'Could not post YouTube comment',
      preflight,
      patch: {
        lastRunAttemptedAt: nowIso,
        lastError: safeText(postRes.error) || 'Could not post YouTube comment',
        scheduleStatus: 'error',
        scheduleNote: safeText(postRes.error) || 'Could not post YouTube comment',
      },
    };
  }

  const totalPostsCount = Math.max(0, Number(agent.totalPostsCount || 0) || 0) + (mode === 'scheduled' ? 1 : 0);
  const basePatch = {
    lastRunAttemptedAt: nowIso,
    lastPostedAt: nowIso,
    lastPostedCommentId: safeText(postRes.data?.comment_id),
    lastPostedThreadId: safeText(postRes.data?.thread_id),
    lastError: '',
    scheduleStatus: 'scheduled',
    scheduleNote: 'Scheduling is active. Posts will run automatically when due.',
  };

  if (mode === 'scheduled') {
    basePatch.totalPostsCount = totalPostsCount;
    const nextCandidate = normalizeSavedYoutubeAgent({
      ...agent,
      ...basePatch,
      totalPostsCount,
    }, nowIso);
    basePatch.nextRunAt = nextCandidate.nextRunAt;
    basePatch.scheduleStatus = nextCandidate.scheduleStatus;
    basePatch.scheduleEnabled = nextCandidate.scheduleEnabled;
    basePatch.scheduleNote = nextCandidate.scheduleNote;
  }

  return {
    ok: true,
    status: 201,
    preflight,
    suggestions,
    selectedComment,
    postedComment: postRes.data,
    patch: basePatch,
  };
}

async function runDueYoutubeCommentAgents(nowIso = new Date().toISOString()) {
  const agents = (await listYoutubeCommentAgents()).map((agent) => normalizeSavedYoutubeAgent(agent, nowIso));
  const results = [];

  for (const agent of agents) {
    const maxPosts = youtubeAgentTotalPostsLimit(agent);
    if (agent.scheduleEnabled !== true) continue;
    if (Math.max(0, Number(agent.totalPostsCount || 0) || 0) >= maxPosts) {
      const completed = await updateYoutubeCommentAgent(agent.id, normalizeSavedYoutubeAgent({
        ...agent,
        scheduleEnabled: false,
        scheduleStatus: 'completed',
        scheduleNote: `Completed after ${maxPosts} of ${maxPosts} allowed posts.`,
        nextRunAt: '',
      }, nowIso));
      results.push({ agentId: agent.id, ok: true, skipped: true, reason: 'completed', agent: completed });
      continue;
    }
    if (!isYoutubeAgentDue(agent, nowIso)) continue;

    const execRes = await executeYoutubeCommentAgent(agent, { mode: 'scheduled' });
    const saved = await updateYoutubeCommentAgent(agent.id, execRes.patch || {});
    results.push({
      agentId: agent.id,
      ok: execRes.ok,
      status: execRes.status || 0,
      error: execRes.ok ? '' : safeText(execRes.error),
      selectedComment: safeText(execRes.selectedComment),
      postedComment: execRes.postedComment || null,
      agent: saved,
    });
  }

  return {
    ok: true,
    status: 200,
    data: {
      now: nowIso,
      processed: results,
      totalProcessed: results.length,
      failures: results.filter((item) => item.ok === false).length,
    },
  };
}

function isPublicMediaUrl(value, requireHttps = false) {
  const text = safeText(value);
  if (!text) return false;
  try {
    const parsed = new URL(text);
    const protocol = String(parsed.protocol || '').toLowerCase();
    if (requireHttps && protocol !== 'https:') return false;
    if (protocol !== 'https:' && protocol !== 'http:') return false;
    const host = String(parsed.hostname || '').toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
    if (/^10\./.test(host)) return false;
    if (/^192\.168\./.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

function emptyCampaignImageMeta() {
  return { imageUrl: '', imageAlt: '', primaryImageId: '' };
}

function emptyCampaignVideoMeta() {
  return { videoUrl: '', primaryVideoId: '' };
}

function extractDriveFileIdFromLocation(value) {
  const text = safeText(value);
  if (!text) return '';
  const m = text.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (m) return m[1];
  try {
    const u = new URL(text);
    const id = u.searchParams.get('id');
    if (id) return id.trim();
    if (String(u.hostname || '').includes('drive.google.com') && u.pathname.includes('/file/d/')) {
      const parts = u.pathname.split('/').filter(Boolean);
      const di = parts.indexOf('d');
      if (di >= 0 && parts[di + 1]) return parts[di + 1];
    }
  } catch {
    return '';
  }
  return '';
}

async function loadImageBytesForSocialPublish(imageUrl, primaryImageId, scope = null) {
  const maxBytes = 15 * 1024 * 1024;
  const tryUrl = safeText(imageUrl);
  if (tryUrl && /^https:/i.test(tryUrl)) {
    try {
      const res = await fetch(tryUrl, { signal: AbortSignal.timeout(120000), redirect: 'follow' });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length && buf.length <= maxBytes) {
          const ct = String(res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
          const sniff = ct && ct.startsWith('image/') ? ct : 'image/jpeg';
          return { ok: true, buffer: buf, contentType: sniff };
        }
      }
    } catch {
      // fall through to asset / drive
    }
  }
  const id = safeText(primaryImageId);
  if (!id) return { ok: false, error: 'Could not load image bytes' };
  const assetRes = await getAssetById(id, scope);
  if (!assetRes.ok) return { ok: false, error: 'Asset not found' };
  const assetRow = Array.isArray(assetRes.data) ? assetRes.data[0] : assetRes.data;
  const asset = rowToAsset(assetRow);
  const location = safeText(asset?.location);
  const driveId = extractDriveFileIdFromLocation(location);
  if (driveId) {
    const media = await fetchDriveFileMedia(driveId);
    if (media.ok && media.data?.buffer?.length) {
      const ct = String(media.data.contentType || 'image/jpeg').split(';')[0].trim();
      return { ok: true, buffer: media.data.buffer, contentType: ct.startsWith('image/') ? ct : 'image/jpeg' };
    }
  }
  if (location && /^https:/i.test(location)) {
    try {
      const res = await fetch(location, { signal: AbortSignal.timeout(120000), redirect: 'follow' });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length && buf.length <= maxBytes) {
          const ct = String(res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
          return { ok: true, buffer: buf, contentType: ct.startsWith('image/') ? ct : 'image/jpeg' };
        }
      }
    } catch {
      return { ok: false, error: 'Could not load image bytes' };
    }
  }
  return { ok: false, error: 'Could not load image bytes' };
}

async function resolveCampaignImageMeta(campaignIdInput, req) {
  const scope = requestProjectScope(req);
  const campaignId = safeText(campaignIdInput);
  if (!campaignId) return emptyCampaignImageMeta();
  const res = await listCampaigns(scope);
  if (!res.ok) return emptyCampaignImageMeta();
  const campaigns = (Array.isArray(res.data) ? res.data : []).map(rowToCampaign);
  const campaign = campaigns.find((item) => safeText(item?.id) === campaignId);
  if (!campaign) return emptyCampaignImageMeta();
  const content = parseJsonObject(campaign.content);
  const primaryImageId = safeText(content?.primaryImageId);
  if (!primaryImageId) return { imageUrl: '', imageAlt: '', primaryImageId: '' };
  const imageAltDefault = `${safeText(campaign?.name) || 'Campaign'} image`;
  let imageUrl = '';
  const assetRes = await getAssetById(primaryImageId, scope);
  if (assetRes.ok) {
    const assetRow = Array.isArray(assetRes.data) ? assetRes.data[0] : assetRes.data;
    const asset = rowToAsset(assetRow);
    const resolved = await resolveAssetPublicMediaUrl(asset, { assetId: primaryImageId, req });
    if (resolved.ok) imageUrl = safeText(resolved.url);
  }
  if (!imageUrl) {
    const origin = configuredPublicOrigin(req);
    if (!originIsBufferReachable(origin)) {
      return { imageUrl: '', imageAlt: imageAltDefault, primaryImageId };
    }
    imageUrl = `${origin}/api/assets/file/${encodeURIComponent(primaryImageId)}`;
  }
  return {
    imageUrl,
    imageAlt: imageAltDefault,
    primaryImageId,
  };
}

async function resolveCampaignVideoMeta(campaignIdInput, req) {
  const scope = requestProjectScope(req);
  const campaignId = safeText(campaignIdInput);
  if (!campaignId) return emptyCampaignVideoMeta();
  const res = await listCampaigns(scope);
  if (!res.ok) return emptyCampaignVideoMeta();
  const campaigns = (Array.isArray(res.data) ? res.data : []).map(rowToCampaign);
  const campaign = campaigns.find((item) => safeText(item?.id) === campaignId);
  if (!campaign) return emptyCampaignVideoMeta();
  const content = parseJsonObject(campaign.content);
  const primaryVideoId = safeText(content?.primaryVideoId);
  if (!primaryVideoId) return emptyCampaignVideoMeta();

  let videoUrl = '';
  let mediaResolution = null;
  const assetRes = await getAssetById(primaryVideoId, scope);
  if (assetRes.ok) {
    const assetRow = Array.isArray(assetRes.data) ? assetRes.data[0] : assetRes.data;
    const asset = rowToAsset(assetRow);
    const resolved = await resolveAssetPublicMediaUrl(asset, { assetId: primaryVideoId, req });
    mediaResolution = resolved.diagnostics || null;
    if (resolved.ok) videoUrl = safeText(resolved.url);
    else if (isProbablyDirectMediaUrl(asset?.location)) {
      videoUrl = safeText(asset.location);
      mediaResolution = { used: 'asset.location.legacy', warnings: [] };
    }
  }

  return {
    videoUrl,
    primaryVideoId,
    mediaResolution,
  };
}

async function resolvePostImageMeta(post, req, requireHttps = false) {
  const currentUrl = safeText(post?.imageUrl);
  if (isPublicMediaUrl(currentUrl, requireHttps)) {
    return { imageUrl: currentUrl, imageAlt: safeText(post?.imageAlt), primaryImageId: '' };
  }
  const campaignId = safeText(post?.campaignId);
  if (!campaignId) return { imageUrl: '', imageAlt: safeText(post?.imageAlt), primaryImageId: '' };
  const fallback = await resolveCampaignImageMeta(campaignId, req);
  return {
    imageUrl: safeText(fallback.imageUrl),
    imageAlt: safeText(post?.imageAlt || fallback.imageAlt),
    primaryImageId: safeText(fallback.primaryImageId),
  };
}

async function resolvePostBufferMediaMeta(post, req) {
  const image = await resolvePostImageMeta(post, req, true);
  const video = await resolveCampaignVideoMeta(post?.campaignId, req);
  return {
    imageUrl: safeText(image.imageUrl),
    imageAlt: safeText(image.imageAlt),
    primaryImageId: safeText(image.primaryImageId),
    videoUrl: safeText(video.videoUrl),
    primaryVideoId: safeText(video.primaryVideoId),
    videoMediaResolution: video.mediaResolution || null,
  };
}

function bufferTargetPlatform(bufferTarget) {
  const target = bufferTarget && typeof bufferTarget === 'object' ? bufferTarget : {};
  return normalizeBufferService(
    target?.matchedChannel?.service
    || target?.target?.platform
    || target?.target?.service
    || target?.platform
  );
}

function requestForProjectScope(req, scope) {
  const projectId = safeText(scope?.projectId);
  if (!projectId) return req;
  return {
    ...req,
    projectContext: {
      ...(req?.projectContext || {}),
      project: { ...(scope?.project || {}), id: projectId },
      projects: Array.isArray(req?.projectContext?.projects) ? req.projectContext.projects : [{ id: projectId }],
    },
  };
}

async function findCampaignAcrossAccessibleProjects(req, campaignId, initialScope) {
  const checked = new Set();
  const scopes = [];
  const pushScope = (scope) => {
    const projectId = safeText(scope?.projectId);
    const key = projectId || '(unscoped)';
    if (checked.has(key)) return;
    checked.add(key);
    scopes.push(scope);
  };

  pushScope(initialScope);
  (Array.isArray(initialScope?.projectIds) ? initialScope.projectIds : []).forEach((projectId) => {
    pushScope({
      ...initialScope,
      projectId,
      project: { id: projectId },
    });
  });

  for (const candidateScope of scopes) {
    const res = await listCampaigns(candidateScope);
    if (!res.ok) {
      return { ok: false, error: safeText(res.error), status: res.status || 500, checkedProjectIds: Array.from(checked) };
    }
    const campaigns = (Array.isArray(res.data) ? res.data : []).map(rowToCampaign);
    const campaign = campaigns.find((item) => safeText(item?.id) === campaignId);
    if (campaign) {
      return {
        ok: true,
        campaign,
        scope: candidateScope,
        checkedProjectIds: Array.from(checked),
      };
    }
  }

  return { ok: true, campaign: null, scope: initialScope, checkedProjectIds: Array.from(checked) };
}

async function buildBufferPublishPreview(req, campaignIdInput) {
  const campaignId = safeText(campaignIdInput);
  let scope = requestProjectScope(req);
  const publicOrigin = configuredPublicOrigin(req);
  const preview = {
    checkedAt: new Date().toISOString(),
    campaignId,
    publicOrigin,
    publicOriginReachable: originIsBufferReachable(publicOrigin),
    campaign: null,
    delivery: null,
    media: null,
    buffer: null,
    verdict: '',
    warnings: [],
  };

  if (!campaignId) {
    preview.verdict = '❌ campaignId is required';
    return preview;
  }

  const found = await findCampaignAcrossAccessibleProjects(req, campaignId, scope);
  if (!found.ok) {
    preview.verdict = `❌ Could not load campaigns: ${safeText(found.error)}`;
    return preview;
  }

  const campaign = found.campaign;
  if (!campaign) {
    preview.verdict = '❌ Campaign not found';
    preview.checkedProjectIds = found.checkedProjectIds || [];
    return preview;
  }
  scope = found.scope || scope;
  const scopedReq = requestForProjectScope(req, scope);
  preview.resolvedProjectId = safeText(scope.projectId);
  preview.checkedProjectIds = found.checkedProjectIds || [];

  const content = parseJsonObject(campaign.content);
  preview.campaign = {
    id: safeText(campaign.id),
    name: safeText(campaign.name),
    status: safeText(campaign.status),
    primaryVideoId: safeText(content?.primaryVideoId),
    primaryVideoLabel: safeText(content?.primaryVideoLabel),
    primaryImageId: safeText(content?.primaryImageId),
    channelId: safeText(content?.channelId),
  };

  let selectedChannel = null;
  try {
    const { listChannels } = require('../lib/channelsStore');
    const chRes = await listChannels(scope);
    if (chRes.ok) {
      const rows = Array.isArray(chRes.data) ? chRes.data : [];
      selectedChannel = rows.find((ch) => String(ch?.id) === safeText(content?.channelId)) || null;
    }
  } catch {
    // channels optional for preview
  }

  const starcasterChannelId = safeText(content?.channelId);
  const platform = normalizeBufferService(safeText(selectedChannel?.channel).toLowerCase());
  const account = safeText(selectedChannel?.user_name || selectedChannel?.userName)
    .replace(/^@+/, '')
    .toLowerCase();

  preview.delivery = {
    starcasterChannelId,
    targetPlatform: platform,
    targetAccount: account,
    usesBuffer: platform === 'x' || platform === 'tiktok',
  };

  const media = await resolvePostBufferMediaMeta({ campaignId }, scopedReq);
  preview.media = {
    videoUrl: safeText(media.videoUrl),
    imageUrl: safeText(media.imageUrl),
    primaryVideoId: safeText(media.primaryVideoId),
    primaryImageId: safeText(media.primaryImageId),
    videoResolution: media.videoMediaResolution,
  };

  if (safeText(media.primaryVideoId) && preview.delivery?.usesBuffer && safeText(media.videoUrl)) {
    preview.media.staging = {
      ok: true,
      skipped: true,
      primaryVideoId: safeText(media.primaryVideoId),
      publicUrl: safeText(media.videoUrl),
      source: 'direct_public_url',
      reason: 'Public video URL will be sent directly to Buffer.',
    };
  } else if (safeText(media.primaryVideoId) && preview.delivery?.usesBuffer) {
    const creds = bufferClient.getBufferCredentials();
    const staged = await stageCampaignVideoForBuffer(media.primaryVideoId, scope, req, creds);
    preview.media.staging = staged.ok
      ? { ok: true, stagedUrl: safeText(staged.url), ...(staged.data || {}) }
      : { ok: false, error: safeText(staged.error), ...(staged.data || {}) };
  }

  const creds = bufferClient.getBufferCredentials();
  preview.buffer = {
    configured: bufferClient.isConfigured(creds),
    hasDefaultChannelId: Boolean(creds.defaultChannelId),
  };

  if (preview.delivery.usesBuffer) {
    const fakePost = {
      diagnostics: {
        bufferTarget: {
          platform,
          account,
          starcasterChannelId,
        },
      },
    };
    const bufferTarget = await resolveBufferChannelId(fakePost);
    preview.buffer.target = bufferTarget;
    preview.buffer.resolvedPlatform = bufferTargetPlatform(bufferTarget);

    const resolvedPlatform = preview.buffer.resolvedPlatform;
    const needsVideo = resolvedPlatform === 'tiktok';
    const stagedUrl = safeText(preview.media?.staging?.stagedUrl);
    const directVideoUrl = safeText(media.videoUrl);
    const hasMedia = Boolean(stagedUrl || directVideoUrl || safeText(media.imageUrl));

    if (!preview.publicOriginReachable && !safeText(media.videoUrl).includes('drive.google.com')) {
      preview.warnings.push(
        'Set PUBLIC_APP_ORIGIN (or deploy on Vercel) so media URLs are not localhost-only.'
      );
    }
    if (needsVideo && !safeText(content?.primaryVideoId)) {
      preview.verdict = '❌ TikTok requires a Primary Video on the campaign';
    } else if (needsVideo && preview.media?.staging && preview.media.staging.ok === false) {
      preview.verdict = `❌ Could not stage video for Buffer: ${safeText(preview.media.staging.error)}`;
    } else if (needsVideo && !stagedUrl && !directVideoUrl) {
      preview.verdict = '❌ TikTok requires a publicly fetchable video URL — check Primary Video Drive sharing';
      if (media.videoMediaResolution?.warnings?.length) {
        preview.warnings.push(...media.videoMediaResolution.warnings);
      }
    } else if (needsVideo && !hasMedia && !preview.media?.staging?.ok) {
      preview.verdict = '❌ TikTok post has no image or video URL for Buffer';
    } else if (!bufferTarget.channelId) {
      preview.verdict = `❌ ${safeText(bufferTarget.error) || 'Could not resolve Buffer channel'}`;
    } else if (!preview.buffer.configured) {
      preview.verdict = '❌ Buffer API key is not configured';
    } else {
      preview.verdict = needsVideo
        ? (preview.media?.staging?.skipped || directVideoUrl
          ? '✅ Ready — direct video URL resolved for Buffer/TikTok'
          : preview.media?.staging?.ok
            ? '✅ Ready — video staged on Buffer CDN for TikTok'
          : '✅ Ready — TikTok video URL resolved for Buffer')
        : '✅ Ready — Buffer channel and media resolved';
    }
  } else {
    preview.verdict = `ℹ️ Campaign channel (${platform || 'unknown'}) does not route through Buffer`;
  }

  return preview;
}

function requestScopeForPublish(req, post) {
  const fromReq = requestProjectScope(req);
  if (fromReq.projectId) return fromReq;
  const projectId = safeText(post?.projectId);
  const userId = safeText(post?.ownerUserId);
  if (projectId) {
    return { projectId, userId, projectIds: [projectId] };
  }
  return fromReq;
}

function enrichReqForPostPublish(req, post) {
  const scope = requestScopeForPublish(req, post);
  if (!scope.projectId || safeText(req?.projectContext?.project?.id)) return req;
  return {
    ...req,
    projectContext: {
      project: { id: scope.projectId },
      projects: [{ id: scope.projectId }],
    },
  };
}

async function resolveFacebookPersonalPublishContext(post, scope) {
  const diag = post?.diagnostics && typeof post.diagnostics === 'object' ? post.diagnostics : {};
  const starcasterChannelId = safeText(diag.starcasterChannelId);
  let openclawProfile = safeText(diag.openclawProfile);
  let channelRow = null;

  if (starcasterChannelId) {
    const channelRes = await getChannelOpenClawProfile(starcasterChannelId, scope);
    if (!channelRes.ok) {
      return { ok: false, status: channelRes.status || 404, error: channelRes.error || 'Channel not found' };
    }
    channelRow = channelRes.data;
    if (!openclawProfile) openclawProfile = safeText(channelRow.openclawProfile);
    if (!isFacebookPersonalChannelName(channelRow.channel)) {
      return { ok: false, status: 400, error: 'Selected channel is not a Facebook Personal channel.' };
    }
  }

  if (!openclawProfile) {
    return {
      ok: false,
      status: 400,
      error: 'OpenClaw Profile is required. Edit the Facebook Personal channel and set the profile name.',
    };
  }

  if (!facebookPersonalPublisher.isOpenClawConfigured()) {
    return { ok: false, status: 400, error: 'OpenClaw gateway is not configured in Settings > APIs.' };
  }

  return {
    ok: true,
    data: {
      openclawProfile,
      starcasterChannelId,
      projectId: safeText(scope?.projectId || post?.projectId),
      postId: safeText(post?.id),
      channel: channelRow,
    },
  };
}

async function approveFacebookPersonalPost(post, req) {
  const scope = requestScopeForPublish(req, post);
  if (String(post.channel || '').toLowerCase() !== 'facebook_personal') {
    return { ok: false, status: 400, error: 'Post is not a Facebook Personal channel post' };
  }
  if (post.status !== 'awaiting_approval') {
    return { ok: false, status: 409, error: `Post must be awaiting approval (current status: ${post.status || 'unknown'})` };
  }
  const jobId = safeText(post.diagnostics?.openclawJobId);
  if (!jobId) {
    return { ok: false, status: 400, error: 'Missing OpenClaw job id on post diagnostics' };
  }

  await socialStore.updatePost(post.id, { status: 'publishing', error: '' }, scope);
  const executed = await facebookPersonalPublisher.approveAndExecuteJob(jobId);
  if (!executed.ok) {
    const failed = await markFailedKeepingReason(post, {
      status: 'failed',
      error: safeText(executed.error) || 'Facebook Personal approve/execute failed',
      diagnostics: {
        ...(post.diagnostics && typeof post.diagnostics === 'object' ? post.diagnostics : {}),
        checkedAt: new Date().toISOString(),
        channel: 'facebook_personal',
        publishMode: 'openclaw_browser',
        openclawJobId: jobId,
        failedStep: safeText(executed.step),
        approvePayload: executed.approve || null,
        executePayload: executed.data || null,
      },
    }, scope);
    return { ok: false, status: executed.status || 502, error: executed.error, post: failed };
  }

  const jobData = executed.jobStatus && typeof executed.jobStatus === 'object'
    ? executed.jobStatus
    : (executed.execute && typeof executed.execute === 'object' ? executed.execute : {});
  const remoteId = safeText(
    jobData.post_url
    || jobData.postUrl
    || jobData.url
    || jobData.id
    || jobData.result?.post_url
    || jobData.result?.url
  );
  const agentStatus = safeText(jobData.status || jobData.result?.status).toLowerCase();
  const agentNotes = safeText(jobData.notes || jobData.result?.notes);

  // The OpenClaw call succeeding only means the agent *responded* — it does
  // not mean it actually clicked Publish. Only trust a real post if the
  // agent's own reply says so.
  if (agentStatus !== 'published') {
    const failed = await markFailedKeepingReason(post, {
      status: 'failed',
      error: agentNotes || `OpenClaw did not confirm the post was published (agent reported: ${agentStatus || 'no status returned'})`,
      diagnostics: {
        ...(post.diagnostics && typeof post.diagnostics === 'object' ? post.diagnostics : {}),
        checkedAt: new Date().toISOString(),
        channel: 'facebook_personal',
        publishMode: 'openclaw_browser',
        openclawJobId: jobId,
        failedStep: 'publish_not_confirmed',
        execute: executed.execute || null,
        jobStatus: executed.jobStatus || null,
        jobStatusError: safeText(executed.jobStatusError),
      },
    }, scope);
    return { ok: false, status: 502, error: failed?.error || 'OpenClaw did not confirm the post was published', post: failed };
  }

  const published = await markPublishedAfterSend(post, {
    status: 'published',
    publishedAt: new Date().toISOString(),
    remoteId,
    error: '',
    diagnostics: {
      ...(post.diagnostics && typeof post.diagnostics === 'object' ? post.diagnostics : {}),
      checkedAt: new Date().toISOString(),
      channel: 'facebook_personal',
      publishMode: 'openclaw_browser',
      openclawJobId: jobId,
      execute: executed.execute || null,
      jobStatus: executed.jobStatus || null,
      jobStatusError: safeText(executed.jobStatusError),
    },
  }, scope);

  logActivity({
    action: 'engage.social.facebook_personal_posted',
    entityType: 'engage_social_post',
    entityId: published?.id || null,
    summary: `Published Facebook Personal post ${published?.id || ''}`,
    meta: { remoteId: published?.remoteId || '', openclawJobId: jobId },
  });

  return { ok: true, status: 200, data: { post: published, remote: executed, ...(published?.recordNotSaved ? { warning: RECORD_NOT_SAVED_WARNING } : {}) } };
}

function normalizeBufferService(value) {
  const key = safeText(value).toLowerCase();
  if (key === 'x' || key === 'twitter') return 'twitter';
  if (key === 'tiktok' || key === 'tik tok') return 'tiktok';
  return key;
}

function normalizeAccountHandle(value) {
  return safeText(value).replace(/^@+/, '').toLowerCase();
}

function nextBufferRetryIso() {
  return new Date(Date.now() + 15 * 60 * 1000).toISOString();
}

async function resolveBufferChannelId(post, creds = null, { verifyExplicit = false } = {}) {
  const diag = post?.diagnostics && typeof post.diagnostics === 'object' ? post.diagnostics : {};
  const target = diag.bufferTarget && typeof diag.bufferTarget === 'object' ? diag.bufferTarget : {};
  const configured = creds || bufferClient.getBufferCredentials();
  const explicitChannelId = safeText(target.bufferChannelId || target.channelId);
  if (explicitChannelId) {
    if (verifyExplicit) {
      // SC-1065: a channel id typed into a request is accepted only if it is in
      // the Buffer account this project connected, never the agency's.
      const listed = await bufferClient.listChannels({}, configured);
      const own = listed.ok && (Array.isArray(listed.data?.channels) ? listed.data.channels : [])
        .some((c) => safeText(c?.id) === explicitChannelId);
      if (!own) {
        return {
          channelId: '',
          source: 'post.diagnostics.bufferTarget.channelId',
          target,
          error: listed.ok
            ? "That Buffer channel is not in this project's own Buffer account, so nothing was sent."
            : `Could not check this project's Buffer channels, so nothing was sent (${safeText(listed.error) || 'Buffer did not answer'}).`,
        };
      }
    }
    return {
      channelId: explicitChannelId,
      source: 'post.diagnostics.bufferTarget.channelId',
      target,
    };
  }

  const targetService = normalizeBufferService(target.platform || target.service || target.channel);
  const targetAccount = normalizeAccountHandle(target.account || target.userName || target.handle || target.displayName);
  if (targetService || targetAccount) {
    const listed = await bufferClient.listChannels({}, configured);
    if (listed.ok) {
      const channels = Array.isArray(listed.data?.channels) ? listed.data.channels : [];
      const match = channels.find((channel) => {
        const serviceMatches = !targetService || normalizeBufferService(channel?.service) === targetService;
        const accountCandidates = [
          channel?.name,
          channel?.displayName,
        ].map(normalizeAccountHandle).filter(Boolean);
        const accountMatches = !targetAccount || accountCandidates.includes(targetAccount);
        return serviceMatches && accountMatches;
      });
      if (match?.id) {
        return {
          channelId: safeText(match.id),
          source: 'buffer.channels.match',
          target,
          matchedChannel: {
            id: safeText(match.id),
            name: safeText(match.name),
            displayName: safeText(match.displayName),
            service: safeText(match.service),
          },
        };
      }
      if (!safeText(configured.defaultChannelId)) {
        return {
          channelId: '',
          source: 'buffer.channels.no_match',
          target,
          error: `No Buffer channel matched ${targetService || 'any platform'}:${targetAccount || 'any account'}`,
        };
      }
    } else if (!safeText(configured.defaultChannelId)) {
      return {
        channelId: '',
        source: 'buffer.channels.failed',
        target,
        error: listed.error || 'Could not list Buffer channels',
      };
    }
  }

  return {
    channelId: safeText(configured.defaultChannelId),
    source: 'buffer.default_channel_id',
    target,
  };
}

async function publishStoredPost(post, req, ctx = {}) {
  if (!post) return { ok: false, status: 404, error: 'Post not found' };
  // Someone else's send is in flight: touch nothing, not even to record a refusal.
  if (post.status === 'publishing') return { ...POST_CHANGED_RESULT };
  const scope = requestScopeForPublish(req, post);
  /**
   * What every publisher below resolves its credentials against — this
   * client's own connection first, the shared keys second (Connections 3 of 7,
   * 86bbpz1ed).
   *
   * The scheduled sender (`req.cronPublish`) is stricter, because nobody is
   * watching it: a post in a project uses that project's own connection and is
   * REFUSED when there is none, never sent from the shared keys (SC-1011,
   * lib/scheduledPostCredentials.js). A post with no project keeps the shared
   * keys, as before.
   */
  let publishCredOpts = { projectId: safeText(scope?.projectId), userId: safeText(scope?.userId) };
  const channel = String(post.channel || 'x').trim().toLowerCase();
  // LinkedIn and YouTube posts are drafts Dane posts by hand. Refuse in plain words
  // and leave the post exactly as it is: marking it failed would lock it out of
  // scheduling and campaigns (SC-1146).
  if (isDraftOnlyChannel(channel)) {
    return { ok: false, status: 400, error: `StarCaster cannot send ${channelName(channel)} posts. This one stays a draft: copy it across and post it by hand`, post };
  }
  let scheduledPlan = null;
  if (req?.cronPublish && PUBLISH_NOW_CHANNELS.includes(channel)) {
    scheduledPlan = await planScheduledCredentials(post, {
      resolveCredentials: connectionCredentials.resolveCredentials,
      getProjectName: async (id) => (await getPublicProjectById(id))?.data?.name,
    });
    if (!scheduledPlan.ok) {
      // A lookup that could not answer, or a connection that lapsed, stays
      // scheduled for the next 5-minute pass, but only for an hour past its time
      // (shouldRetryScheduled); anything else, or later, is failed with its reason.
      const retryable = shouldRetryScheduled(scheduledPlan, post);
      const refused = await refuseUnclaimed(post, {
        status: retryable ? 'scheduled' : 'failed',
        error: scheduledPlan.error,
        diagnostics: {
          checkedAt: new Date().toISOString(),
          channel,
          publishMode: 'cron',
          attempts: [{ endpoint: '', ok: false, status: scheduledPlan.status, message: scheduledPlan.error }],
        },
      }, scope);
      if (!refused) return { ...POST_CHANGED_RESULT };
      return { ok: false, status: scheduledPlan.status, error: scheduledPlan.error, post: refused };
    }
    publishCredOpts = scheduledPlan.credOpts;
  } else if (req?.cronPublish) {
    publishCredOpts = { envOnly: true };
  } else if (PUBLISH_NOW_CHANNELS.includes(channel)) {
    // A person pressing Send now (SC-1065): the shared accounts are for a
    // platform owner or admin only; anyone else needs their own connection.
    const callerPlan = await planCallerCredentials(post, {
      resolveCredentials: connectionCredentials.resolveCredentials,
      getProjectName: async (id) => (await getPublicProjectById(id))?.data?.name,
      isPlatformAdmin: isPlatformAdmin(req),
      userId: safeText(scope?.userId),
    });
    if (!callerPlan.ok) {
      const refused = await refuseUnclaimed(post, {
        status: 'failed',
        error: callerPlan.error,
        diagnostics: {
          checkedAt: new Date().toISOString(),
          channel,
          attempts: [{ endpoint: '', ok: false, status: callerPlan.status, message: callerPlan.error }],
        },
      }, scope);
      if (!refused) return { ...POST_CHANGED_RESULT };
      return { ok: false, status: callerPlan.status, error: callerPlan.error, post: refused };
    }
    publishCredOpts = callerPlan.credOpts;
  }

  if (!PUBLISH_NOW_CHANNELS.includes(channel)) {
    const skipped = await refuseUnclaimed(post, {
      status: 'failed',
      error: `Publishing for ${channel.toUpperCase()} is not configured yet`,
      diagnostics: {
        checkedAt: new Date().toISOString(),
        channel,
        attempts: [{
          endpoint: '',
          ok: false,
          status: 400,
          message: `Publishing for ${channel.toUpperCase()} is not configured yet`,
        }],
      },
    }, scope);
    if (!skipped) return { ...POST_CHANGED_RESULT };
    return { ok: false, status: 400, error: `Publishing for ${channel.toUpperCase()} is not configured yet`, post: skipped };
  }

  // Claim the post: it becomes "publishing" ONLY IF it is still in the status
  // this caller read, so of two passes holding the same due post exactly one
  // sends it (SC-1066). A post already on "publishing" is someone else's send.
  const claimed = await socialStore.claimPost(post.id, [post.status || 'scheduled'], { status: 'publishing', error: '' }, scope);
  if (!claimed) return { ...POST_CHANGED_RESULT };
  ctx.claimed = true; // from here a throw leaves the post on "publishing", so the caller must fail it
  const imageOpts = {
    imageUrl: String(post.imageUrl || '').trim(),
    imageAlt: String(post.imageAlt || '').trim(),
  };
  if (channel === 'facebook' || channel === 'instagram' || channel === 'threads') {
    const resolved = await resolvePostImageMeta(post, req, true);
    imageOpts.imageUrl = safeText(resolved.imageUrl);
    imageOpts.imageAlt = safeText(resolved.imageAlt);
  } else if (channel === 'bluesky') {
    const resolved = await resolvePostImageMeta(post, req, false);
    if (safeText(resolved.imageUrl)) {
      imageOpts.imageUrl = safeText(resolved.imageUrl);
      imageOpts.imageAlt = safeText(resolved.imageAlt);
    }
  }
  let result;
  let mediaUpload = null;
  if (channel === 'telegram') {
    result = await telegramClient.sendMessage(post.text);
  } else if (channel === 'bluesky') {
    const bsCreds = await blueskyClient.resolveBlueskyCredentials(publishCredOpts);
    result = await blueskyClient.createPost(post.text, imageOpts, bsCreds);
  } else if (channel === 'buffer') {
    const resolved = await resolvePostBufferMediaMeta(post, req);
    imageOpts.imageUrl = safeText(resolved.imageUrl);
    imageOpts.imageAlt = safeText(resolved.imageAlt);
    const videoUrl = safeText(resolved.videoUrl);
    const projectBufferOnly = !req?.cronPublish && !isPlatformAdmin(req);
    const bufferTarget = projectBufferOnly
      ? await resolveBufferChannelId(post, await bufferClient.resolveBufferCredentials(publishCredOpts), { verifyExplicit: true })
      : await resolveBufferChannelId(post);
    const bufferPlatform = bufferTargetPlatform(bufferTarget);
    if (!bufferTarget.channelId && bufferTarget.error) {
      result = { ok: false, status: 400, error: bufferTarget.error, data: { bufferTarget } };
    } else if (bufferPlatform === 'tiktok' && !videoUrl && !safeText(imageOpts.imageUrl)) {
      const mediaHints = Array.isArray(resolved.videoMediaResolution?.warnings)
        ? resolved.videoMediaResolution.warnings
        : [];
      result = {
        ok: false,
        status: 400,
        error: 'TikTok Buffer posts require a selected image or a publicly accessible video URL. Select a Primary Video on the campaign (Google Drive file must be shared as “Anyone with the link”), then retry.',
        data: {
          bufferTarget,
          bufferPlatform,
          videoUrl,
          primaryVideoId: safeText(resolved.primaryVideoId),
          imageUrl: safeText(imageOpts.imageUrl),
          videoMediaResolution: resolved.videoMediaResolution || null,
          mediaHints,
        },
      };
    } else {
      let publishVideoUrl = videoUrl;
      let videoStaging = null;
      const primaryVideoId = safeText(resolved.primaryVideoId);
      if (publishVideoUrl) {
        videoStaging = {
          ok: true,
          status: 200,
          data: {
            primaryVideoId,
            publicUrl: publishVideoUrl,
            source: 'direct_public_url',
            skipped: true,
            reason: 'Public video URL was sent directly to Buffer.',
          },
        };
      } else if (primaryVideoId && bufferPlatform === 'tiktok') {
        const creds = await bufferClient.resolveBufferCredentials(publishCredOpts);
        const staged = await stageCampaignVideoForBuffer(primaryVideoId, scope, req, creds);
        videoStaging = staged;
        if (staged.ok) {
          publishVideoUrl = safeText(staged.url);
        } else if (bufferPlatform === 'tiktok') {
          result = {
            ok: false,
            status: staged.status || 400,
            error: safeText(staged.error) || 'Could not stage campaign video for Buffer.',
            data: {
              bufferTarget,
              bufferPlatform,
              primaryVideoId,
              videoUrl: publishVideoUrl,
              videoMediaResolution: resolved.videoMediaResolution || null,
              videoStaging: staged.data || null,
            },
          };
        }
      }

      if (!result) {
        const bufferCreds = await bufferClient.resolveBufferCredentials(publishCredOpts);
        result = await bufferClient.createQueuedPost(post.text, {
          imageUrl: imageOpts.imageUrl,
          videoUrl: publishVideoUrl,
          channelId: bufferTarget.channelId,
        }, bufferCreds);
      }
      if (result && typeof result === 'object') {
        result.data = {
          ...(result.data || {}),
          videoUrl: publishVideoUrl,
          primaryVideoId,
          videoMediaResolution: resolved.videoMediaResolution || null,
          videoStaging: videoStaging?.ok ? videoStaging.data : (videoStaging?.data || videoStaging?.error || null),
          bufferTarget,
          bufferPlatform,
        };
      }
    }
  } else if (channel === 'facebook_personal') {
    const ctx = await resolveFacebookPersonalPublishContext(post, scope);
    if (!ctx.ok) {
      result = ctx;
    } else if (post.status === 'awaiting_approval' && safeText(post.diagnostics?.openclawJobId)) {
      result = { ok: false, status: 409, error: 'Post is already awaiting approval. Use Approve & Post when ready.' };
    } else {
      const queued = await facebookPersonalPublisher.queuePreviewJob({
        text: post.text,
        openclawProfile: ctx.data.openclawProfile,
        starcasterChannelId: ctx.data.starcasterChannelId,
        projectId: ctx.data.projectId,
        postId: post.id,
        taggedPeople: Array.isArray(post.diagnostics?.taggedPeople) ? post.diagnostics.taggedPeople : [],
      });
      if (!queued.ok) {
        result = queued;
      } else {
        const waiting = await socialStore.updatePost(post.id, {
          status: 'awaiting_approval',
          error: safeText(queued.previewError),
          diagnostics: {
            ...(post.diagnostics && typeof post.diagnostics === 'object' ? post.diagnostics : {}),
            checkedAt: new Date().toISOString(),
            channel,
            publishMode: 'openclaw_browser',
            openclawJobId: queued.jobId,
            openclawProfile: ctx.data.openclawProfile,
            starcasterChannelId: ctx.data.starcasterChannelId,
            preview: queued.preview || queued.create || null,
            previewStatus: Number(queued.previewStatus || 0) || 0,
            previewError: safeText(queued.previewError),
          },
        }, scope);
        logActivity({
          action: 'engage.social.facebook_personal_preview_queued',
          entityType: 'engage_social_post',
          entityId: waiting?.id || null,
          summary: `Facebook Personal post ${waiting?.id || ''} queued for preview`,
          meta: { openclawJobId: queued.jobId, openclawProfile: ctx.data.openclawProfile },
        });
        return { ok: true, status: 202, data: { post: waiting, remote: { mode: 'awaiting_approval', jobId: queued.jobId, preview: queued.preview } } };
      }
    }
  } else if (channel === 'facebook') {
    const fbCreds = await metaClients.resolveFacebookCredentials(publishCredOpts);
    result = await metaClients.createFacebookPost(post.text, imageOpts, fbCreds);
  } else if (channel === 'threads') {
    const thCreds = await metaClients.resolveThreadsCredentials(publishCredOpts);
    result = await metaClients.createThreadsPost(post.text, imageOpts, thCreds);
  } else if (channel === 'instagram') {
    const igCreds = await metaClients.resolveInstagramCredentials(publishCredOpts);
    result = await metaClients.createInstagramPost(post.text, imageOpts, igCreds);
  } else {
    // Resolve ONCE for the whole X publish — the auth check, the media upload
    // and the post itself. Two lookups can disagree if a connection changes
    // between them, and uploading media under one account then posting under
    // another fails with no useful error on it: X answers 400 "media id not
    // found", which names neither account.
    const xResolved = await xClient.resolveXCredentials(publishCredOpts);
    const xCredOpts = xResolved.ok ? { credentials: xResolved.creds } : publishCredOpts;
    const authCheck = await xClient.checkAuth(xCredOpts);
    if (!authCheck.ok) {
      result = {
        ok: false,
        status: authCheck.status || 502,
        error: safeText(authCheck.error) || 'X authentication failed before publish',
      };
    } else {
      const resolved = await resolvePostImageMeta(post, req, false);
      imageOpts.imageUrl = safeText(resolved.imageUrl);
      imageOpts.imageAlt = safeText(resolved.imageAlt);
      const maxMediaBytes = 5 * 1024 * 1024;
      let mediaIds = [];
      const bytesRes = await loadImageBytesForSocialPublish(resolved.imageUrl, resolved.primaryImageId, scope);
      mediaUpload = { attempted: false, ok: false, status: 0, error: '' };
      if (bytesRes.ok && bytesRes.buffer.length <= maxMediaBytes) {
        mediaUpload.attempted = true;
        const upload = await xClient.uploadMediaSimple(bytesRes.buffer, bytesRes.contentType, xCredOpts);
        mediaUpload = {
          attempted: true,
          ok: Boolean(upload.ok),
          status: Number(upload.status || 0) || 0,
          error: safeText(upload.error),
          mediaId: safeText(upload.mediaId),
        };
        if (upload.ok && upload.mediaId) mediaIds = [upload.mediaId];
      } else if (safeText(resolved.imageUrl)) {
        mediaUpload = {
          attempted: true,
          ok: false,
          status: 0,
          error: safeText(bytesRes.error) || 'Could not load image bytes for publish',
          mediaId: '',
        };
      }
      result = await xClient.createPost(post.text, { mediaIds, ...xCredOpts });
    }
  }
  if (!result.ok) {
    if (channel === 'buffer' && result.code === 'BUFFER_QUEUE_FULL') {
      const retryAt = nextBufferRetryIso();
      const held = await markFailedKeepingReason(post, {
        status: 'scheduled',
        scheduledFor: retryAt,
        error: '',
        diagnostics: {
          checkedAt: new Date().toISOString(),
          channel,
          publishMode: req?.cronPublish ? 'cron' : 'session',
          imageUrl: safeText(imageOpts.imageUrl || post?.imageUrl || ''),
          videoUrl: safeText(result.data?.videoUrl),
          primaryVideoId: safeText(result.data?.primaryVideoId),
          externalQueue: 'starcaster_waiting_for_buffer_capacity',
          retryAt,
          bufferTarget: result.data?.bufferTarget || result.data?.queue || null,
          endpoint: String(result.endpoint || ''),
          status: Number(result.status || 0) || 0,
          attempts: Array.isArray(result.attempts) ? result.attempts : [],
          payload: result.data || null,
        },
      }, scope);
      logActivity({
        action: 'engage.social.buffer_waiting',
        entityType: 'engage_social_post',
        entityId: held?.id || null,
        summary: `Buffer queue full; Starcaster will retry ${held?.id || ''}`,
        meta: { retryAt, channel, buffer: result.data || null },
      });
      return {
        ok: true,
        status: 202,
        data: {
          post: held,
          remote: {
            queuedExternally: false,
            reason: 'BUFFER_QUEUE_FULL',
            retryAt,
            queue: result.data?.queue || null,
          },
        },
      };
    }
    const xDiag = channel === 'x'
      ? {
        session: getProviderCredentialDiagnostics('x'),
        cron: getProviderCredentialDiagnostics('x', { envOnly: true }),
      }
      : null;
    const publishError = channel === 'x'
      ? formatXPublishError(result, mediaUpload)
      : String(result.error || 'Unknown publish error');
    const failed = await markFailedKeepingReason(post, {
      status: 'failed',
      error: publishError,
      diagnostics: {
        checkedAt: new Date().toISOString(),
        channel,
        publishMode: req?.cronPublish ? 'cron' : 'session',
        credentialSources: xDiag?.session?.sources || null,
        cronCredentialSources: xDiag?.cron?.sources || null,
        mediaUpload: channel === 'x' ? mediaUpload : null,
        endpoint: String(result.endpoint || ''),
        status: Number(result.status || 0) || 0,
        imageUrl: channel === 'buffer' ? safeText(imageOpts.imageUrl || post?.imageUrl || '') : '',
        videoUrl: channel === 'buffer' ? safeText(result.data?.videoUrl) : '',
        primaryVideoId: channel === 'buffer' ? safeText(result.data?.primaryVideoId) : '',
        videoMediaResolution: channel === 'buffer' ? (result.data?.videoMediaResolution || null) : null,
        videoStaging: channel === 'buffer' ? (result.data?.videoStaging || null) : null,
        bufferPlatform: channel === 'buffer' ? safeText(result.data?.bufferPlatform) : '',
        attempts: Array.isArray(result.attempts) ? result.attempts : [],
        payload: result.data || null,
      },
    }, scope);
    return { ...result, post: failed };
  }

  const published = await markPublishedAfterSend(post, {
    status: 'published',
    publishedAt: new Date().toISOString(),
    remoteId: String(result.data?.id || result.data?.messageId || ''),
    error: '',
    diagnostics: {
      checkedAt: new Date().toISOString(),
      channel,
      endpoint: String(result.data?.endpoint || ''),
      status: Number(result.status || 0) || 0,
      imageUrl: safeText(imageOpts.imageUrl || post?.imageUrl || ''),
      videoUrl: channel === 'buffer' ? safeText(result.data?.videoUrl) : '',
      primaryVideoId: channel === 'buffer' ? safeText(result.data?.primaryVideoId) : '',
      externalQueue: channel === 'buffer' ? 'buffer' : '',
      externalDueAt: channel === 'buffer' ? safeText(result.data?.dueAt) : '',
      bufferTarget: channel === 'buffer' ? (result.data?.bufferTarget || null) : null,
      attempts: Array.isArray(result.data?.attempts) ? result.data.attempts : [],
    },
  }, scope);

  logActivity({
    action: channel === 'telegram'
        ? 'engage.social.telegram_posted'
        : (channel === 'bluesky'
          ? 'engage.social.bluesky_posted'
          : (channel === 'facebook'
            ? 'engage.social.facebook_posted'
            : (channel === 'facebook_personal'
              ? 'engage.social.facebook_personal_posted'
              : (channel === 'threads'
              ? 'engage.social.threads_posted'
              : (channel === 'instagram'
                ? 'engage.social.instagram_posted'
                : (channel === 'buffer' ? 'engage.social.buffer_queued' : 'engage.social.x_posted')))))),
    entityType: 'engage_social_post',
    entityId: published?.id || null,
    summary: channel === 'buffer'
      ? `Queued Buffer post ${published?.id || ''}`
      : `Published ${channel.toUpperCase()} post ${published?.id || ''}`,
    meta: { remoteId: published?.remoteId || '' },
  });

  return { ok: true, status: 200, data: { post: published, remote: result.data, ...(published?.recordNotSaved ? { warning: RECORD_NOT_SAVED_WARNING } : {}) } };
}

function sendRedirect(res, location) {
  res.statusCode = 302;
  res.setHeader('Location', String(location || '/'));
  res.setHeader('Cache-Control', 'no-store');
  res.end();
  return true;
}

function settingsOAuthReturnUrl(origin, params = {}) {
  const base = `${String(origin || '').replace(/\/+$/, '')}/#page=settingsApisPage`;
  const query = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    const text = safeText(value);
    if (text) query.set(key, text);
  });
  const qs = query.toString();
  return qs ? `${base}&${qs}` : base;
}

/**
 * THE ONE GATE ON WHAT A REFUSAL IS ALLOWED TO SAY TO A CLIENT.
 *
 * Connections 6b of 7 (86bbu50mb), review round 2. Round 1 stopped a raw 502
 * HTML page reaching an amber card through the STORED cause. The identical page
 * was still reaching a client through the CARRIED one, and by the same route:
 *
 *     exchange() -> completeOAuthCodeExchange() -> exchangeCodeForToken()
 *                -> fetchJson()   (lib/connections/adapters/facebookPage.js)
 *
 * `fetchJson` falls back to the entire raw response body when it will not parse
 * as JSON, `contract.normalize` passes `result.error` straight through, and
 * `completeConnectionsOAuth` puts that into `connect_error`. Measured with a
 * 502 stubbed at the adapter, the Facebook Page card read
 * "<!DOCTYPE html>\n<html>\n<head><title>502 Bad Gateway</title>…" in amber.
 * Note it was 165 characters — inside the length limit on either path, so
 * length would not have caught it; the markup test is what does. That is why
 * round 3's fix could raise the connect limit to 1000 without weakening this:
 * the two halves catch different things, and this is the markup half's case.
 *
 * ── Why the gate is HERE and not in the panel ──────────────────────────────
 *
 * Eight sites in this file set `connect_error`, in two different functions, and
 * one of them (the X callback) forwards `error_description` written by the
 * platform — text from outside our code entirely. Gating each site is eight
 * chances to forget, and forgetting one is exactly how this defect survived
 * round 1. Every one of them goes through `connectionsReturnUrl`, so this is
 * the single point where the server hands text to a browser, which makes it the
 * mirror of round 1's fix: that one sits in the route that SERVES the stored
 * cause, this one in the code that SERVES the carried cause. It also means the
 * markup never enters the URL at all — not the address bar, not history, not an
 * access log of the redirect — which a gate in the client could not achieve.
 *
 * It does not weaken acceptance criterion 5. A real adapter sentence still
 * arrives untouched; a cause either comes through verbatim or is dropped for
 * the generic line, and nothing is ever reworded.
 */
function clientSafeConnectParams(params) {
  const out = { ...(params || {}) };
  const provider = safeText(out.connect_provider);
  const displayName = connectionsRegistry.getEntry(provider)?.displayName
    || provider
    || 'This platform';

  const error = safeText(out.connect_error);
  if (error && !readsAsClientProse(error, 'connect')) {
    out.connect_error = `${displayName} refused the connection`;
  }

  // A milder notice has no generic line to fall back to — it exists to add
  // detail a client did not have. Machinery in that slot is worth less than
  // nothing, so it is dropped rather than replaced.
  const notice = safeText(out.connect_notice);
  if (notice && !readsAsClientProse(notice, 'connect')) {
    out.connect_notice = '';
  }

  return out;
}

/**
 * Where the browser lands after a CONNECTIONS-screen sign-in, as opposed to the
 * operator's own APIs page above. Connections 5 of 7 (86bbpz1gk).
 *
 * A different screen because it is a different person doing a different job:
 * `settingsApisPage` is where Dane pastes platform keys, and a client who
 * pressed Connect on the Connections screen must come back to the Connections
 * screen or the round trip visibly loses them.
 *
 * The panel re-reads GET /api/connections when it mounts, so a connection that
 * succeeded is already on the card by the time this lands — nothing has to be
 * passed through the URL for the happy path. The parameters are carried for a
 * REFUSAL, which the card cannot know about because nothing was stored: they
 * are what a follow-up slice renders. Naming them generically
 * (`connect_*`, never `ig_*`) is deliberate — the next redirect platform
 * inherits them instead of adding a third set.
 */
function connectionsReturnUrl(origin, params = {}) {
  const base = `${String(origin || '').replace(/\/+$/, '')}/#page=settingsConnectionsPage`;
  const query = new URLSearchParams();
  Object.entries(clientSafeConnectParams(params)).forEach(([key, value]) => {
    const text = safeText(value);
    if (text) query.set(key, text);
  });
  const qs = query.toString();
  return qs ? `${base}&${qs}` : base;
}

/**
 * Finish a Connections-screen sign-in for a provider that is NOT the legacy
 * Facebook Page flow. Connections 5 of 7 (86bbpz1gk).
 *
 * Meta registers ONE redirect_uri for this app — the Facebook callback below —
 * so Instagram, which is the same Meta grant with two more scopes, comes back
 * through that same URL. The signed state says which adapter asked
 * (lib/metaOAuthState.js), and this is what it dispatches to.
 *
 * It has to complete the connection here rather than bounce the code back to
 * the panel, because an OAuth code can be exchanged exactly once: handing it to
 * the browser to POST at /finish would spend it on the trip and fail with a
 * Meta error naming none of this.
 *
 * The storing itself is lib/connections/completeConnection.js — the same code
 * path POST /api/connections/:provider/finish uses, not a second copy of it.
 */
async function completeConnectionsOAuth({ provider, code, redirectUri, state, nonce, scope, origin, res }) {
  const entry = connectionsRegistry.getEntry(provider);
  const adapterRes = connectionsRegistry.getAdapter(provider);
  const displayName = entry?.displayName || provider;
  if (!adapterRes.ok) {
    return sendRedirect(res, connectionsReturnUrl(origin, {
      connect_oauth: 'error',
      connect_provider: provider,
      connect_error: adapterRes.error,
    }));
  }

  // `state` and `nonce` are carried through for PKCE. Only X reads them today
  // (lib/connections/adapters/x.js derives its code_verifier from the nonce);
  // the Meta adapters ignore both, so passing them costs nothing and means the
  // next PKCE provider is a new adapter rather than a change here.
  const exchanged = await adapterRes.data.exchange({ code, redirectUri, state, nonce });
  if (!exchanged.ok) {
    // The adapter's own sentence, verbatim. For Instagram this is the whole
    // point of the slice: a personal account or an unlinked one produces plain
    // English naming what to change, and passing it through unedited is what
    // stops it becoming "OAuthException" again by the time it reaches a client.
    return sendRedirect(res, connectionsReturnUrl(origin, {
      connect_oauth: 'error',
      connect_provider: provider,
      connect_error: exchanged.error || `${displayName} refused the connection`,
      connect_code: exchanged.code || '',
    }));
  }

  const stored = await storeAccounts({
    provider,
    displayName,
    accounts: exchanged.data?.accounts,
    scope,
  });
  if (!stored.ok) {
    return sendRedirect(res, connectionsReturnUrl(origin, {
      connect_oauth: 'error',
      connect_provider: provider,
      connect_error: stored.error,
      connect_code: stored.code || '',
    }));
  }

  return sendRedirect(res, connectionsReturnUrl(origin, {
    connect_oauth: 'connected',
    connect_provider: provider,
    connect_account: stored.data.activeAccountId,
    connect_choose: stored.data.needsAccountChoice ? '1' : '',
  }));
}

async function markFacebookPageConnectedGates(scope) {
  try {
    await connectionOpsStore.updateGate('facebook', 'saved_credentials', true, scope);
    await connectionOpsStore.updateGate('facebook', 'auth_check_passed', true, scope);
  } catch {
    // Non-fatal: gates can be marked manually.
  }
}

async function handle(req, res, pathname, method) {
  pathname = String(pathname || '').replace(/^\/api\/engage\/social(?=\/|$)/, '/api/promote/social');
  const requestMethod = String(method || '').toUpperCase();
  const projectScope = requestProjectScope(req);

  if (pathname === '/api/engage/reddit/status' && requestMethod === 'GET') {
    const creds = redditClient.getRedditCredentials();
    const status = {
      configured: redditClient.isConfigured(creds),
      hasClientId: Boolean(creds.clientId),
      hasClientSecret: Boolean(creds.clientSecret),
      hasRefreshToken: Boolean(creds.refreshToken),
      username: creds.username || '',
      userAgent: creds.userAgent || '',
    };
    if (!status.configured) {
      return sendOk(res, 200, { ...status, authOk: false, auth: null }, { status: { ...status, authOk: false, auth: null } }), true;
    }
    const auth = await redditClient.checkAuth(creds);
    return sendOk(
      res,
      200,
      {
        ...status,
        authOk: Boolean(auth.ok),
        auth: auth.ok ? { name: String(auth.data?.name || '') } : { error: String(auth.error || 'Auth failed') },
      },
      {
        status: {
          ...status,
          authOk: Boolean(auth.ok),
          auth: auth.ok ? { name: String(auth.data?.name || '') } : { error: String(auth.error || 'Auth failed') },
        },
      }
    ), true;
  }

  if (pathname === '/api/engage/reddit/discovery' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const target = safeText(body?.target);
    if (!target) {
      return sendErr(res, 400, 'target is required (subreddit or Reddit post URL)', { code: 'VALIDATION_ERROR' }), true;
    }
    const result = await discoverRedditThreads({
      target,
      source_mode: body?.source_mode || body?.sourceMode,
      sort: body?.sort,
      max_posts: body?.max_posts || body?.maxPosts,
      keyword: body?.keyword,
      min_score: body?.min_score || body?.minScore,
      min_comments: body?.min_comments || body?.minComments,
      start_time: body?.start_time || body?.startTime,
      end_time: body?.end_time || body?.endTime,
    });
    if (!result.ok) {
      return sendErr(res, result.status || 500, result.error || 'Reddit thread discovery failed', { code: 'REDDIT_DISCOVERY_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, result.data, { total: Array.isArray(result.data?.candidates) ? result.data.candidates.length : 0 }), true;
  }

  if (pathname === '/api/engage/reddit/reply-candidates' && requestMethod === 'POST') {
    if (checkEndpointLimit(req, res, 'ai.replyCandidates')) return true;
    const body = await parseJsonBody(req);
    const target = safeText(body?.target);
    if (!target) {
      return sendErr(res, 400, 'target is required (Reddit thread URL)', { code: 'VALIDATION_ERROR' }), true;
    }
    const result = await generateRedditReplyCandidates({
      target,
      source_mode: body?.source_mode || body?.sourceMode,
      comment_limit: body?.comment_limit || body?.commentLimit,
      scope: projectScope,
    });
    if (!result.ok) {
      return sendErr(res, result.status || 500, result.error || 'Could not generate Reddit reply candidates', { code: 'REDDIT_REPLY_CANDIDATES_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, result.data, { total: Array.isArray(result.data?.replies) ? result.data.replies.length : 0 }), true;
  }

  if (pathname === '/api/engage/bluesky/discovery' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const target = safeText(body?.target);
    if (!target) {
      return sendErr(res, 400, 'target is required (handle, feed, or BlueSky post URL)', { code: 'VALIDATION_ERROR' }), true;
    }
    const result = await discoverBlueskyThreads({
      target,
      source_mode: body?.source_mode || body?.sourceMode,
      sort: body?.sort,
      max_posts: body?.max_posts || body?.maxPosts,
      keyword: body?.keyword,
      min_likes: body?.min_likes || body?.minLikes,
      min_replies: body?.min_replies || body?.minReplies,
      start_time: body?.start_time || body?.startTime,
      end_time: body?.end_time || body?.endTime,
    });
    if (!result.ok) {
      return sendErr(res, result.status || 500, result.error || 'BlueSky thread discovery failed', { code: 'BLUESKY_DISCOVERY_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, result.data, { total: Array.isArray(result.data?.candidates) ? result.data.candidates.length : 0 }), true;
  }

  if (pathname === '/api/engage/bluesky/reply-candidates' && requestMethod === 'POST') {
    if (checkEndpointLimit(req, res, 'ai.replyCandidates')) return true;
    const body = await parseJsonBody(req);
    const target = safeText(body?.target);
    if (!target) {
      return sendErr(res, 400, 'target is required (BlueSky post URL)', { code: 'VALIDATION_ERROR' }), true;
    }
    const result = await generateBlueskyReplyCandidates({
      target,
      source_mode: body?.source_mode || body?.sourceMode,
      context_limit: body?.context_limit || body?.contextLimit,
      user_id: req.authUser?.id || req.authUser?.email || '',
      userEmail: req.authUser?.email || '',
      scope: projectScope,
    });
    if (!result.ok) {
      return sendErr(res, result.status || 500, result.error || 'Could not generate BlueSky reply candidates', { code: 'BLUESKY_REPLY_CANDIDATES_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, result.data, { total: Array.isArray(result.data?.replies) ? result.data.replies.length : 0 }), true;
  }

  if (pathname === '/api/engage/reddit/comment' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const target = String(body?.target || '').trim();
    const targetKind = String(body?.targetKind || 'post').trim().toLowerCase() === 'comment' ? 'comment' : 'post';
    const text = String(body?.text || '').trim();
    if (!target) return sendErr(res, 400, 'target is required (Reddit URL or thing id)', { code: 'VALIDATION_ERROR' }), true;
    if (!text) return sendErr(res, 400, 'text is required', { code: 'VALIDATION_ERROR' }), true;
    if (text.length > 10000) return sendErr(res, 400, 'Reddit comments must be 10000 characters or fewer', { code: 'VALIDATION_ERROR' }), true;

    const thingId = redditClient.parseThingId(target, targetKind);
    if (!thingId) {
      return sendErr(res, 400, 'Could not resolve Reddit thing id. Use a discussion URL or thing id (t3_xxx/t1_xxx).', { code: 'VALIDATION_ERROR' }), true;
    }

    const publish = await redditClient.createComment({ thingId, text });
    if (!publish.ok) {
      return sendErr(res, publish.status || 502, `Reddit API error: ${String(publish.error || 'unknown error')}`, {
        code: 'REDDIT_COMMENT_FAILED',
      }), true;
    }

    const result = {
      thingId,
      targetKind,
      comment: publish.data?.comment || null,
      response: publish.data?.response || null,
      postedAt: new Date().toISOString(),
    };
    logActivity({
      action: 'engage.reddit.comment_posted',
      entityType: 'engage_reddit_comment',
      entityId: String(result.comment?.data?.id || ''),
      summary: `Posted Reddit comment on ${thingId}`,
      meta: { thingId, targetKind },
    });
    return sendOk(res, 200, result, { result }), true;
  }

  if (pathname === '/api/engage/reddit/comment-openclaw' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const target = String(body?.target || '').trim();
    const targetKind = String(body?.targetKind || 'post').trim().toLowerCase() === 'comment' ? 'comment' : 'post';
    const text = String(body?.text || '').trim();
    if (!target) return sendErr(res, 400, 'target is required (Reddit URL or thing id)', { code: 'VALIDATION_ERROR' }), true;
    if (!text) return sendErr(res, 400, 'text is required', { code: 'VALIDATION_ERROR' }), true;
    if (text.length > 10000) return sendErr(res, 400, 'Reddit comments must be 10000 characters or fewer', { code: 'VALIDATION_ERROR' }), true;

    const relay = await relayOpenClaw('create_job', {
      manual_confirmed: true,
      role: 'operator',
      type: 'engage.reddit.comment',
      payload: {
        target,
        target_kind: targetKind,
        text,
        instructions: 'Open Reddit, authenticate as the configured user profile, and submit this comment safely to the specified target.',
      },
    });
    if (!relay.ok) {
      return sendErr(res, relay.status || 502, `OpenClaw error: ${String(relay.error || 'failed to queue Reddit comment job')}`, {
        code: 'OPENCLAW_COMMENT_JOB_FAILED',
        details: relay.data ? [JSON.stringify(relay.data)] : [],
      }), true;
    }

    const result = {
      mode: 'openclaw',
      queuedAt: new Date().toISOString(),
      job: relay.data || {},
      target,
      targetKind,
    };
    logActivity({
      action: 'engage.reddit.comment_openclaw_queued',
      entityType: 'engage_reddit_comment',
      entityId: String(relay.data?.id || relay.data?.job_id || ''),
      summary: `Queued OpenClaw Reddit comment job for ${targetKind}`,
      meta: { target, targetKind },
    });
    return sendOk(res, 202, result, { result }), true;
  }

  if (pathname === '/api/promote/social/x/status' && requestMethod === 'GET') {
    const creds = xClient.getXCredentials();
    const diag = getProviderCredentialDiagnostics('x');
    const payload = {
      configured: xClient.isConfigured(),
      accountName: creds.accountName || '',
      hasApiKey: Boolean(creds.apiKey),
      hasApiSecret: Boolean(creds.apiSecret),
      hasAccessToken: Boolean(creds.accessToken),
      hasAccessTokenSecret: Boolean(creds.accessTokenSecret),
      preview: {
        apiKey: diag.preview?.api_key || '',
        apiSecret: diag.preview?.api_secret || '',
        accessToken: diag.preview?.access_token || '',
        accessTokenSecret: diag.preview?.access_token_secret || '',
      },
      sources: {
        apiKey: diag.sources?.api_key || 'missing',
        apiSecret: diag.sources?.api_secret || 'missing',
        accessToken: diag.sources?.access_token || 'missing',
        accessTokenSecret: diag.sources?.access_token_secret || 'missing',
        accountName: diag.sources?.account_name || 'missing',
      },
      envKeys: {
        apiKey: diag.envKeys?.api_key || 'X_API_KEY',
        apiSecret: diag.envKeys?.api_secret || 'X_API_SECRET',
        accessToken: diag.envKeys?.access_token || 'X_ACCESS_TOKEN',
        accessTokenSecret: diag.envKeys?.access_token_secret || 'X_ACCESS_TOKEN_SECRET',
        accountName: diag.envKeys?.account_name || 'X_ACCOUNT_NAME',
      },
      runtime: diag.runtime || {},
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/x/auth-test' && requestMethod === 'GET') {
    const creds = xClient.getXCredentials();
    const configured = xClient.isConfigured();
    if (!configured) {
      return sendOk(res, 200, {
        configured: false,
        authOk: false,
        error: 'Missing X credentials',
      }, {
        configured: false,
        authOk: false,
      }), true;
    }
    const auth = await xClient.checkAuth();
    if (!auth.ok) {
      const errMsg = String(auth.error || 'X auth test failed');
      return sendOk(res, 200, {
        configured: true,
        authOk: false,
        status: Number(auth.status || 0) || 0,
        error: errMsg,
        attempts: Array.isArray(auth.attempts) ? auth.attempts : [],
        accountName: creds.accountName || '',
      }, {
        configured: true,
        authOk: false,
        error: errMsg,
      }), true;
    }
    return sendOk(res, 200, {
      configured: true,
      authOk: true,
      status: Number(auth.status || 200) || 200,
      accountName: creds.accountName || '',
      user: auth.data?.user || null,
      attempts: Array.isArray(auth.data?.attempts) ? auth.data.attempts : [],
    }, {
      configured: true,
      authOk: true,
    }), true;
  }

  if (pathname === '/api/promote/social/telegram/status' && requestMethod === 'GET') {
    const creds = telegramClient.getTelegramCredentials();
    const payload = {
      configured: telegramClient.isConfigured(creds),
      hasBotToken: Boolean(creds.botToken),
      hasChatId: Boolean(creds.chatId),
      baseUrl: creds.baseUrl || '',
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/bluesky/status' && requestMethod === 'GET') {
    const creds = blueskyClient.getBlueskyCredentials();
    const payload = {
      configured: blueskyClient.isConfigured(creds),
      hasIdentifier: Boolean(creds.identifier),
      hasAppPassword: Boolean(creds.appPassword),
      serviceUrl: creds.serviceUrl || '',
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/bluesky/auth-test' && requestMethod === 'GET') {
    const creds = blueskyClient.getBlueskyCredentials();
    const configured = blueskyClient.isConfigured(creds);
    if (!configured) {
      return sendOk(res, 200, {
        configured: false,
        authOk: false,
        error: 'Missing Bluesky identifier/app password',
      }, {
        configured: false,
        authOk: false,
      }), true;
    }
    const auth = await blueskyClient.createSession(creds);
    if (!auth.ok) {
      return sendOk(res, 200, {
        configured: true,
        authOk: false,
        status: Number(auth.status || 0) || 0,
        endpoint: String(auth.endpoint || ''),
        error: String(auth.error || 'Auth failed'),
      }, {
        configured: true,
        authOk: false,
      }), true;
    }
    return sendOk(res, 200, {
      configured: true,
      authOk: true,
      did: String(auth.did || ''),
      endpoint: String(auth.endpoint || ''),
      status: Number(auth.status || 200) || 200,
    }, {
      configured: true,
      authOk: true,
    }), true;
  }

  if (pathname === '/api/promote/social/facebook-personal/status' && requestMethod === 'GET') {
    const payload = {
      configured: facebookPersonalPublisher.isOpenClawConfigured(),
      publishMode: 'openclaw_browser',
      protocol: 'openresponses_v1',
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/facebook-personal/auth-test' && requestMethod === 'GET') {
    const { testOpenClawGateway } = require('../lib/openclawResponsesClient');
    const result = await testOpenClawGateway();
    const payload = {
      authOk: !!result.authOk,
      configured: facebookPersonalPublisher.isOpenClawConfigured(),
      protocol: result.protocol || 'openresponses_v1',
      baseUrl: safeText(result.baseUrl),
      error: safeText(result.error),
      sample: safeText(result.sample),
    };
    if (!result.ok) {
      return sendErr(res, result.status || 502, payload.error || 'OpenClaw gateway auth test failed', {
        code: 'OPENCLAW_AUTH_FAILED',
        details: payload,
      }), true;
    }
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/facebook/oauth/start' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    if (!scope.projectId) {
      return sendErr(res, 400, 'Active project is required', { code: 'PROJECT_REQUIRED' }), true;
    }
    // Through the registry rather than straight at Meta: this endpoint is the
    // proof that the adapter contract can carry a flow that already worked
    // (Connections 2 of 7). Its URL, its errors and its response body are
    // deliberately unchanged — if anything here reads differently to the
    // browser, the port is wrong.
    const adapterRes = connectionsRegistry.getAdapter('facebook_page');
    if (!adapterRes.ok) {
      return sendErr(res, adapterRes.status || 500, adapterRes.error, { code: 'FACEBOOK_ADAPTER_UNAVAILABLE' }), true;
    }
    const facebookAdapter = adapterRes.data;
    if (!facebookAdapter.isConfigured()) {
      return sendErr(res, 400, 'Meta app_id and app_secret are required (Vercel env or Settings > APIs > Meta)', { code: 'META_APP_NOT_CONFIGURED' }), true;
    }
    const bound = oauthBinding.startHost(req);
    const start = facebookAdapter.authorizeUrl({
      projectId: scope.projectId,
      userId: scope.userId,
      bound,
    });
    if (!start.ok) {
      return sendErr(res, start.status || 400, start.error || 'Could not start Facebook OAuth', { code: 'FACEBOOK_OAUTH_START_FAILED' }), true;
    }
    if (bound) oauthBinding.issueBinding(req, res, start.data?.authorizeUrl || start.data?.url || '');
    return sendOk(res, 200, start.data, start.data), true;
  }

  /**
   * X's OWN callback. Connections 7 of 7 (86bbpz1hu).
   *
   * A separate URL from Meta's, and it has to be: a provider only accepts a
   * redirect_uri registered with it, and this one is registered at
   * developer.x.com rather than in the Meta app. The path is the adapter's
   * `callbackPath` — read from the adapter rather than written out again here,
   * because two copies of a registered URL is one typo away from a sign-in that
   * fails for every client with an error naming none of this.
   *
   * Everything about WHOSE connection this is comes from the signed state, not
   * from the session: the browser arriving here has been at x.com and carries
   * no project header, which is exactly why this route is exempt from the
   * project-context requirement in routes/index.js.
   */
  if (pathname === connectionsRegistry.getEntry('x')?.adapter?.callbackPath && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const origin = getAppPublicOrigin(req);
    const xAdapterRes = connectionsRegistry.getAdapter('x');
    if (!xAdapterRes.ok) {
      return sendRedirect(res, connectionsReturnUrl(origin, {
        connect_oauth: 'error',
        connect_provider: 'x',
        connect_error: xAdapterRes.error,
      })), true;
    }

    // X reports a refusal on the redirect rather than at the token endpoint —
    // a client pressing Cancel arrives here with `error=access_denied` and no
    // code. Passing its own words through means "you cancelled" reads as
    // cancelling rather than as a failure.
    const oauthError = safeText(urlObj.searchParams.get('error'));
    if (oauthError) {
      return sendRedirect(res, connectionsReturnUrl(origin, {
        connect_oauth: 'error',
        connect_provider: 'x',
        connect_error: safeText(urlObj.searchParams.get('error_description')) || oauthError,
      })), true;
    }

    const stateRaw = safeText(urlObj.searchParams.get('state'));
    const stateRes = verifyOAuthState(stateRaw);
    if (!stateRes.ok) {
      return sendRedirect(res, connectionsReturnUrl(origin, {
        connect_oauth: 'error',
        connect_provider: 'x',
        connect_error: stateRes.error || 'Invalid OAuth state',
      })), true;
    }
    // The state is signed, so a request that reaches here has not been tampered
    // with — but it could still be a state built for ANOTHER provider and
    // replayed at this URL, which would run X's exchange against a Meta code.
    if (safeText(stateRes.data.provider) !== 'x') {
      return sendRedirect(res, connectionsReturnUrl(origin, {
        connect_oauth: 'error',
        connect_provider: 'x',
        connect_error: 'This sign-in did not begin as an X connection.',
      })), true;
    }

    const xBindingHop = oauthBinding.bounceHost(req, stateRes.data);
    if (xBindingHop && await oauthBinding.bounceAllowed(xBindingHop, stateRes.data.projectId)) {
      return sendRedirect(res, oauthBinding.bounceUrl(req, xBindingHop)), true;
    }
    const xBinding = oauthBinding.checkBinding(req, stateRes.data);
    if (!xBinding.ok) {
      return sendRedirect(res, connectionsReturnUrl(origin, {
        connect_oauth: 'error',
        connect_provider: 'x',
        connect_error: xBinding.error,
      })), true;
    }

    const code = safeText(urlObj.searchParams.get('code'));
    if (!code) {
      return sendRedirect(res, connectionsReturnUrl(origin, {
        connect_oauth: 'error',
        connect_provider: 'x',
        connect_error: 'Missing OAuth code',
      })), true;
    }

    return await completeConnectionsOAuth({
      provider: 'x',
      code,
      redirectUri: xAdapterRes.data.callbackUrl(),
      state: stateRaw,
      nonce: stateRes.data.nonce,
      scope: { projectId: stateRes.data.projectId, userId: stateRes.data.userId },
      origin,
      res,
    }), true;
  }

  if (pathname === '/api/promote/social/facebook/oauth/callback' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    // The origin the BROWSER is sent back to when this is over — the admin app
    // the client is standing in, so it stays request-based and a local sign-in
    // returns locally. The redirect_uri below is a different thing entirely:
    // it is registered with Meta, so it comes from the adapter's pinned origin.
    const origin = getAppPublicOrigin(req);
    const callbackAdapterRes = connectionsRegistry.getAdapter('facebook_page');
    if (!callbackAdapterRes.ok) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: callbackAdapterRes.error,
      })), true;
    }
    const callbackAdapter = callbackAdapterRes.data;
    const redirectUri = callbackAdapter.callbackUrl();
    const oauthError = safeText(urlObj.searchParams.get('error'));
    const oauthErrorDesc = safeText(urlObj.searchParams.get('error_description'));
    if (oauthError) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: oauthErrorDesc || oauthError,
      })), true;
    }

    const stateRaw = safeText(urlObj.searchParams.get('state'));
    const stateRes = verifyOAuthState(stateRaw);
    if (!stateRes.ok) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: stateRes.error || 'Invalid OAuth state',
      })), true;
    }

    const metaBindingHop = oauthBinding.bounceHost(req, stateRes.data);
    if (metaBindingHop && await oauthBinding.bounceAllowed(metaBindingHop, stateRes.data.projectId)) {
      return sendRedirect(res, oauthBinding.bounceUrl(req, metaBindingHop)), true;
    }
    const metaBinding = oauthBinding.checkBinding(req, stateRes.data);
    if (!metaBinding.ok) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: metaBinding.error,
      })), true;
    }

    const code = safeText(urlObj.searchParams.get('code'));
    if (!code) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: 'Missing OAuth code',
      })), true;
    }

    /**
     * WHOSE sign-in is this? Connections 5 of 7 (86bbpz1gk).
     *
     * Meta accepts only redirect_uris registered with the app, and this URL is
     * the one that is — so Instagram, which is the same Meta grant asked for
     * two more scopes, arrives here too. The signed state is the only thing
     * that survives the round trip and cannot be tampered with, so it carries
     * the answer (lib/metaOAuthState.js).
     *
     * Everything BELOW this block is the Facebook Page flow exactly as it has
     * always been: a state with no provider defaults to `facebook_page`, so the
     * working production path is byte-identical and a client part-way through
     * connecting when this deploys still lands where they expect.
     */
    const statedProvider = safeText(stateRes.data.provider) || 'facebook_page';
    if (statedProvider !== 'facebook_page') {
      return await completeConnectionsOAuth({
        provider: statedProvider,
        code,
        redirectUri,
        state: stateRaw,
        nonce: stateRes.data.nonce,
        scope: { projectId: stateRes.data.projectId, userId: stateRes.data.userId },
        origin,
        res,
      }), true;
    }

    const exchange = await callbackAdapter.exchange({ code, redirectUri });
    if (!exchange.ok) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: exchange.error || 'Facebook OAuth failed',
      })), true;
    }

    const pages = Array.isArray(exchange.data?.pages) ? exchange.data.pages : [];
    const scope = {
      projectId: stateRes.data.projectId,
      userId: stateRes.data.userId,
    };

    if (pages.length === 1) {
      const page = pages[0];
      const saved = await projectSocialCredentialsStore.saveFacebookPage(scope.projectId, {
        pageId: page.id,
        pageName: page.name,
        accessToken: page.access_token,
      });
      if (!saved.ok) {
        return sendRedirect(res, settingsOAuthReturnUrl(origin, {
          fb_oauth: 'error',
          fb_error: saved.error || 'Could not save Facebook Page credentials',
        })), true;
      }
      await markFacebookPageConnectedGates(scope);
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'connected',
        fb_page: page.name,
      })), true;
    }

    const handoff = await projectSocialCredentialsStore.createOAuthHandoff({
      projectId: scope.projectId,
      userId: scope.userId,
      pages,
    });
    if (!handoff.ok) {
      return sendRedirect(res, settingsOAuthReturnUrl(origin, {
        fb_oauth: 'error',
        fb_error: handoff.error || 'Could not create page selection handoff',
      })), true;
    }
    return sendRedirect(res, settingsOAuthReturnUrl(origin, {
      fb_oauth: 'select_page',
      fb_handoff: handoff.data.id,
    })), true;
  }

  const fbOAuthHandoffMatch = String(pathname || '').match(/^\/api\/promote\/social\/facebook\/oauth\/handoff\/([^/]+)\/?$/);
  if (fbOAuthHandoffMatch && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const handoffId = decodeURIComponent(fbOAuthHandoffMatch[1] || '');
    const handoff = await projectSocialCredentialsStore.getOAuthHandoff(handoffId);
    if (!handoff) {
      return sendErr(res, 404, 'OAuth handoff not found or expired', { code: 'HANDOFF_NOT_FOUND' }), true;
    }
    if (handoff.projectId !== scope.projectId || handoff.userId !== scope.userId) {
      return sendErr(res, 403, 'OAuth handoff does not match active project', { code: 'HANDOFF_FORBIDDEN' }), true;
    }
    if (handoff.unreadable) {
      return sendErr(res, 500, 'The saved Facebook Page keys could not be read, so the choices cannot be shown. Connect Facebook again; if it keeps happening, the encryption key on the server has changed.', { code: 'HANDOFF_UNREADABLE' }), true;
    }
    const pages = (Array.isArray(handoff.pages) ? handoff.pages : []).map((page) => ({
      id: safeText(page.id),
      name: safeText(page.name),
    })).filter((page) => page.id);
    return sendOk(res, 200, { handoffId, pages }, { handoffId, pages }), true;
  }

  if (pathname === '/api/promote/social/facebook/oauth/select-page' && requestMethod === 'POST') {
    const scope = requestProjectScope(req);
    if (!scope.projectId) {
      return sendErr(res, 400, 'Active project is required', { code: 'PROJECT_REQUIRED' }), true;
    }
    const body = await parseJsonBody(req);
    const handoffId = safeText(body?.handoffId || body?.handoff_id);
    const pageId = safeText(body?.pageId || body?.page_id);
    if (!handoffId || !pageId) {
      return sendErr(res, 400, 'handoffId and pageId are required', { code: 'VALIDATION_ERROR' }), true;
    }
    const handoff = await projectSocialCredentialsStore.getOAuthHandoff(handoffId);
    if (!handoff) {
      return sendErr(res, 404, 'OAuth handoff not found or expired', { code: 'HANDOFF_NOT_FOUND' }), true;
    }
    if (handoff.projectId !== scope.projectId || handoff.userId !== scope.userId) {
      return sendErr(res, 403, 'OAuth handoff does not match active project', { code: 'HANDOFF_FORBIDDEN' }), true;
    }
    if (handoff.unreadable) {
      return sendErr(res, 500, 'The saved Facebook Page keys could not be read, so the choices cannot be shown. Connect Facebook again; if it keeps happening, the encryption key on the server has changed.', { code: 'HANDOFF_UNREADABLE' }), true;
    }
    const page = (Array.isArray(handoff.pages) ? handoff.pages : []).find((item) => safeText(item.id) === pageId);
    if (!page) {
      return sendErr(res, 404, 'Selected page not found in handoff', { code: 'PAGE_NOT_FOUND' }), true;
    }
    const saved = await projectSocialCredentialsStore.saveFacebookPage(scope.projectId, {
      pageId: page.id,
      pageName: page.name,
      accessToken: page.access_token,
    });
    if (!saved.ok) {
      return sendErr(res, saved.status || 500, saved.error || 'Could not save Facebook Page credentials', { code: 'SAVE_FAILED' }), true;
    }
    await projectSocialCredentialsStore.deleteOAuthHandoff(handoffId);
    await markFacebookPageConnectedGates(scope);
    const summary = projectSocialCredentialsStore.publicFacebookPageSummary(saved.data);
    return sendOk(res, 200, summary, summary), true;
  }

  if (pathname === '/api/promote/social/facebook/connection' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const cred = scope.projectId
      ? await projectSocialCredentialsStore.getFacebookPage(scope.projectId)
      : null;
    const projectConnection = projectSocialCredentialsStore.publicFacebookPageSummary(cred);
    const globalCreds = metaClients.getFacebookCredentials();
    const payload = {
      project: projectConnection,
      globalConfigured: metaClients.isFacebookConfigured(globalCreds),
      metaAppConfigured: metaOAuth.isMetaAppConfigured(),
      oauthAvailable: metaOAuth.isMetaAppConfigured(),
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/facebook/connection' && requestMethod === 'DELETE') {
    const scope = requestProjectScope(req);
    if (!scope.projectId) {
      return sendErr(res, 400, 'Active project is required', { code: 'PROJECT_REQUIRED' }), true;
    }
    const deleted = await projectSocialCredentialsStore.deleteFacebookPage(scope.projectId);
    if (!deleted.ok) {
      return sendErr(res, deleted.status || 500, deleted.error || 'Could not disconnect Facebook Page', { code: 'DELETE_FAILED' }), true;
    }
    return sendOk(res, 200, { disconnected: true }, { disconnected: true }), true;
  }

  if (pathname === '/api/promote/social/facebook/status' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const creds = await metaClients.resolveFacebookCredentials({ projectId: scope.projectId });
    const payload = {
      configured: metaClients.isFacebookConfigured(creds),
      hasAccessToken: Boolean(creds.accessToken),
      hasPageId: Boolean(creds.pageId),
      pageName: safeText(creds.pageName),
      source: safeText(creds.source) || 'global',
      baseUrl: creds.baseUrl || '',
      metaAppConfigured: metaOAuth.isMetaAppConfigured(),
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/facebook/auth-test' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const creds = await metaClients.resolveFacebookCredentials({ projectId: scope.projectId });
    if (!metaClients.isFacebookConfigured(creds)) {
      return sendOk(res, 200, {
        configured: false,
        authOk: false,
        error: 'Connect a Facebook Page or save access_token/page_id in Settings > APIs > Meta',
        metaAppConfigured: metaOAuth.isMetaAppConfigured(),
      }, { configured: false, authOk: false }), true;
    }
    const auth = await metaClients.checkFacebookAuth(creds);
    if (!auth.ok) {
      return sendOk(res, 200, {
        configured: true,
        authOk: false,
        status: Number(auth.status || 0) || 0,
        endpoint: String(auth.endpoint || ''),
        error: String(auth.error || 'Auth failed'),
        pageName: safeText(creds.pageName),
        source: safeText(creds.source) || 'global',
      }, { configured: true, authOk: false }), true;
    }
    return sendOk(res, 200, {
      configured: true,
      authOk: true,
      status: Number(auth.status || 200) || 200,
      endpoint: String(auth.endpoint || ''),
      page: auth.data || null,
      pageName: safeText(creds.pageName) || safeText(auth.data?.name),
      source: safeText(creds.source) || 'global',
    }, { configured: true, authOk: true }), true;
  }

  if (pathname === '/api/promote/social/threads/status' && requestMethod === 'GET') {
    const creds = metaClients.getThreadsCredentials();
    const payload = {
      configured: metaClients.isThreadsConfigured(creds),
      hasAccessToken: Boolean(creds.accessToken),
      hasUserId: Boolean(creds.userId),
      baseUrl: creds.baseUrl || '',
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/threads/auth-test' && requestMethod === 'GET') {
    const creds = metaClients.getThreadsCredentials();
    if (!metaClients.isThreadsConfigured(creds)) {
      return sendOk(res, 200, { configured: false, authOk: false, error: 'Missing Threads access_token/user_id' }, { configured: false, authOk: false }), true;
    }
    const auth = await metaClients.checkThreadsAuth(creds);
    if (!auth.ok) {
      return sendOk(res, 200, {
        configured: true,
        authOk: false,
        status: Number(auth.status || 0) || 0,
        endpoint: String(auth.endpoint || ''),
        error: String(auth.error || 'Auth failed'),
      }, { configured: true, authOk: false }), true;
    }
    return sendOk(res, 200, {
      configured: true,
      authOk: true,
      status: Number(auth.status || 200) || 200,
      endpoint: String(auth.endpoint || ''),
      user: auth.data || null,
    }, { configured: true, authOk: true }), true;
  }

  if (pathname === '/api/promote/social/instagram/status' && requestMethod === 'GET') {
    const creds = metaClients.getInstagramCredentials();
    const payload = {
      configured: metaClients.isInstagramConfigured(creds),
      hasAccessToken: Boolean(creds.accessToken),
      hasBusinessAccountId: Boolean(creds.igUserId),
      baseUrl: creds.baseUrl || '',
    };
    return sendOk(res, 200, payload, payload), true;
  }

  if (pathname === '/api/promote/social/instagram/auth-test' && requestMethod === 'GET') {
    const creds = metaClients.getInstagramCredentials();
    if (!metaClients.isInstagramConfigured(creds)) {
      return sendOk(res, 200, { configured: false, authOk: false, error: 'Missing Instagram access_token/business_account_id' }, { configured: false, authOk: false }), true;
    }
    const auth = await metaClients.checkInstagramAuth(creds);
    if (!auth.ok) {
      return sendOk(res, 200, {
        configured: true,
        authOk: false,
        status: Number(auth.status || 0) || 0,
        endpoint: String(auth.endpoint || ''),
        error: String(auth.error || 'Auth failed'),
      }, { configured: true, authOk: false }), true;
    }
    return sendOk(res, 200, {
      configured: true,
      authOk: true,
      status: Number(auth.status || 200) || 200,
      endpoint: String(auth.endpoint || ''),
      user: auth.data || null,
    }, { configured: true, authOk: true }), true;
  }

  if (pathname === '/api/promote/social/capabilities' && requestMethod === 'GET') {
    return sendOk(
      res,
      200,
      {
        publishNowChannels: PUBLISH_NOW_CHANNELS,
      },
      {
        publishNowChannels: PUBLISH_NOW_CHANNELS,
      }
    ), true;
  }

  if (pathname === '/api/engage/youtube-comment-agents' && requestMethod === 'GET') {
    try {
      const agents = (await listYoutubeCommentAgents()).map((agent) => normalizeSavedYoutubeAgent(agent));
      return sendOk(res, 200, agents, { agents }, { total: agents.length }), true;
    } catch (err) {
      return sendErr(res, 500, safeText(err?.message) || 'Could not load YouTube comment agents', { code: 'YOUTUBE_AGENT_LIST_FAILED' }), true;
    }
  }

  if (pathname === '/api/engage/youtube-comment-agents' && requestMethod === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const payload = normalizeYoutubeCommentAgentPayload(body);
      if (!payload.videoUrl) return sendErr(res, 400, 'videoUrl is required', { code: 'VALIDATION_ERROR' }), true;
      if (!payload.fromDate) return sendErr(res, 400, 'fromDate is required', { code: 'VALIDATION_ERROR' }), true;
      if (!payload.toDate) return sendErr(res, 400, 'toDate is required', { code: 'VALIDATION_ERROR' }), true;
      const agentId = safeText(body?.agentId || body?.agent_id);
      const existingAgent = agentId ? await getYoutubeCommentAgent(agentId) : null;
      let agent = null;
      const seed = normalizeSavedYoutubeAgent({
        ...(existingAgent || {}),
        ...payload,
        id: agentId || safeText(existingAgent?.id),
        lastError: '',
        scheduleEnabled: payload.scheduleEnabled,
        scheduleStatus: payload.scheduleEnabled ? 'scheduled' : 'disabled',
        scheduleNote: payload.scheduleEnabled
          ? 'Scheduling is active. Posts will run automatically when due.'
          : 'Scheduling is disabled.',
      });
      if (agentId && existingAgent) {
        agent = await updateYoutubeCommentAgent(agentId, seed);
      } else {
        const created = await createYoutubeCommentAgent(seed);
        agent = created ? normalizeSavedYoutubeAgent(created) : null;
      }
      if (!agent || !agent.id) {
        return sendErr(res, 500, 'Could not persist YouTube comment agent', { code: 'YOUTUBE_AGENT_SAVE_FAILED' }), true;
      }
      logActivity({
        action: 'engage.youtube_comment_agent_saved',
        entityType: 'engage_youtube_comment_agent',
        entityId: agent.id,
        summary: 'Saved scheduled YouTube comment promotion agent',
        meta: {
          video_url: agent.videoUrl,
          frequency: agent.frequency,
          timeframe: agent.timeframe,
          max_posts: agent.maxPosts,
          video_comment_ratio: agent.videoCommentRatio,
        },
      });
      return sendOk(res, 201, { agent }, { agent }), true;
    } catch (err) {
      return sendErr(res, 500, safeText(err?.message) || 'Could not persist YouTube comment agent', { code: 'YOUTUBE_AGENT_SAVE_FAILED' }), true;
    }
  }

  if (pathname === '/api/engage/youtube-comment-agents/run-due' && (requestMethod === 'POST' || requestMethod === 'GET')) {
    try {
      const result = await runDueYoutubeCommentAgents();
      return sendOk(res, 200, result.data, result.data), true;
    } catch (err) {
      return sendErr(res, 500, safeText(err?.message) || 'Could not run due YouTube comment agents', { code: 'YOUTUBE_AGENT_RUN_DUE_FAILED' }), true;
    }
  }

  if (pathname === '/api/engage/youtube-comment-agents/preflight' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const payload = normalizeYoutubeCommentAgentPayload(body);
    const preflight = await buildYoutubeCommentAgentPreflight(payload, projectScope);
    return sendOk(res, 200, preflight, preflight), true;
  }

  if (pathname === '/api/engage/youtube-comment-agents/test-post' && requestMethod === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const payload = normalizeYoutubeCommentAgentPayload(body);
      if (!payload.videoUrl) return sendErr(res, 400, 'videoUrl is required', { code: 'VALIDATION_ERROR' }), true;
      const existingAgent = safeText(body?.agentId || body?.agent_id)
        ? await getYoutubeCommentAgent(safeText(body?.agentId || body?.agent_id))
        : null;
      const execRes = await executeYoutubeCommentAgent({
        ...(existingAgent || {}),
        ...payload,
      }, { mode: 'test' });
      if (!execRes.ok) {
        const issues = Array.isArray(execRes.preflight?.issues) ? execRes.preflight.issues : [];
        return sendErr(
          res,
          execRes.status || 500,
          execRes.error || 'Could not post YouTube comment',
          { code: 'YOUTUBE_POST_FAILED', details: issues }
        ), true;
      }

      let agent = null;
      const agentId = safeText(body?.agentId || body?.agent_id);
      if (agentId) {
        agent = await updateYoutubeCommentAgent(agentId, {
          lastTestPostedAt: new Date().toISOString(),
          lastTestCommentId: safeText(execRes.postedComment?.comment_id),
          lastTestThreadId: safeText(execRes.postedComment?.thread_id),
          lastTestCommentText: execRes.selectedComment,
        }) || await getYoutubeCommentAgent(agentId);
      }

      const result = {
        agent,
        scheduling: payload,
        preflight: execRes.preflight,
        acquire: execRes.preflight.acquire,
        suggestionInput: execRes.preflight.suggestionInput,
        suggestions: execRes.suggestions,
        selectedComment: execRes.selectedComment,
        postedComment: execRes.postedComment,
        schedulingEnabled: true,
        schedulingNote: 'Scheduling remains active. This was an on-demand test post.',
      };

      logActivity({
        action: 'engage.youtube_comment_test_posted',
        entityType: 'engage_youtube_comment_agent',
        entityId: agent?.id || null,
        summary: `Posted on-demand YouTube comment to ${payload.videoUrl}`,
        meta: {
          video_url: payload.videoUrl,
          comment_id: safeText(execRes.postedComment?.comment_id),
          thread_id: safeText(execRes.postedComment?.thread_id),
        },
      });

      return sendOk(res, 201, result, result), true;
    } catch (err) {
      return sendErr(res, 500, safeText(err?.message) || 'Could not post YouTube comment', { code: 'YOUTUBE_POST_FAILED' }), true;
    }
  }

  if (pathname === '/api/promote/social/posts' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const posts = await socialStore.listPosts(scope);
    return sendOk(res, 200, posts, { posts }, { total: posts.length }), true;
  }

  if (pathname === '/api/promote/social/scheduler-diagnostics' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const duePosts = await socialStore.listDuePosts(scope);
    const mergedDiag = getProviderCredentialDiagnostics('x');
    const cronDiag = getProviderCredentialDiagnostics('x', { envOnly: true });
    const mergedValues = getProviderValues('x');
    const cronValues = getProviderValues('x', { envOnly: true });
    const [mergedAuth, cronAuth] = await Promise.all([
      xClient.checkAuth({ envOnly: false }),
      xClient.checkAuth({ envOnly: true }),
    ]);
    const tokenFields = ['api_key', 'api_secret', 'access_token', 'access_token_secret'];
    const tokenMismatch = tokenFields.some(
      (field) => String(mergedValues[field] || '') !== String(cronValues[field] || '')
    );
    const payload = {
      checkedAt: new Date().toISOString(),
      publishModeLabels: {
        session: 'Logged-in Send Now / Publish Due / Retry',
        cron: 'Vercel Cron publish-due (no user session)',
      },
      queue: {
        dueCount: duePosts.length,
        duePostIds: duePosts.slice(0, 10).map((post) => post.id),
      },
      xCredentials: {
        mergedSources: mergedDiag?.sources || null,
        cronSources: cronDiag?.sources || null,
        tokenMismatch,
        mismatchHint: tokenMismatch
          ? 'Cron uses env-only credentials; UI session may use different file-backed values. Stale file tokens cause cron 401 while Send Now works.'
          : 'Merged and env-only X credential sets match.',
      },
      xAuth: {
        session: {
          ok: Boolean(mergedAuth.ok),
          status: Number(mergedAuth.status || 0) || 0,
          error: safeText(mergedAuth.error),
          authMode: mergedAuth.data?.authMode || '',
        },
        cron: {
          ok: Boolean(cronAuth.ok),
          status: Number(cronAuth.status || 0) || 0,
          error: safeText(cronAuth.error),
          authMode: cronAuth.data?.authMode || '',
        },
      },
      runtime: mergedDiag?.runtime || cronDiag?.runtime || {},
      deploy: {
        cronPublishEnvOnlyFix: true,
        note: 'Deploy branch cursor/promote-social-cron-publish-fix (or merge to main) for cron env-only publish fix.',
      },
    };
    return sendOk(res, 200, payload, { schedulerDiagnostics: payload }), true;
  }

  if (pathname === '/api/promote/social/diagnostics' && requestMethod === 'GET') {
    const scope = requestProjectScope(req);
    const posts = await socialStore.listPosts(scope);
    const failures = posts
      .filter((post) => String(post.status || '').toLowerCase() === 'failed')
      .slice(0, 10)
      .map((post) => ({
        id: post.id,
        channel: post.channel,
        campaignId: post.campaignId,
        scheduledFor: post.scheduledFor,
        createdAt: post.createdAt,
        error: post.error,
        diagnostics: post.diagnostics || null,
      }));
    const creds = xClient.getXCredentials();
    const fbResolved = await metaClients.resolveFacebookCredentials({ projectId: scope.projectId });
    const payload = {
      checkedAt: new Date().toISOString(),
      xConfig: {
        configured: xClient.isConfigured(),
        accountName: creds.accountName || '',
        hasApiKey: Boolean(creds.apiKey),
        hasApiSecret: Boolean(creds.apiSecret),
        hasAccessToken: Boolean(creds.accessToken),
        hasAccessTokenSecret: Boolean(creds.accessTokenSecret),
      },
      telegramConfig: (() => {
        const tg = telegramClient.getTelegramCredentials();
        return {
          configured: telegramClient.isConfigured(tg),
          hasBotToken: Boolean(tg.botToken),
          hasChatId: Boolean(tg.chatId),
          baseUrl: tg.baseUrl || '',
        };
      })(),
      blueskyConfig: (() => {
        const bs = blueskyClient.getBlueskyCredentials();
        return {
          configured: blueskyClient.isConfigured(bs),
          hasIdentifier: Boolean(bs.identifier),
          hasAppPassword: Boolean(bs.appPassword),
          serviceUrl: bs.serviceUrl || '',
        };
      })(),
      bufferConfig: (() => {
        const bf = bufferClient.getBufferCredentials();
        return {
          configured: bufferClient.isConfigured(bf),
          hasApiKey: Boolean(bf.apiKey),
          hasOrganizationId: Boolean(bf.organizationId),
          hasDefaultChannelId: Boolean(bf.defaultChannelId),
          baseUrl: bf.baseUrl || '',
        };
      })(),
      facebookConfig: {
        configured: metaClients.isFacebookConfigured(fbResolved),
        hasAccessToken: Boolean(fbResolved.accessToken),
        hasPageId: Boolean(fbResolved.pageId),
        pageName: safeText(fbResolved.pageName),
        source: safeText(fbResolved.source) || 'global',
        metaAppConfigured: metaOAuth.isMetaAppConfigured(),
        baseUrl: fbResolved.baseUrl || '',
      },
      threadsConfig: (() => {
        const th = metaClients.getThreadsCredentials();
        return {
          configured: metaClients.isThreadsConfigured(th),
          hasAccessToken: Boolean(th.accessToken),
          hasUserId: Boolean(th.userId),
          baseUrl: th.baseUrl || '',
        };
      })(),
      instagramConfig: (() => {
        const ig = metaClients.getInstagramCredentials();
        return {
          configured: metaClients.isInstagramConfigured(ig),
          hasAccessToken: Boolean(ig.accessToken),
          hasBusinessAccountId: Boolean(ig.igUserId),
          baseUrl: ig.baseUrl || '',
        };
      })(),
      queue: {
        total: posts.length,
        failed: posts.filter((post) => String(post.status || '').toLowerCase() === 'failed').length,
        scheduled: posts.filter((post) => String(post.status || '').toLowerCase() === 'scheduled').length,
        published: posts.filter((post) => String(post.status || '').toLowerCase() === 'published').length,
      },
      recentFailures: failures,
    };
    return sendOk(res, 200, payload, { diagnostics: payload }), true;
  }

  if (pathname === '/api/promote/social/buffer/status' && requestMethod === 'GET') {
    const creds = bufferClient.getBufferCredentials();
    const status = {
      configured: bufferClient.isConfigured(creds),
      hasApiKey: Boolean(creds.apiKey),
      hasOrganizationId: Boolean(creds.organizationId),
      hasDefaultChannelId: Boolean(creds.defaultChannelId),
      baseUrl: creds.baseUrl || '',
    };
    if (!status.configured) {
      return sendOk(res, 200, { ...status, authOk: false, auth: null }, { status: { ...status, authOk: false, auth: null } }), true;
    }
    const auth = await bufferClient.checkAuth(creds);
    const defaultQueue = creds.defaultChannelId
      ? await bufferClient.getQueueStatus({ channelId: creds.defaultChannelId }, creds)
      : null;
    return sendOk(
      res,
      200,
      {
        ...status,
        authOk: Boolean(auth.ok),
        auth: auth.ok
          ? { organizations: auth.data?.organizations || [] }
          : { error: safeText(auth.error) || 'Auth failed' },
        defaultQueue: defaultQueue?.ok ? defaultQueue.data : null,
      },
      {
        status: {
          ...status,
          authOk: Boolean(auth.ok),
          auth: auth.ok
            ? { organizations: auth.data?.organizations || [] }
            : { error: safeText(auth.error) || 'Auth failed' },
          defaultQueue: defaultQueue?.ok ? defaultQueue.data : null,
        },
      }
    ), true;
  }

  if (pathname === '/api/promote/social/buffer/channels' && requestMethod === 'GET') {
    // SC-1065: the shared Buffer account lists the agency's channels; a
    // non-admin sees only the channels of the Buffer account their project connected.
    let creds = bufferClient.getBufferCredentials();
    if (!isPlatformAdmin(req)) {
      const scope = requestProjectScope(req);
      if (!safeText(scope?.projectId)) {
        return sendOk(res, 200, { channels: [] }, { channels: [] }), true;
      }
      const resolved = await connectionCredentials.resolveCredentials('buffer', safeText(scope.projectId), { userId: safeText(scope.userId) });
      if (!resolved?.ok || resolved.data?.source !== 'connection') {
        return sendOk(res, 200, { channels: [] }, { channels: [] }), true;
      }
      creds = await bufferClient.resolveBufferCredentials({ projectId: safeText(scope.projectId), userId: safeText(scope.userId) });
    }
    const result = await bufferClient.listChannels({}, creds);
    if (!result.ok) {
      return sendErr(res, socialPublishHttpStatus(result.status), result.error, {
        code: 'BUFFER_CHANNELS_FAILED',
      }), true;
    }
    return sendOk(res, 200, result.data, result.data), true;
  }

  if (pathname === '/api/promote/social/buffer/publish-preview' && requestMethod === 'GET') {
    const urlObj = getUrlObj(req);
    const campaignId = safeText(urlObj.searchParams.get('campaignId') || urlObj.searchParams.get('campaign_id'));
    const preview = await buildBufferPublishPreview(req, campaignId);
    return sendOk(res, 200, preview, { preview }), true;
  }

  if (pathname === '/api/promote/social/posts' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const text = String(body.text || '').trim();
    const channel = String(body.channel || 'x').trim().toLowerCase() || 'x';
    const campaignId = String(body.campaignId || '').trim();
    const starcasterChannelId = safeText(body.starcasterChannelId || body.channelId);
    const targetPlatform = safeText(body.targetPlatform || body.platform);
    const targetAccount = safeText(body.targetAccount || body.account || body.userName || body.handle);
    const openclawProfile = safeText(body.openclawProfile || body.openclaw_profile);
    let imageUrl = safeText(body.imageUrl);
    let imageAlt = safeText(body.imageAlt);
    const publishNow = Boolean(body.publishNow);
    let scheduledFor = String(body.scheduledFor || '').trim();
    const scheduledForWall = String(body.scheduledForWall || '').trim();
    const textProblem = postTextProblem(channel, text);
    if (textProblem) return sendErr(res, 400, textProblem, { code: 'VALIDATION_ERROR' }), true;

    const scope = requestProjectScope(req);
    const userId = safeText(req?.authUser?.id);
    const platformRefusal = platformAccountRefusal(channel, scope?.projectId, isPlatformAdmin(req));
    if (platformRefusal) return sendErr(res, 403, platformRefusal, { code: 'PLATFORM_ADMIN_REQUIRED' }), true;
    let resolvedOpenClawProfile = openclawProfile;
    if (channel === 'facebook_personal' && !resolvedOpenClawProfile && starcasterChannelId) {
      const channelRes = await getChannelOpenClawProfile(starcasterChannelId, scope);
      if (channelRes.ok) resolvedOpenClawProfile = safeText(channelRes.data.openclawProfile);
    }
    if (channel === 'facebook_personal' && !resolvedOpenClawProfile && !starcasterChannelId) {
      return sendErr(res, 400, 'Facebook Personal posts require a channel with OpenClaw Profile configured', { code: 'VALIDATION_ERROR' }), true;
    }
    if ((channel === 'bluesky' || channel === 'x') && !imageUrl && campaignId) {
      try {
        const fallback = await resolveCampaignImageMeta(campaignId, req);
        imageUrl = safeText(fallback.imageUrl);
        imageAlt = safeText(imageAlt || fallback.imageAlt);
      } catch {
        // Leave image fields empty if fallback lookup fails.
      }
    }

    const taggedPeople = campaignId ? await resolveTaggedPeopleForCampaign(campaignId, scope) : [];
    if (!publishNow) {
      if (scheduledForWall) {
        const tz = await getProjectTimezoneForUser(safeText(scope.projectId), userId);
        const iso = wallLocalToUtcIso(scheduledForWall, tz);
        if (!iso) {
          return sendErr(res, 400, 'Could not interpret schedule time in the project timezone. Check the clock time (DST gaps have no matching instant) or the project timezone in Settings → Projects.', { code: 'VALIDATION_ERROR' }), true;
        }
        scheduledFor = iso;
      }
      if (!scheduledFor) {
        return sendErr(res, 400, 'Schedule time is required unless publishing now.', { code: 'VALIDATION_ERROR' }), true;
      }
    }

    const created = await socialStore.createPost({
      text,
      channel,
      campaignId,
      imageUrl,
      imageAlt,
      scheduledFor: publishNow ? '' : scheduledFor,
      status: publishNow && PUBLISH_NOW_CHANNELS.includes(channel) ? 'queued' : 'scheduled',
      diagnostics: channel === 'buffer'
        ? {
          checkedAt: new Date().toISOString(),
          channel,
          bufferTarget: {
            starcasterChannelId,
            platform: targetPlatform,
            account: targetAccount,
            bufferChannelId: safeText(body.bufferChannelId),
          },
        }
        : (channel === 'facebook_personal'
          ? {
            checkedAt: new Date().toISOString(),
            channel,
            publishMode: 'openclaw_browser',
            starcasterChannelId,
            openclawProfile: resolvedOpenClawProfile,
            targetPlatform,
            targetAccount,
            taggedPeople,
          }
          : null),
    }, scope);

    logActivity({
      action: publishNow ? 'engage.social.publish_now_requested' : 'engage.social.scheduled',
      entityType: 'engage_social_post',
      entityId: created.id,
      summary: publishNow ? `Publish now requested for ${channel.toUpperCase()} post` : `Scheduled ${channel.toUpperCase()} post`,
      meta: { scheduledFor: created.scheduledFor || '', channel, campaignId },
    });

    if (publishNow && PUBLISH_NOW_CHANNELS.includes(channel)) {
      const publishResult = await publishStoredPost(created, req);
      if (!publishResult.ok) {
        return sendErr(res, socialPublishHttpStatus(publishResult.status), publishResult.error, {
          code: 'SOCIAL_PUBLISH_FAILED',
        }), true;
      }
      return sendOk(res, 201, publishResult.data, publishResult.data), true;
    }

    return sendOk(res, 201, { post: created }, { post: created }), true;
  }

  if (pathname === '/api/promote/social/posts/publish-due' && (requestMethod === 'POST' || requestMethod === 'GET')) {
    const scope = requestProjectScope(req);
    // Posts a dead send left on "publishing" are failed with a reason (never resent)
    // so the screen shows Publish again. A sweep that errors must not stop the sender.
    try {
      const stuck = await socialStore.failStalePublishing(scope);
      if (stuck.length) console.warn(`[engage.social] marked ${stuck.length} stuck post(s) failed: ${stuck.map((p) => p.id).join(', ')}`);
    } catch (error) {
      console.error(`[engage.social] stuck-post sweep failed: ${error.message}`);
    }
    const duePosts = await socialStore.listDuePosts(scope);
    const results = [];
    for (const post of duePosts) {
      const ctx = { claimed: false };
      try {
        let result;
        // SC-1065: a plain member pressing "Publish due" must not fail a post an
        // owner scheduled on a platform-only channel; leave it for the 5-minute sender.
        if (!req?.cronPublish && platformAccountRefusal(post.channel, post.projectId, isPlatformAdmin(req))) {
          results.push({ id: post.id, ok: true, skipped: true, error: '' });
          continue;
        }
        // A LinkedIn or YouTube post is posted by hand and is never sent. Found
        // "scheduled" (an old clone, a stray edit), put it back to a draft with no
        // time so it is not refused again on every pass (SC-1146).
        if (isDraftOnlyChannel(String(post.channel || '').trim().toLowerCase())) {
          await socialStore.updatePost(post.id, { status: 'draft', scheduledFor: '' }, requestScopeForPublish(req, post));
          results.push({ id: post.id, ok: true, skipped: true, error: '' });
          continue;
        }
        const publishReq = enrichReqForPostPublish(req, post);
        result = await publishStoredPost(post, publishReq, ctx);
        if (result.skipped) {
          results.push({ id: post.id, ok: true, skipped: true, error: '' });
          continue;
        }
        results.push({
          id: post.id,
          ok: !!result.ok,
          error: result.ok ? '' : String(result.error || 'Publish failed'),
          ...(result.data?.warning ? { warning: result.data.warning } : {}),
        });
      } catch (error) {
        // Any failure on one post fails that post only; the rest of the run goes on
        // (SC-1066). If it had already been claimed it would stay "publishing" for
        // good, so it is failed with the reason; a post that already went out
        // (status published) is untouched, because the write only applies to "publishing".
        const reason = String(error?.message || 'The post could not be sent');
        console.error(`[engage.social] post ${post.id} threw while sending: ${reason}`);
        try {
          // Only a post THIS pass claimed is ours to fail; a throw before the claim
          // must leave another pass's in-flight send alone.
          if (ctx.claimed) await socialStore.claimPost(post.id, ['publishing'], {
            status: 'failed',
            error: `Sending stopped unexpectedly: ${reason}. It may or may not have gone out; check the account before pressing Publish again.`,
          }, requestScopeForPublish(req, post));
        } catch (recordError) {
          console.error(`[engage.social] post ${post.id} failure could not be recorded: ${recordError.message}`);
        }
        results.push({ id: post.id, ok: false, error: reason });
      }
    }
    if (duePosts.length) {
      console.log(`[engage.social] publish-due processed ${results.length} post(s), failures=${results.filter((r) => !r.ok).length}, cron=${Boolean(req?.cronPublish)}`);
    }
    const posts = await socialStore.listPosts(scope);
    return sendOk(res, 200, { processed: results, posts }, { processed: results, posts }), true;
  }

  const cloneMatch = String(pathname || '').match(/^\/api\/(?:promote|engage)\/social\/posts\/([^/]+)\/clone\/?$/);
  if (cloneMatch && requestMethod === 'POST') {
    const postId = decodeURIComponent(cloneMatch[1] || '');
    const scope = requestProjectScope(req);
    const source = await socialStore.getPost(postId, scope);
    if (!source) return sendErr(res, 404, 'Post not found', { code: 'NOT_FOUND' }), true;
    const cloneRefusal = platformAccountRefusal(source.channel, scope?.projectId, isPlatformAdmin(req));
    if (cloneRefusal) return sendErr(res, 403, cloneRefusal, { code: 'PLATFORM_ADMIN_REQUIRED' }), true;

    // LinkedIn and YouTube copies are drafts posted by hand: no time, never sent (SC-1146).
    const handPosted = isDraftOnlyChannel(String(source.channel || '').trim().toLowerCase());
    let scheduledFor = handPosted ? '' : safeText(source.scheduledFor);
    const scheduledMs = scheduledFor ? new Date(scheduledFor).getTime() : NaN;
    if (!handPosted && (!scheduledFor || !Number.isFinite(scheduledMs) || scheduledMs <= Date.now())) {
      scheduledFor = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    }

    const cloned = await socialStore.createPost({
      text: source.text,
      channel: source.channel,
      campaignId: source.campaignId,
      imageUrl: source.imageUrl,
      imageAlt: source.imageAlt,
      status: handPosted ? 'draft' : 'scheduled',
      scheduledFor,
      diagnostics: source.diagnostics,
    }, scope);

    logActivity({
      action: 'engage.social.cloned',
      entityType: 'engage_social_post',
      entityId: cloned.id,
      summary: `Cloned ${String(cloned.channel || '').toUpperCase() || 'social'} post`,
      meta: { sourcePostId: source.id, scheduledFor: cloned.scheduledFor || '' },
    });

    return sendOk(res, 201, { post: cloned }, { post: cloned }), true;
  }

  const fbPersonalPreviewMatch = String(pathname || '').match(/^\/api\/(?:promote|engage)\/social\/posts\/([^/]+)\/facebook-personal\/preview\/?$/);
  if (fbPersonalPreviewMatch && requestMethod === 'GET') {
    const postId = decodeURIComponent(fbPersonalPreviewMatch[1] || '');
    const scope = requestProjectScope(req);
    const post = await socialStore.getPost(postId, scope);
    if (!post) return sendErr(res, 404, 'Post not found', { code: 'NOT_FOUND' }), true;
    if (String(post.channel || '').toLowerCase() !== 'facebook_personal') {
      return sendErr(res, 400, 'Post is not a Facebook Personal channel post', { code: 'VALIDATION_ERROR' }), true;
    }
    const jobId = safeText(post.diagnostics?.openclawJobId);
    let jobStatus = null;
    if (jobId) {
      const statusRes = await facebookPersonalPublisher.fetchJobStatus(jobId);
      jobStatus = statusRes.ok ? statusRes.data : { error: statusRes.error, data: statusRes.data || null };
    }
    const payload = {
      postId: post.id,
      status: post.status,
      openclawJobId: jobId,
      preview: post.diagnostics?.preview || null,
      previewError: safeText(post.diagnostics?.previewError),
      jobStatus,
      text: post.text,
    };
    return sendOk(res, 200, payload, { preview: payload }), true;
  }

  const fbPersonalApproveMatch = String(pathname || '').match(/^\/api\/(?:promote|engage)\/social\/posts\/([^/]+)\/facebook-personal\/approve\/?$/);
  if (fbPersonalApproveMatch && requestMethod === 'POST') {
    const postId = decodeURIComponent(fbPersonalApproveMatch[1] || '');
    const scope = requestProjectScope(req);
    const post = await socialStore.getPost(postId, scope);
    if (!post) return sendErr(res, 404, 'Post not found', { code: 'NOT_FOUND' }), true;
    if (!isPlatformAdmin(req)) {
      return sendErr(res, 403, "Facebook Personal posts use StarCaster's own browser profile, which only a StarCaster owner or admin can use. Nothing was sent.", { code: 'PLATFORM_ADMIN_REQUIRED' }), true;
    }
    const result = await approveFacebookPersonalPost(post, req);
    if (!result.ok) {
      return sendErr(res, socialPublishHttpStatus(result.status), result.error, { code: 'SOCIAL_PUBLISH_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, result.data), true;
  }

  const publishMatch = String(pathname || '').match(/^\/api\/(?:promote|engage)\/social\/posts\/([^/]+)\/publish\/?$/);
  if (publishMatch && requestMethod === 'POST') {
    const postId = decodeURIComponent(publishMatch[1] || '');
    const scope = requestProjectScope(req);
    const post = await socialStore.getPost(postId, scope);
    if (!post) return sendErr(res, 404, 'Post not found', { code: 'NOT_FOUND' }), true;
    const result = await publishStoredPost(post, req);
    if (!result.ok) {
      return sendErr(res, socialPublishHttpStatus(result.status), result.error, { code: 'SOCIAL_PUBLISH_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, result.data), true;
  }

  const postMatch = String(pathname || '').match(/^\/api\/(?:promote|engage)\/social\/posts\/([^/]+)\/?$/);
  if (postMatch && requestMethod === 'DELETE') {
    const postId = decodeURIComponent(postMatch[1] || '');
    const scope = requestProjectScope(req);
    const deleted = await socialStore.deletePost(postId, scope);
    if (!deleted) return sendErr(res, 404, 'Post not found', { code: 'NOT_FOUND' }), true;
    logActivity({
      action: 'engage.social.deleted',
      entityType: 'engage_social_post',
      entityId: deleted.id,
      summary: `Deleted ${String(deleted.channel || '').toUpperCase() || 'social'} post from queue`,
    });
    return sendOk(res, 200, { post: deleted }, { post: deleted }), true;
  }

  return false;
}

const manifest = {
  id: 'promote',
  label: 'Promote',
  prefixes: ['/api/promote', '/api/engage'],
};

module.exports = { handle, manifest, publishStoredPost };
