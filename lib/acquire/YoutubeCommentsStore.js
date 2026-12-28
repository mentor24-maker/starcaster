
'use strict';

/**
 * lib/youtubeCommentRuns.js
 * Persistence layer for the acquire_youtube_comments table.
 * Mirrors the structure of YoutubeDetailsStore.js.
 */

const { sbQuery, tableConfig } = require('../supabase');
const { scopedListQuery, scopedIdQuery, scopedInsertRow } = require('../projectScope');
const { scopedUpsert } = require('./youtubeScopedUpsert');
const {
  upsertYoutubeVideoFromCommentRun,
  upsertYoutubeVideosFromMinerRun,
} = require('./YoutubeVideosStore');

function table() { return tableConfig().acquireYoutubeComments; }
function detailsTable() { return tableConfig().acquireYoutubeDetails; }

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function runSummary(run) {
  return {
    run_id:        run?.run_id        || '',
    video_url:     run?.video_url     || '',
    video_id:      run?.video_id      || '',
    title:         run?.title         || '',
    channel_name:  run?.channel_name  || '',
    comment_count: Number(run?.comment_count || 0),
    created_at:    run?.created_at    || '',
    updated_at:    run?.updated_at    || '',
  };
}

function splitTargetsText(value) {
  return String(value || '')
    .split(/\r?\n|,/g)
    .map((item) => String(item || '').trim())
    .filter(Boolean);
}

function extractYoutubeVideoId(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const host = String(url.hostname || '').toLowerCase();
    if (host.includes('youtu.be')) {
      const shortId = String(url.pathname.split('/').filter(Boolean)[0] || '').trim();
      return /^[A-Za-z0-9_-]{11}$/.test(shortId) ? shortId : '';
    }
    const queryId = String(url.searchParams.get('v') || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(queryId)) return queryId;
  } catch (_) {
    return '';
  }
  return '';
}

/**
 * Look up video details from acquire_youtube_details table by video_id or video_url
 */
async function lookupVideoDetails(videoId, videoUrl, scope = null) {
  if (!videoId && !videoUrl) return null;
  
  try {
    const table = detailsTable();
    let baseQuery = '';
    
    // Try video_id first (more specific)
    if (videoId) {
      baseQuery = `video_id=eq.${encodeURIComponent(videoId)}&select=title,channel_name,video_id,video_url&limit=1`;
    } else if (videoUrl) {
      baseQuery = `video_url=eq.${encodeURIComponent(videoUrl)}&select=title,channel_name,video_id,video_url&limit=1`;
    }
    
    if (!baseQuery) return null;
    const query = await scopedIdQuery(table, baseQuery, scope);
    
    const res = await sbQuery({
      method: 'GET',
      table: table,
      query,
    });
    
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      return res.data[0];
    }
  } catch (err) {
    // Silently fail - if lookup fails, we'll just use empty values
    console.warn('[YoutubeCommentsStore] Failed to lookup video details:', err.message);
  }
  
  return null;
}

async function rowFromResult(input, result, runId = makeId('ytcmt'), scope = null) {
  const now = new Date().toISOString();
  const stats = result?.stats || {};
  const videoId = String(result?.video_id || '').trim();
  const videoUrl = String(input?.video_url || result?.video_url || '').trim();
  
  // Look up video details from acquire_youtube_details table
  const videoDetails = await lookupVideoDetails(videoId, videoUrl, scope);
  
  // Use title and channel_name from video details if available, otherwise from result
  const title = videoDetails?.title 
    ? String(videoDetails.title).trim()
    : String(result?.title || '').trim();
  
  const channelName = videoDetails?.channel_name
    ? String(videoDetails.channel_name).trim()
    : String(result?.channel_name || '').trim();
  
  return {
    run_id:        runId,
    video_url:     videoUrl,
    video_id:      videoId || (videoDetails?.video_id ? String(videoDetails.video_id).trim() : ''),
    title:         title,
    channel_name:  channelName,
    comment_count: Number(stats.total_comments || 0),
    request_json:  {
      video_url:       String(input?.video_url || '').trim(),
      max_comments:    Number(input?.max_comments  || 200),
      include_replies: input?.include_replies === true,
      sort_by:         String(input?.sort_by || 'relevance'),
    },
    result_json:   result || {},
    created_at:    now,
    updated_at:    now,
  };
}

