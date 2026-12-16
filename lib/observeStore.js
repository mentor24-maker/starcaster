'use strict';

const { sbQuery, tableConfig } = require('./supabase');
const { scopedInsertRow } = require('./projectScope');

/**
 * The "this project only" filter for a read, or null when the scope names no
 * project. observe_usage_logs and observe_page_views carry project_id but no
 * owner_user_id, so the generic scopedListQuery probe fails and returns the
 * query UNFILTERED (CLAUDE.md landmine 12) — every client saw every client's
 * rows. These reads filter explicitly instead, and no project means no rows.
 */
/** What one paid video job (a 5 or 10 second clip) is counted as, in dollars: an estimate, not a bill. */
const VIDEO_JOB_ESTIMATE_USD = 0.5;

function projectFilter(scope) {
  const pid = String(scope?.projectId || scope?.project_id || '').trim();
  return pid ? `project_id=eq.${encodeURIComponent(pid)}` : null;
}

function t() { 
  const conf = tableConfig();
  conf.observePageViews = 'observe_page_views';
  return conf;
}

/**
 * Log usage metrics into the generic Observe table natively.
 * Fire-and-forget; handles isolation dynamically.
 * 
 * @param {string} provider 'vercel' | 'openai' | 'gemini' | 'youtube' | 'vertex_veo'
 * @param {string} usageType 'api_request' | 'llm_tokens' | 'compute_seconds'
 * @param {number} usageCount Optional numeric float value representing count (default 1)
 * @param {object} scope Must contain projectContext resolving back to current scope
 * @param {object} metadata Optional detail written to the metadata jsonb column —
 *        for token rows this carries the model, the feature that spent it, and
 *        the prompt/completion/cache split (see lib/aiUsage.js)
 */
async function logUsage(provider, usageType, usageCount = 1, scope = null, metadata = null) {
  // Graceful degradation - do not block pipelines if telemetry fails
  try {
    // `Number(x) || 1` was here, which silently turned a real zero into a 1.
    // Harmless while every caller counted whole requests; wrong the moment
    // token counts arrived, where 0 is a legitimate and meaningful value.
    const parsedCount = Number(usageCount);
    const payload = {
      provider: String(provider || 'unknown').trim().toLowerCase(),
      usage_type: String(usageType || 'api_request').trim().toLowerCase(),
      usage_count: Number.isFinite(parsedCount) ? parsedCount : 1
    };

    if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
      payload.metadata = metadata;
    }

    if (scope && scope.projectId) {
       payload.project_id = scope.projectId;
       payload.user_id = scope.userId || null;
    }

    const { ok, error } = await sbQuery({
      method: 'POST',
      table: t().observeUsageLogs,
      body: [payload],
      schema: 'public'
    });

    if (!ok && error) {
      console.warn(`[Telemetry] Failed dropping usage log for ${provider}:`, error.message || error);
    }
  } catch (err) {
    console.warn(`[Telemetry] Telemetry exception swallowed for ${provider}:`, err);
  }
}

/**
 * Retrieve aggregated usage analytics dynamically over the scoped projects.
 * Returns summarized groupings by provider, day, and usage type natively.
 */
async function getUsageAnalytics(scope = null) {
  const filter = projectFilter(scope);
  if (!filter) return { ok: true, data: { byProvider: {}, history: [] } };
  const query = `select=created_at,provider,usage_type,usage_count&limit=100000&order=created_at.desc&${filter}`;

  const { ok, data, error } = await sbQuery({
    method: 'GET',
    table: t().observeUsageLogs,
    query: query,
    schema: 'public'
  });

  if (!ok) return { ok: false, error: 'Log extraction failed: ' + (error?.message || String(error)) };

  const rows = Array.isArray(data) ? data : [];
  
  // Aggregate into structural UI-ready buckets mapping explicitly onto D3-style consumption rendering
  const metrics = {
     byProvider: {},
     history: []
  };

  rows.forEach(row => {
     const p = row.provider || 'unknown';
     const t = row.usage_type || 'unknown';
     const c = Number(row.usage_count) || 0;
     
     if (!metrics.byProvider[p]) metrics.byProvider[p] = { totalQueries: 0, byType: {} };
     
     metrics.byProvider[p].totalQueries++;
     if (!metrics.byProvider[p].byType[t]) metrics.byProvider[p].byType[t] = 0;
     metrics.byProvider[p].byType[t] += c;
  });

  metrics.history = rows.slice(0, 100); // Send just top 100 logs back if they want a physical list

  return { ok: true, data: metrics };
}

