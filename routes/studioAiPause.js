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
const { getAiPause, setAiPause } = require('../lib/videoStudioAiPauseStore');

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

async function handleAiPause(req, res, pathname, method) {
  if (pathname !== '/api/studio/ai-pause') return false;
  const scope = requestScope(req);
  if (method === 'GET') {
    const read = await getAiPause(scope);
    if (!read.ok) sendErr(res, read.status || 500, `Could not read the Pause AI switch: ${read.error}`);
    else sendOk(res, 200, read.data);
    return true;
  }
  if (method === 'PUT') {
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

module.exports = { handleAiPause };
