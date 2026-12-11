'use strict';

/**
 * Teleprompter scripts saved to the project (SC-984). Dispatched from
 * routes/studio.js.
 *
 *   GET    /api/studio/teleprompter-scripts        this project's scripts, newest change first
 *   POST   /api/studio/teleprompter-scripts        save a new one   { title, body }
 *   GET    /api/studio/teleprompter-scripts/:id    read one
 *   POST   /api/studio/teleprompter-scripts/:id    change one       { title?, body? }
 *   DELETE /api/studio/teleprompter-scripts/:id    delete one
 *
 * An answer of code NOT_SET_UP (503) means docs/SQL/teleprompter_scripts_setup.sql
 * has not been run; the screen keeps reading from its box and says so.
 * What is checked is lib/teleprompterScriptsStore.js.
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const store = require('../lib/teleprompterScriptsStore');

const LIST_PATH = '/api/studio/teleprompter-scripts';
const ONE_PATH = /^\/api\/studio\/teleprompter-scripts\/([^/]+)$/;
const LIST_LIMIT = 500;

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

function sendResult(res, result, what, status = 200) {
  if (result.ok) return sendOk(res, status, result.data);
  const code = result.notSetUp ? 'NOT_SET_UP'
    : result.status === 404 ? 'NOT_FOUND'
      : result.status === 400 ? 'VALIDATION_ERROR' : undefined;
  return sendErr(res, result.status || 500, result.error || what, { code });
}

/** true when this module answered the request. */
async function handleTeleprompterScripts(req, res, pathname, method) {
  const path = String(pathname || '');
  const match = path.match(ONE_PATH);
  if (path !== LIST_PATH && !match) return false;
  const allowed = match ? ['GET', 'POST', 'DELETE'] : ['GET', 'POST'];
  if (!allowed.includes(method)) {
    sendErr(res, 405, 'Read a script with GET, save one with POST, delete one with DELETE', { code: 'METHOD_NOT_ALLOWED' });
    return true;
  }
  const scope = requestScope(req);
  if (!scope.projectId) {
    sendErr(res, 400, 'No active project', { code: 'PROJECT_REQUIRED' });
    return true;
  }
  const id = match ? decodeURIComponent(match[1]) : '';

  if (method === 'GET') {
    if (match) {
      sendResult(res, await store.getScript(id, scope), 'Could not read the script');
    } else {
      const listed = await store.listScripts(LIST_LIMIT, scope);
      sendResult(res, listed.ok
        ? { ok: true, data: { scripts: listed.data, truncated: listed.data.length >= LIST_LIMIT } }
        : listed, 'Could not read the saved scripts');
    }
    return true;
  }
  if (method === 'DELETE') {
    sendResult(res, await store.deleteScript(id, scope), 'The script was not deleted');
    return true;
  }

  let body;
  try {
    body = (await parseJsonBody(req)) || {};
  } catch (err) {
    sendErr(res, 400, err.message || 'Invalid JSON body', { code: 'VALIDATION_ERROR' });
    return true;
  }
  if (match) sendResult(res, await store.updateScript(id, body, scope), 'The script was not saved');
  else sendResult(res, await store.createScript(body, scope), 'The script was not saved', 201);
  return true;
}

module.exports = { handleTeleprompterScripts };