/**
 * What AI has cost since `sinceIso`, broken down by the feature that spent it.
 *
 * Reads only the token rows lib/aiUsage.js writes (`usage_type = llm_tokens`),
 * prices each one through lib/aiPricing.js, and reports what it could NOT price
 * alongside what it could — a total that hides an unpriced provider would read
 * as "this is what you spent" when it is really "this is part of what you
 * spent". Follows the house signature: limit first, then scope.
 *
 * @param {number} limit Max rows to read
 * @param {object} scope Project scope
 * @param {string} sinceIso ISO timestamp; defaults to the last 30 days
 * @param {object} [options]
 * @param {number} [options.now] Clock for the last-24h / last-7d totals (tests)
 * @returns {Promise<{ok: boolean, data?: object, error?: string}>}
 */
/** Why an OpenClaw call is unpriced when its response carried no token counts. */
const TOKENS_UNKNOWN = 'OpenClaw sent no token counts for these calls — they are counted, but their cost is unknown';

function emptyWindow() {
  return { calls: 0, costUsd: 0, unpricedCalls: 0 };
}

async function getAiSpendSummary(limit = 20000, scope = null, sinceIso = null, options = {}) {
  const { priceCall, modelKey } = require('./aiPricing');
  const now = Number(options.now) || Date.now();
  // Short windows read from the same rows as the long one, so the AI Quota
  // page's three totals cost one query, not three. Each is only as wide as the
  // read: a 7-day total from a 1-day read would be a floor reported as a total.
  const RECENT = { last24h: 24 * 60 * 60 * 1000, last7d: 7 * 24 * 60 * 60 * 1000 };
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20000, 100000));
  const since = sinceIso || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const qs = `select=created_at,provider,usage_type,usage_count,metadata`
    + `&usage_type=eq.llm_tokens`
    + `&created_at=gte.${encodeURIComponent(since)}`
    + `&order=created_at.desc&limit=${safeLimit}`;
  // The Mini's OpenClaw meter rows carry NO project (lib/openclawResponsesClient.js),
  // so no project filter can ever match them. `openclawPlatform` is the one
  // deliberate platform-wide read: OpenClaw rows only, for the owner's AI Quota
  // page. Callers must gate it to the platform owner.
  const platformRead = options.openclawPlatform === true;
  const filter = platformRead ? 'provider=eq.openclaw' : projectFilter(scope);
  // No project in scope means no rows — never every project's rows.
  const { ok, data, error } = filter
    ? await sbQuery({
      method: 'GET',
      table: t().observeUsageLogs,
      query: `${qs}&${filter}`,
      schema: 'public'
    })
    : { ok: true, data: [] };

  if (!ok) return { ok: false, error: 'AI spend read failed: ' + (error?.message || String(error)) };

  const rows = Array.isArray(data) ? data : [];
  const byFeature = {};
  const byModel = {};
  const byJob = {};
  const byDay = {};
  const unpriced = {};
  // Reel Spinner's calls by the recording they were for (SC-969).
  const byRecording = {};
  const sinceMs = Date.parse(since);
  const recent = {};
  for (const [name, span] of Object.entries(RECENT)) {
    recent[name] = { costUsd: 0, calls: 0, unpricedCalls: 0, covered: !(sinceMs > now - span) };
  }
  let totalUsd = 0;
  let totalTokens = 0;
  let pricedCalls = 0;
  let unpricedCalls = 0;

  for (const row of rows) {
    const meta = (row && typeof row.metadata === 'object' && row.metadata) || {};
    const day = String(row.created_at || '').slice(0, 10);
    const feature = String(meta.feature || 'unattributed');
    const model = modelKey(meta.model) || 'unknown';
    const tokens = Number(row.usage_count) || 0;

    // An OpenClaw run whose response carried no token counts is a call of
    // UNKNOWN cost (lib/openclawResponsesClient.js), never a free one.
    const priced = meta.tokens_known === false
      ? { priced: false, costUsd: 0, reason: TOKENS_UNKNOWN }
      : priceCall({
        provider: row.provider,
        model,
        promptTokens: meta.prompt_tokens,
        completionTokens: meta.completion_tokens,
        cachedTokens: meta.cached_tokens,
        onDate: day,
      });

    totalTokens += tokens;
    if (priced.priced) {
      totalUsd += priced.costUsd;
      pricedCalls++;
    } else {
      unpricedCalls++;
      const key = `${row.provider || 'unknown'}:${model}`;
      if (!unpriced[key]) unpriced[key] = { provider: row.provider || 'unknown', model, calls: 0, tokens: 0, reason: priced.reason };
      unpriced[key].calls++;
      unpriced[key].tokens += tokens;
    }

    const at = Date.parse(row.created_at);

    if (row.provider === 'openclaw') {
      // The Mini's jobs (AI Quota 3/5). Kept out of byFeature, which the page
      // lists as WEBSITE features; they are in every total above and below.
      const job = String(meta.job || feature);
      if (!byJob[job]) {
        byJob[job] = { job, calls: 0, failedCalls: 0, tokens: 0, costUsd: 0, unpricedCalls: 0, last24h: emptyWindow(), last7d: emptyWindow() };
      }
      const j = byJob[job];
      j.calls++;
      if (meta.ok === false) j.failedCalls++;
      j.tokens += tokens;
      j.costUsd += priced.costUsd;
      if (!priced.priced) j.unpricedCalls++;
      for (const [name, span] of Object.entries(RECENT)) {
        if (!(at >= now - span)) continue;
        j[name].calls++;
        j[name].costUsd += priced.costUsd;
        if (!priced.priced) j[name].unpricedCalls++;
      }
    } else {
      if (!byFeature[feature]) byFeature[feature] = { feature, calls: 0, tokens: 0, costUsd: 0, models: {}, fullyPriced: true };
      byFeature[feature].calls++;
      byFeature[feature].tokens += tokens;
      byFeature[feature].costUsd += priced.costUsd;
      byFeature[feature].models[model] = (byFeature[feature].models[model] || 0) + 1;
      if (!priced.priced) byFeature[feature].fullyPriced = false;
    }

    const modelRow = `${row.provider || 'unknown'}:${model}`;
    if (!byModel[modelRow]) {
      byModel[modelRow] = { provider: row.provider || 'unknown', model, calls: 0, tokens: 0, costUsd: 0, fullyPriced: true };
    }
    byModel[modelRow].calls++;
    byModel[modelRow].tokens += tokens;
    byModel[modelRow].costUsd += priced.costUsd;
    if (!priced.priced) byModel[modelRow].fullyPriced = false;

    for (const [name, span] of Object.entries(RECENT)) {
      if (!(at >= now - span)) continue;
      recent[name].calls++;
      recent[name].costUsd += priced.costUsd;
      if (!priced.priced) recent[name].unpricedCalls++;
    }

    if (!byDay[day]) byDay[day] = { day, calls: 0, tokens: 0, costUsd: 0 };
    byDay[day].calls++;
    byDay[day].tokens += tokens;
    byDay[day].costUsd += priced.costUsd;

    const sourceId = String(meta.source_id || '').toLowerCase();
    if (sourceId) {
      if (!byRecording[sourceId]) byRecording[sourceId] = { sourceId, calls: 0, costUsd: 0, unpricedCalls: 0 };
      byRecording[sourceId].calls++;
      byRecording[sourceId].costUsd += priced.costUsd;
      if (!priced.priced) byRecording[sourceId].unpricedCalls++;
    }
  }

  return {
    ok: true,
    data: {
      since,
      totalUsd,
      totalTokens,
      pricedCalls,
      unpricedCalls,
      // True only when every call in the window carried a known rate. The panel
      // leads with this: a total is either complete or it is labelled partial.
      complete: unpricedCalls === 0,
      byFeature: Object.values(byFeature).sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens),
      // One row per Mini job that called OpenClaw, keyed by its label.
      byJob: Object.values(byJob).sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls),
      byModel: Object.values(byModel).sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens),
      // Totals for the last 24 hours and 7 days, out of the same rows.
      // `covered: false` means the read did not reach back that far.
      recent,
      byRecording: Object.values(byRecording).sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls),
      byDay: Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day)),
      unpriced: Object.values(unpriced).sort((a, b) => b.tokens - a.tokens),
      rowsRead: rows.length,
      // Reported so a truncated window can never masquerade as the full picture.
      truncated: rows.length >= safeLimit,
    },
  };
}

