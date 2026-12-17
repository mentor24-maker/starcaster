'use strict';

/**
 * Reel Spinner's Pause AI switch (SC-965). Dispatched from routes/studio.js.
 *
 *   GET /api/studio/ai-pause   { paused, pausedAt, pausedBy, waitingJobs, waitingSeenAt }
 *   PUT /api/studio/ai-pause   body { paused: true|false }
 *
 * The Mac Mini's Studio worker reads the same row on every tick
 * (workers/studio/aiPause.js). The write is read back before it is reported.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { isPlatformAdmin } = require('../lib/platformRole');

/** The switches that spend money are a StarCaster owner's or admin's (SC-1100). */
function refuseUnlessPlatformAdmin(req, res) {
  if (isPlatformAdmin(req)) return false;
  sendErr(res, 403, 'Only a StarCaster owner or admin can change this.', { code: 'PLATFORM_ADMIN_REQUIRED' });
  return true;
}
const { getAiPause, setAiPause, getTrimStrength, setTrimStrength, TRIM_STRENGTHS } = require('../lib/videoStudioAiPauseStore');
const modesStore = require('../lib/videoStudioStepModesStore');
const limitStore = require('../lib/videoStudioDailyLimitStore');
const { reached } = require('../lib/studioDailyLimit');
const { getSourceById } = require('../lib/videoSourcesStore');
const { getEditById } = require('../lib/videoEditsStore');

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

function whoIs(req) {
  const u = req?.authUser || {};
  return String(u.name || u.email || u.id || 'someone signed in').trim();
}

/**
 * Auto or Manual for each paid step, and the button presses that start a
 * Manual one (SC-967).
 *
 *   GET  /api/studio/step-modes      { moments, recut, youtube_copy } each 'auto'|'manual'
 *   PUT  /api/studio/step-modes      body { step, mode }
 *   POST /api/studio/step-requests   body { step, subjectId } — press a button;
 *                                    subject = recording id (moments) or edit id
 *
 * A press only records the request; the Mac Mini's worker queues the job.
 */