async function createCommentRun(input, result, scope = null) {
  const row = await scopedInsertRow(table(), await rowFromResult(input, result, undefined, scope), scope);
  const res = await sbQuery({
    method:  'POST',
    table:   table(),
    query:   'select=*',
    headers: { Prefer: 'return=representation' },
    body:    [row],
  });
  if (!res.ok) return res;
  const created = (Array.isArray(res.data) && res.data[0]) || row;
  await upsertYoutubeVideoFromCommentRun(created, scope).catch(() => null);
  return {
    ok:     true,
    status: 201,
    data:   created,
  };
}

function rowFromMiner(input, result, runId = makeId('ytminer')) {
  const now = new Date().toISOString();
  const requestJson = {
    targets_text: String(input?.targets_text || input?.targets || '').trim(),
    targets: Array.isArray(input?.targets)
      ? input.targets.map((item) => String(item || '').trim()).filter(Boolean)
      : splitTargetsText(input?.targets_text || input?.targets || ''),
    videos_per_channel: Number(input?.videos_per_channel || 5) || 5,
    max_comments_per_video: Number(input?.max_comments_per_video || 100) || 100,
    include_replies: input?.include_replies === true,
    sort_by: String(input?.sort_by || 'relevance').trim() || 'relevance',
    min_score: Number(input?.min_score || 3) || 3,
    exclude_noise: input?.exclude_noise !== false,
    include_phrases_text: String(input?.include_phrases_text || '').trim(),
    exclude_phrases_text: String(input?.exclude_phrases_text || '').trim(),
    category_config: Array.isArray(input?.category_config) ? input.category_config : [],
    attribute_config: Array.isArray(input?.attribute_config) ? input.attribute_config : [],
    approach_config: Array.isArray(input?.approach_config) ? input.approach_config : [],
    response_context: String(input?.response_context || '').trim(),
    training_feedback_count: Array.isArray(input?.training_feedback) ? input.training_feedback.length : 0,
  };
  const targets = Array.isArray(requestJson.targets) ? requestJson.targets : [];
  const firstTarget = String(targets[0] || '').trim();
  const filteredCount = Number(result?.stats?.total_comments_filtered || 0) || 0;
  const runTitle = `Training Miner (${targets.length} targets, ${filteredCount} comments)`;
  return {
    run_id: runId,
    video_url: firstTarget,
    video_id: '',
    title: runTitle,
    channel_name: '',
    comment_count: filteredCount,
    request_json: requestJson,
    result_json: result || {},
    created_at: now,
    updated_at: now,
  };
}

function minerSummary(run) {
  const req = run?.request_json || {};
  const res = run?.result_json || {};
  const stats = res?.stats || {};
  const targets = Array.isArray(req?.targets)
    ? req.targets.map((item) => String(item || '').trim()).filter(Boolean)
    : splitTargetsText(req?.targets_text || '');
  return {
    run_id: String(run?.run_id || ''),
    created_at: String(run?.created_at || ''),
    updated_at: String(run?.updated_at || ''),
    target_count: targets.length,
    target_preview: targets.slice(0, 8),
    resolved_videos: Number(stats?.resolved_videos || 0) || 0,
    acquired_videos: Number(stats?.acquired_videos || 0) || 0,
    total_comments_raw: Number(stats?.total_comments_raw || 0) || 0,
    total_comments_filtered: Number(stats?.total_comments_filtered || 0) || 0,
    request: req,
  };
}

async function createMinerRun(input, result, scope = null) {
  const row = await scopedInsertRow(table(), rowFromMiner(input, result), scope);
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [row],
  });
  if (!res.ok) return res;
  const created = (Array.isArray(res.data) && res.data[0]) || row;
  await upsertYoutubeVideosFromMinerRun(created, scope).catch(() => null);
  return {
    ok: true,
    status: 201,
    data: created,
  };
}

async function listMinerRuns(limit = 30, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 30, 200));
  const query = await scopedListQuery(
    table(),
    `run_id=like.ytminer_*&select=run_id,request_json,result_json,created_at,updated_at&order=created_at.desc&limit=${safeLimit}`,
    scope
  );
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  return {
    ok: true,
    status: 200,
    data: Array.isArray(res.data) ? res.data.map(minerSummary) : [],
  };
}