/**
 * The Mini's OpenClaw jobs for Settings › AI Quota. Their meter rows have no
 * project, so the per-project spend read can never see them; they are read
 * platform-wide and only for the platform owner. Anyone else gets
 * `visible: false` — the page says the numbers are owner-only, never zero.
 */
async function getMiniJobSpend(isOwner, sinceIso = null, options = {}) {
  if (!isOwner) return { ok: true, visible: false, byJob: [] };
  const res = await getAiSpendSummary(20000, null, sinceIso, { ...options, openclawPlatform: true });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, visible: true, byJob: res.data.byJob };
}

async function recordPageView(pageId, scope = null) {
  try {
    const payload = { page_id: String(pageId || 'unknown').trim() };
    if (scope && scope.projectId) {
       payload.project_id = scope.projectId;
       payload.user_id = scope.userId || null;
    }
    const { ok, error } = await sbQuery({
      method: 'POST',
      table: t().observePageViews,
      body: [payload],
      schema: 'public'
    });
    if (!ok && error) console.warn(`[Telemetry] Failed recording page view for ${pageId}:`, error.message || error);
  } catch (err) {
    console.warn(`[Telemetry] exception swallowed for page view ${pageId}:`, err);
  }
}

async function listPageViews(limit = 1000, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 1000, 10000));
  const qs = `select=id,page_id,created_at&limit=${safeLimit}&order=created_at.desc`;
  const filter = projectFilter(scope);
  if (!filter) return { ok: true, data: [] };

  const { ok, data, error } = await sbQuery({
    method: 'GET',
    table: t().observePageViews,
    query: `${qs}&${filter}`,
    schema: 'public'
  });

  if (!ok) return { ok: false, error: 'Page views extraction failed: ' + (error?.message || String(error)) };
  return { ok: true, data: Array.isArray(data) ? data : [] };
}