async function handleStepModes(req, res, pathname, method) {
  const scope = requestScope(req);
  if (pathname === '/api/studio/step-modes') {
    if (method === 'GET') {
      const read = await modesStore.getStepModes(scope);
      if (!read.ok) sendErr(res, read.status || 500, `Could not read the step modes: ${read.error}`);
      else sendOk(res, 200, read.data);
      return true;
    }
    if (method === 'PUT') {
      const body = await parseJsonBody(req).catch(() => null);
      if (!body || !modesStore.STEPS.includes(body.step) || !modesStore.MODES.includes(body.mode)) {
        sendErr(res, 400, `Send { "step": ${modesStore.STEPS.join('|')}, "mode": "auto"|"manual" }`);
        return true;
      }
      const saved = await modesStore.setStepMode({ step: body.step, mode: body.mode }, scope);
      if (!saved.ok) {
        sendErr(res, saved.status || 500, `The mode was not saved: ${saved.error}`);
        return true;
      }
      const back = await modesStore.getStepModes(scope);
      if (!back.ok || back.data[body.step] !== body.mode) {
        sendErr(res, 502, 'The database answered, but the mode did not read back as set');
        return true;
      }
      sendOk(res, 200, back.data);
      return true;
    }
    sendErr(res, 405, 'Use GET to read the modes or PUT to set one', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  if (pathname === '/api/studio/step-requests') {
    if (method !== 'POST') {
      sendErr(res, 405, 'Press a button with POST', { code: 'METHOD_NOT_ALLOWED' });
      return true;
    }
    const body = await parseJsonBody(req).catch(() => null);
    const step = body && body.step;
    const subjectId = String((body && body.subjectId) || '').trim();
    if (!modesStore.STEPS.includes(step) || !subjectId) {
      sendErr(res, 400, `Send { "step": ${modesStore.STEPS.join('|')}, "subjectId": "<id>" }`);
      return true;
    }
    // The subject must be one of THIS project's own.
    const found = step === 'moments' ? await getSourceById(subjectId, scope) : await getEditById(subjectId, scope);
    if (!found.ok || !found.data) {
      const status = !found.ok && found.status !== 404 ? (found.status || 500) : 404;
      sendErr(res, status, found.error || 'Not found in this project', { code: status === 404 ? 'NOT_FOUND' : undefined });
      return true;
    }
    if (step === 'recut' && found.data.status !== 'sent_back') {
      sendErr(res, 409, `That rough cut is "${found.data.status}", not sent back, so there is nothing to re-cut`, { code: 'CONFLICT' });
      return true;
    }
    const asked = await modesStore.requestStep({ step, subjectId: found.data.id }, scope);
    if (!asked.ok) {
      sendErr(res, asked.status || 500, `The request was not saved: ${asked.error}`);
      return true;
    }
    // Read back: the row the database returned must carry the request.
    const back = await modesStore.listStepRequests(step, scope);
    if (!back.ok || !back.data.some((r) => r.subjectId.toLowerCase() === String(found.data.id).toLowerCase())) {
      sendErr(res, 502, 'The database answered, but the request is not there when read back');
      return true;
    }
    sendOk(res, 200, asked.data);
    return true;
  }
  return false;
}

/**
 * The daily AI limit and today's spend against it (SC-968).
 *
 *   GET /api/studio/daily-limit   { limitUsd, limitCalls, canSave, spentUsd,
 *                                   calls, unpricedCalls, unpricedModels,
 *                                   reached: 'usd'|'calls'|'', spendError }
 *   PUT /api/studio/daily-limit   body { limitUsd, limitCalls }
 *
 * An unreadable spend is `spendError` with no number, never $0: the worker
 * counts it as over the limit.
 */
async function handleDailyLimit(req, res, pathname, method) {
  if (pathname !== '/api/studio/daily-limit') return false;
  const scope = requestScope(req);
  if (method !== 'GET' && method !== 'PUT') {
    sendErr(res, 405, 'Use GET to read the limit or PUT to set it', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  if (method === 'PUT') {
    if (refuseUnlessPlatformAdmin(req, res)) return true;
    const body = await parseJsonBody(req).catch(() => null);
    const saved = await limitStore.setLimits({ limitUsd: body?.limitUsd, limitCalls: body?.limitCalls }, scope);
    if (!saved.ok) {
      sendErr(res, saved.status || 500, `The daily limit was not saved: ${saved.error}`);
      return true;
    }
    const back = await limitStore.getLimits(scope);
    if (!back.ok || back.data.limitUsd !== body.limitUsd || back.data.limitCalls !== body.limitCalls) {
      sendErr(res, 502, 'The database answered, but the daily limit did not read back as set');
      return true;
    }
  }
  const limits = await limitStore.getLimits(scope);
  if (!limits.ok) {
    sendErr(res, limits.status || 500, `Could not read the daily AI limit: ${limits.error}`);
    return true;
  }
  const spend = await limitStore.getTodaySpend(scope);
  sendOk(res, 200, spend.ok
    ? { ...limits.data, ...spend.data, reached: reached(spend.data, limits.data), spendError: '' }
    : { ...limits.data, spentUsd: null, calls: null, unpricedCalls: 0, unpricedModels: [], reached: '', spendError: String(spend.error || 'no answer') });
  return true;
}

/**
 * How hard Reel Spinner trims (SC-986).
 *
 *   GET /api/studio/trim-strength   { strength: 'gentle'|'normal'|'tight' }
 *   PUT /api/studio/trim-strength   body { strength }
 *
 * The Mac Mini's worker reads the same column when it makes a recording's cut
 * marks. Recordings already cut are not touched.
 */
async function handleTrimStrength(req, res, pathname, method) {
  if (pathname !== '/api/studio/trim-strength') return false;
  const scope = requestScope(req);
  if (method === 'GET') {
    const read = await getTrimStrength(scope);
    if (!read.ok) sendErr(res, read.status || 500, `Could not read the Trimming choice: ${read.error}`);
    else sendOk(res, 200, read.data);
    return true;
  }
  if (method === 'PUT') {
    const body = await parseJsonBody(req).catch(() => null);
    if (!body || !TRIM_STRENGTHS.includes(body.strength)) {
      sendErr(res, 400, `Send { "strength": ${TRIM_STRENGTHS.map((s) => `"${s}"`).join(' | ')} }`);
      return true;
    }
    const saved = await setTrimStrength({ strength: body.strength }, scope);
    if (!saved.ok) {
      sendErr(res, saved.status || 500, `The Trimming choice was not saved: ${saved.error}`);
      return true;
    }
    const back = await getTrimStrength(scope);
    if (!back.ok || back.data.strength !== body.strength) {
      sendErr(res, 502, 'The database answered, but the Trimming choice did not read back as set');
      return true;
    }
    sendOk(res, 200, back.data);
    return true;
  }
  sendErr(res, 405, 'Use GET to read the choice or PUT to set it', { code: 'METHOD_NOT_ALLOWED' });
  return true;
}

async function handleAiPause(req, res, pathname, method) {
  if (await handleTrimStrength(req, res, pathname, method)) return true;
  if (await handleStepModes(req, res, pathname, method)) return true;
  if (await handleDailyLimit(req, res, pathname, method)) return true;
  if (pathname !== '/api/studio/ai-pause') return false;
  const scope = requestScope(req);
  if (method === 'GET') {
    const read = await getAiPause(scope);
    if (!read.ok) sendErr(res, read.status || 500, `Could not read the Pause AI switch: ${read.error}`);
    else sendOk(res, 200, read.data);
    return true;
  }
  if (method === 'PUT') {
    if (refuseUnlessPlatformAdmin(req, res)) return true;
    const body = await parseJsonBody(req).catch(() => null);
    if (!body || typeof body.paused !== 'boolean') {
      sendErr(res, 400, 'Send { "paused": true } or { "paused": false }');
      return true;
    }
    const saved = await setAiPause({ paused: body.paused, by: whoIs(req) }, scope);
    if (!saved.ok) {
      sendErr(res, saved.status || 500, `The Pause AI switch was not saved: ${saved.error}`);
      return true;
    }
    const back = await getAiPause(scope);
    if (!back.ok || back.data.paused !== body.paused) {
      sendErr(res, 502, 'The database answered, but the Pause AI switch did not read back as set');
      return true;
    }
    sendOk(res, 200, back.data);
    return true;
  }
  sendErr(res, 405, 'Use GET to read the switch or PUT to set it', { code: 'METHOD_NOT_ALLOWED' });
  return true;
}

module.exports = { handleAiPause, handleStepModes, handleDailyLimit, handleTrimStrength };