async function getMinerRun(runId, scope = null) {
  const id = String(runId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'run_id is required' };
  const query = await scopedIdQuery(table(), `run_id=eq.${encodeURIComponent(id)}&select=*`, scope);
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  const row = (Array.isArray(res.data) && res.data[0]) || null;
  if (!row) return { ok: false, status: 404, error: 'Miner run not found' };
  return {
    ok: true,
    status: 200,
    data: {
      ...row,
      request: row.request_json || {},
      result: row.result_json || {},
    },
  };
}

async function listTargetHistory(limit = 400, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 400, 2000));
  const query = await scopedListQuery(
    table(),
    `run_id=like.yt*_*&select=run_id,request_json,created_at&order=created_at.desc&limit=${safeLimit}`,
    scope
  );
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  const rows = Array.isArray(res.data) ? res.data : [];
  const seen = new Set();
  const targets = [];
  rows.forEach((row) => {
    const req = row?.request_json || {};
    const values = [];
    if (Array.isArray(req?.targets)) values.push(...req.targets);
    if (String(req?.targets_text || '').trim()) values.push(...splitTargetsText(req.targets_text));
    if (Array.isArray(req?.distilled_targets)) values.push(...req.distilled_targets);
    values.map((item) => String(item || '').trim()).filter(Boolean).forEach((target) => {
      const key = target.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      targets.push({
        target,
        run_id: String(row?.run_id || ''),
        created_at: String(row?.created_at || ''),
      });
    });
  });
  return {
    ok: true,
    status: 200,
    data: targets,
  };
}

async function researchSummary(run, scope = null) {
  const req = run?.request_json || {};
  const res = run?.result_json || {};
  const stats = res?.stats || {};
  const targetPreview = Array.isArray(req?.distilled_targets) ? req.distilled_targets.slice(0, 6) : [];
  const primaryTargetUrl = String(targetPreview[0] || '').trim();
  const primaryTargetItem = Array.isArray(req?.distilled_target_items) ? (req.distilled_target_items[0] || null) : null;
  const primaryTargetVideoId = String(primaryTargetItem?.video_id || '').trim() || (primaryTargetUrl ? extractYoutubeVideoId(primaryTargetUrl) : '');
  let primaryVideoTitle = '';
  if (primaryTargetItem) {
    primaryVideoTitle = String(primaryTargetItem?.title || primaryTargetItem?.video_title || '').trim();
  }
  if (!primaryVideoTitle && primaryTargetUrl && Array.isArray(res?.comments)) {
    const matchingComment = res.comments.find((item) => String(item?.video_url || '').trim() === primaryTargetUrl);
    primaryVideoTitle = String(matchingComment?.video_title || '').trim();
  }
  if (!primaryVideoTitle && Array.isArray(res?.research?.discovered)) {
    const matchingDiscovered = res.research.discovered.find((item) => String(item?.video_url || '').trim() === primaryTargetUrl);
    primaryVideoTitle = String(matchingDiscovered?.title || matchingDiscovered?.video_title || '').trim();
  }
  if (!primaryVideoTitle && Array.isArray(res?.comments) && res.comments[0]) {
    primaryVideoTitle = String(res.comments[0]?.video_title || '').trim();
  }
  if (!primaryVideoTitle && (primaryTargetVideoId || primaryTargetUrl)) {
    const details = await lookupVideoDetails(primaryTargetVideoId, primaryTargetUrl, scope);
    primaryVideoTitle = String(details?.title || '').trim();
  }
  return {
    run_id: run?.run_id || '',
    created_at: run?.created_at || '',
    updated_at: run?.updated_at || '',
    phrase_count: Number(req?.phrase_count || 0) || 0,
    discovered_target_count: Number(req?.discovered_target_count || 0) || 0,
    distilled_target_count: Number(req?.distilled_target_count || 0) || 0,
    target_preview: targetPreview,
    primary_video_url: primaryTargetUrl,
    primary_video_title: primaryVideoTitle,
  };
}

function rowFromResearch(input, result, runId = makeId('ytresearch')) {
  const now = new Date().toISOString();
  const requestJson = {
    phrase_count: Number(input?.phrase_count || 0) || 0,
    discovered_target_count: Number(input?.discovered_target_count || 0) || 0,
    distilled_target_count: Number(input?.distilled_target_count || 0) || 0,
    phrases: Array.isArray(input?.phrases) ? input.phrases.slice(0, 200) : [],
    discovered_targets: Array.isArray(input?.discovered_targets) ? input.discovered_targets.slice(0, 500) : [],
    distilled_targets: Array.isArray(input?.distilled_targets) ? input.distilled_targets.slice(0, 500) : [],
    distilled_target_items: Array.isArray(input?.distilled_target_items) ? input.distilled_target_items.slice(0, 500) : [],
    raw_input: input?.raw_input || {},
  };
  const title = `Research (${requestJson.phrase_count} phrases, ${requestJson.distilled_target_count} targets)`;
  return {
    run_id: runId,
    video_url: '',
    video_id: '',
    title,
    channel_name: '',
    comment_count: 0,
    request_json: requestJson,
    result_json: result || {},
    created_at: now,
    updated_at: now,
  };
}