/**
 * What the meter saw of ANTHROPIC spend between two instants, across EVERY
 * project — the figure set beside Anthropic's bill (AI Quota 2/5).
 *
 * Unscoped on purpose: the bill is the whole organization's, so comparing it
 * with one project's slice would read every other tenant as "spending
 * Starcaster cannot see". The route only calls this for the platform owner.
 * OpenAI and Gemini rows are left out because they are not on Anthropic's bill.
 *
 * @returns {Promise<{ok: boolean, data?: {costUsd: number, calls: number, unpricedCalls: number, truncated: boolean}, error?: string}>}
 */
async function getMeteredAnthropicSpend(sinceIso, untilIso, limit = 100000) {
  const { priceCall, modelKey } = require('./aiPricing');
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100000, 100000));
  const query = `select=created_at,usage_count,metadata`
    + `&usage_type=eq.llm_tokens&provider=eq.anthropic`
    + `&created_at=gte.${encodeURIComponent(sinceIso)}`
    + `&created_at=lt.${encodeURIComponent(untilIso)}`
    + `&order=created_at.desc&limit=${safeLimit}`;
  const { ok, data, error } = await sbQuery({ method: 'GET', table: t().observeUsageLogs, query, schema: 'public' });
  if (!ok) return { ok: false, error: 'Metered Anthropic spend read failed: ' + (error?.message || String(error)) };

  const rows = Array.isArray(data) ? data : [];
  let costUsd = 0;
  let unpricedCalls = 0;
  for (const row of rows) {
    const meta = (row && typeof row.metadata === 'object' && row.metadata) || {};
    const priced = priceCall({
      provider: 'anthropic',
      model: modelKey(meta.model),
      promptTokens: meta.prompt_tokens,
      completionTokens: meta.completion_tokens,
      cachedTokens: meta.cached_tokens,
      onDate: String(row.created_at || '').slice(0, 10),
    });
    costUsd += priced.costUsd;
    if (!priced.priced) unpricedCalls++;
  }
  return { ok: true, data: { costUsd, calls: rows.length, unpricedCalls, truncated: rows.length >= safeLimit } };
}

