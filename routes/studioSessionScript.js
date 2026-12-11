'use strict';

/**
 * Which saved teleprompter script a recording session was read from (SC-985).
 * Dispatched from routes/studio.js.
 *
 *   POST /api/studio/sessions/:id/script   { scriptId: "<id>" | null }
 *
 * A script id ties the session to it; null clears it. The script must be one
 * of THIS project's, and the session too. An answer of code NOT_SET_UP (503)
 * means docs/SQL/video_session_script_link.sql has not been run.
 * What is checked is lib/videoSessionsStore.js (updateSession).
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { updateSession } = require('../lib/videoSessionsStore');

const ONE_PATH = /^\/api\/studio\/sessions\/([^/]+)\/script$/;

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

/** true when this module answered the request. */
async function handleSessionScript(req, res, pathname, method) {
  const match = String(pathname || '').match(ONE_PATH);
  if (!match) return false;
  if (method !== 'POST') {
    sendErr(res, 405, 'Set or clear a recording\'s script with POST', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  const scope = requestScope(req);
  if (!scope.projectId) {
    sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
    return true;
  }
  let body;
  try {
    body = (await parseJsonBody(req)) || {};
  } catch (err) {
    sendErr(res, 400, err.message || 'Invalid JSON body', { code: 'VALIDATION_ERROR' });
    return true;
  }
  if (!Object.prototype.hasOwnProperty.call(body, 'scriptId')) {
    sendErr(res, 400, 'Send { "scriptId": "<id>" } to tie a script, or { "scriptId": null } to clear it', { code: 'VALIDATION_ERROR' });
    return true;
  }
  let sessionId;
  try {
    sessionId = decodeURIComponent(match[1]);
  } catch {
    sendErr(res, 400, 'That recording id is not valid', { code: 'VALIDATION_ERROR' });
    return true;
  }
  const result = await updateSession(sessionId, { scriptId: body.scriptId }, scope);
  if (result.ok) {
    sendOk(res, 200, { id: result.data.id, scriptId: result.data.scriptId || '' });
    return true;
  }
  const code = result.notSetUp ? 'NOT_SET_UP'
    : result.status === 404 ? 'NOT_FOUND'
      : result.status === 400 ? 'VALIDATION_ERROR' : undefined;
  sendErr(res, result.status || 500, result.error || 'The script was not tied to the recording', { code });
  return true;
}

module.exports = { handleSessionScript };