async function createResearchRun(input, result, scope = null) {
  const row = await scopedInsertRow(table(), rowFromResearch(input, result), scope);
  const res = await sbQuery({
    method: 'POST',
    table: table(),
    query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [row],
  });
  if (!res.ok) return res;
  const created = (Array.isArray(res.data) && res.data[0]) || row;
  return {
    ok: true,
    status: 201,
    data: created,
  };
}

async function listResearchRuns(limit = 20, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 200));
  const query = await scopedListQuery(
    table(),
    `run_id=like.ytresearch_*&select=run_id,title,comment_count,request_json,result_json,created_at,updated_at&order=created_at.desc&limit=${safeLimit}`,
    scope
  );
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  const rows = Array.isArray(res.data) ? res.data : [];
  return {
    ok: true,
    status: 200,
    data: await Promise.all(rows.map((row) => researchSummary(row, scope))),
  };
}

async function getResearchRun(runId, scope = null) {
  const id = String(runId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'run_id is required' };
  const query = await scopedIdQuery(table(), `run_id=eq.${encodeURIComponent(id)}&select=*`, scope);
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  const row = (Array.isArray(res.data) && res.data[0]) || null;
  if (!row) return { ok: false, status: 404, error: 'Research run not found' };
  return {
    ok: true,
    status: 200,
    data: {
      ...row,
      request: row.request_json || {},
      result: row.result_json || {},
    },
  };
}

async function deleteResearchRun(runId, scope = null) {
  const id = String(runId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'run_id is required' };
  const query = await scopedIdQuery(table(), `run_id=eq.${encodeURIComponent(id)}`, scope);
  const res = await sbQuery({
    method: 'DELETE',
    table: table(),
    query,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return res;
  const deleted = Array.isArray(res.data) && res.data.length > 0;
  if (!deleted) return { ok: false, status: 404, error: 'Research run not found' };
  return { ok: true, status: 200, data: { deleted: true, run_id: id } };
}

async function listCommentRuns(limit = 20, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 20, 200));
  const query = await scopedListQuery(
    table(),
    `select=run_id,video_url,video_id,title,channel_name,comment_count,created_at,updated_at&order=created_at.desc&limit=${safeLimit}`,
    scope
  );
  const res = await sbQuery({
    method: 'GET',
    table:  table(),
    query,
  });
  if (!res.ok) return res;
  return {
    ok:     true,
    status: 200,
    data:   Array.isArray(res.data) ? res.data.map(runSummary) : [],
  };
}

async function getCommentRun(runId, scope = null) {
  const id = String(runId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'run_id is required' };
  const query = await scopedIdQuery(table(), `run_id=eq.${encodeURIComponent(id)}&select=*`, scope);
  const res = await sbQuery({
    method: 'GET',
    table:  table(),
    query,
  });
  if (!res.ok) return res;
  const row = (Array.isArray(res.data) && res.data[0]) || null;
  if (!row) return { ok: false, status: 404, error: 'Comment run not found' };
  return {
    ok:     true,
    status: 200,
    data:   { ...row, request: row.request_json || {}, result: row.result_json || {} },
  };
}