/**
 * Every metered AI call since `sinceIso`, across EVERY project and provider,
 * folded into dollars per UTC day with the features that spent them — the
 * reading the spending alarm uses when Anthropic's bill is not connected
 * (AI Quota 4/5, lib/aiSpendAlarm.js).
 *
 * Unscoped for the same reason as getMeteredAnthropicSpend: the alarm guards
 * the account, not one project. It only runs from the scheduled check.
 *
 * @returns {Promise<{ok: boolean, data?: {byDay: object, calls: number, truncated: boolean}, error?: string}>}
 */
/** Paid video jobs only, for the spend alarm when the bill answers (it never holds video). */
async function getVideoSpendByDay(sinceIso, limit = 100000) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100000, 100000));
  const query = `select=created_at&provider=eq.fal_ai&usage_type=eq.video_generation_job`
    + `&created_at=gte.${encodeURIComponent(sinceIso)}&order=created_at.desc&limit=${safeLimit}`;
  const { ok, data, error } = await sbQuery({ method: 'GET', table: t().observeUsageLogs, query, schema: 'public' });
  if (!ok) return { ok: false, error: 'Video job spend read failed: ' + (error?.message || String(error)) };
  const rows = Array.isArray(data) ? data : [];
  const byDay = {};
  for (const row of rows) {
    const day = String(row.created_at || '').slice(0, 10);
    if (!byDay[day]) byDay[day] = { day, costUsd: 0, calls: 0, unpricedCalls: 0, byFeature: {} };
    byDay[day].costUsd += VIDEO_JOB_ESTIMATE_USD;
    byDay[day].calls++;
    byDay[day].byFeature.video_generation = (byDay[day].byFeature.video_generation || 0) + VIDEO_JOB_ESTIMATE_USD;
  }
  return { ok: true, data: { byDay, calls: rows.length, truncated: rows.length >= safeLimit } };
}

async function getMeteredSpendByDay(sinceIso, limit = 100000) {
  const { priceCall, modelKey } = require('./aiPricing');
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100000, 100000));
  const query = `select=created_at,provider,metadata`
    + `&usage_type=eq.llm_tokens`
    + `&created_at=gte.${encodeURIComponent(sinceIso)}`
    + `&order=created_at.desc&limit=${safeLimit}`;
  const { ok, data, error } = await sbQuery({ method: 'GET', table: t().observeUsageLogs, query, schema: 'public' });
  if (!ok) return { ok: false, error: 'Metered AI spend read failed: ' + (error?.message || String(error)) };

  const rows = Array.isArray(data) ? data : [];
  const byDay = {};
  // Paid video jobs (SC-1068): not token-priced, so each is counted at a flat
  // estimate. Without this the alarm never saw video spend at all. A failed
  // read of these rows leaves the token figure standing and says so.
  const videoQuery = `select=created_at&provider=eq.fal_ai&usage_type=eq.video_generation_job`
    + `&created_at=gte.${encodeURIComponent(sinceIso)}&order=created_at.desc&limit=${safeLimit}`;
  const video = await sbQuery({ method: 'GET', table: t().observeUsageLogs, query: videoQuery, schema: 'public' });
  let videoNote = null;
  let videoRows = 0;
  if (video.ok) {
    for (const row of Array.isArray(video.data) ? video.data : []) {
      videoRows++;
      const day = String(row.created_at || '').slice(0, 10);
      if (!byDay[day]) byDay[day] = { day, costUsd: 0, calls: 0, unpricedCalls: 0, byFeature: {} };
      byDay[day].costUsd += VIDEO_JOB_ESTIMATE_USD;
      byDay[day].calls++;
      byDay[day].byFeature.video_generation = (byDay[day].byFeature.video_generation || 0) + VIDEO_JOB_ESTIMATE_USD;
    }
  } else {
    videoNote = 'Video job spend could not be read: ' + (video.error?.message || String(video.error));
  }
  for (const row of rows) {
    const meta = (row && typeof row.metadata === 'object' && row.metadata) || {};
    const day = String(row.created_at || '').slice(0, 10);
    const feature = String(meta.feature || 'unattributed');
    const priced = priceCall({
      provider: row.provider,
      model: modelKey(meta.model),
      promptTokens: meta.prompt_tokens,
      completionTokens: meta.completion_tokens,
      cachedTokens: meta.cached_tokens,
      onDate: day,
    });
    if (!byDay[day]) byDay[day] = { day, costUsd: 0, calls: 0, unpricedCalls: 0, byFeature: {} };
    byDay[day].costUsd += priced.costUsd;
    byDay[day].calls++;
    if (!priced.priced) byDay[day].unpricedCalls++;
    byDay[day].byFeature[feature] = (byDay[day].byFeature[feature] || 0) + priced.costUsd;
  }
  return { ok: true, data: { byDay, calls: rows.length, truncated: rows.length >= safeLimit || videoRows >= safeLimit, ...(videoNote ? { videoNote } : {}) } };
}

/**
 * Today's OpenClaw requests for the Mini's daily limit (AI Quota 5/5,
 * lib/miniAiLimit.js): the meter rows AI Quota 3/5 writes, one per request,
 * oldest first. Only the time and the job are read — the limit counts
 * requests, not dollars. Unscoped: the Mini spends from one account.
 *
 * @returns {Promise<{ok: boolean, data?: Array<{created_at: string, metadata: object}>, error?: string}>}
 */
async function getOpenClawCallsSince(sinceIso, limit = 100000) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100000, 100000));
  const query = `select=created_at,metadata`
    + `&usage_type=eq.llm_tokens&provider=eq.openclaw`
    + `&created_at=gte.${encodeURIComponent(sinceIso)}`
    + `&order=created_at.asc&limit=${safeLimit}`;
  const { ok, data, error } = await sbQuery({ method: 'GET', table: t().observeUsageLogs, query, schema: 'public' });
  if (!ok) return { ok: false, error: 'OpenClaw request count read failed: ' + (error?.message || String(error)) };
  return { ok: true, data: Array.isArray(data) ? data : [] };
}

module.exports = {
  logUsage,
  getUsageAnalytics,
  getAiSpendSummary,
  getMiniJobSpend,
  getMeteredAnthropicSpend,
  getMeteredSpendByDay,
  getVideoSpendByDay,
  getOpenClawCallsSince,
  recordPageView,
  listPageViews
};