async function deleteCommentRun(runId, scope = null) {
  const id = String(runId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'run_id is required' };
  const query = await scopedIdQuery(table(), `run_id=eq.${encodeURIComponent(id)}`, scope);
  const res = await sbQuery({
    method:  'DELETE',
    table:   table(),
    query,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return res;
  const deleted = Array.isArray(res.data) && res.data.length > 0;
  if (!deleted) return { ok: false, status: 404, error: 'Comment run not found' };
  return { ok: true, status: 200, data: { deleted: true, run_id: id } };
}

async function upsertCommentRecordsFromRun(result, runId, scope = null) {
  const comments = Array.isArray(result?.comments) ? result.comments : [];
  if (!comments.length) return { ok: true, status: 200, data: { inserted: 0 } };

  const table = 'acquire_youtube_comment_records';
  const rows = comments.map(c => ({
    // For Miner Run, video_id, topic, score might be on the comment obj
    comment_id: String(c.id || ''),
    video_id: String(c.video_id || result?.video_id || ''),
    video_url: String(c.video_url || result?.video_url || ''),
    author_name: String(c.author || ''),
    author_url: String(c.author_channel_url || ''),
    text: String(c.text || ''),
    like_count: Number(c.like_count || 0),
    reply_count: Number(c.reply_count || 0),
    published_at: c.published_at || null,
    score: Number(c.score || 0),
    topic: String(c.topic || c.category || ''),
    category: String(c.category || ''),
    approach: String(c.approach || c.approach_name || ''),
    attributes: Array.isArray(c.attributes) ? c.attributes : [],
    run_id: String(runId || ''),
    status: 'new'
  })).filter(r => r.comment_id);

  if (!rows.length) return { ok: true, status: 200, data: { inserted: 0 } };

  let inserted = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    // One comment per project, not one per database: the same comment can be
    // harvested by two projects, and neither may take the other's row.
    const res = await scopedUpsert({ table, rows: chunk, key: 'comment_id', scope, select: false, returnRows: false });
    if (!res.ok) console.error('[YoutubeCommentsStore] Failed to upsert comment records:', res.error);
    else inserted += (Array.isArray(res.data) ? res.data.length : chunk.length);
  }
  return { ok: true, status: 200, data: { inserted } };
}

async function assignCommentsToCampaign(comments, campaignId, scope = null) {
  if (!Array.isArray(comments) || !comments.length) return { ok: false, status: 400, error: 'No comments provided' };
  const cid = String(campaignId || '').trim() || null;
  
  const table = 'acquire_youtube_comment_records';
  const rows = comments.map(c => ({
    // Parse from full comment object
    comment_id: String(c.id || c.comment_id || ''),
    video_id: String(c.video_id || ''),
    video_url: String(c.video_url || ''),
    author_name: String(c.author || c.author_name || ''),
    author_url: String(c.author_channel_url || c.author_url || ''),
    text: String(c.text || ''),
    like_count: Number(c.like_count || 0),
    reply_count: Number(c.reply_count || 0),
    published_at: c.published_at || null,
    score: Number(c.score || 0),
    topic: String(c.topic || c.category || ''),
    category: String(c.category || ''),
    approach: String(c.approach || c.approach_name || ''),
    attributes: Array.isArray(c.attributes) ? c.attributes : [],
    campaign_id: cid,
    run_id: String(c.run_id || ''),
    status: 'new'
  })).filter(r => r.comment_id);

  if (!rows.length) return { ok: false, status: 400, error: 'No valid comment objects provided' };

  let inserted = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    // One comment per project, not one per database: the same comment can be
    // harvested by two projects, and neither may take the other's row.
    const res = await scopedUpsert({ table, rows: chunk, key: 'comment_id', scope, select: false, returnRows: false });
    if (!res.ok) {
      console.error('[YoutubeCommentsStore] Failed to upsert comment records:', res.error);
      return res; // fail fast
    }
    inserted += (Array.isArray(res.data) ? res.data.length : chunk.length);
  }
  
  return { ok: true, status: 200, data: { assigned: inserted } };
}


module.exports = {
  createCommentRun,
  listCommentRuns,
  getCommentRun,
  deleteCommentRun,
  createMinerRun,
  listMinerRuns,
  getMinerRun,
  listTargetHistory,
  createResearchRun,
  listResearchRuns,
  getResearchRun,
  deleteResearchRun,
  runSummary,
  upsertCommentRecordsFromRun,
  assignCommentsToCampaign,
};

async function listContactableComments(queryStr = '', scope = null) {
  const table = 'acquire_youtube_comment_records';
  let query = 'select=*';
  if (queryStr) query += (String(queryStr).startsWith('&') ? '' : '&') + queryStr;
  query += '&order=score.desc,created_at.desc';
  // Scoped like every other Acquire read. A caller with no project gets the
  // unfiltered query only if scopedListQuery decides the table has no tenant
  // columns yet; it never widens a project's own request.
  query = await scopedListQuery(table, query, scope);

  return require('../store').sbRequest({
    method: 'GET',
    table,
    query,
  });
}

module.exports.listContactableComments = listContactableComments;
