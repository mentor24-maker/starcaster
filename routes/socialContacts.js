'use strict';

/**
 * DM list API (SC-991) — the people Dane is connected to on each platform and
 * who he ticked to message. A thin layer over lib/socialContactsStore.js.
 *
 *   GET   /api/engage/social-contacts           everyone in the project
 *   POST  /api/engage/social-contacts/import    { platform, csv } — add the people in a connections export
 *   PATCH /api/engage/social-contacts/:id       { selected: true|false }
 *
 * Auth and project scope are decided centrally in routes/index.js; /api/engage
 * is closed to a client's own site admin (lib/projectAdminApiAuth.js).
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const store = require('../lib/socialContactsStore');

const PREFIX = '/api/engage/social-contacts';

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

function reply(res, result) {
  if (!result.ok) {
    const status = result.status || 500;
    const code = status === 400 ? 'VALIDATION_ERROR' : status === 404 ? 'NOT_FOUND' : undefined;
    sendErr(res, status, result.error || 'The DM list could not be read or saved', { code });
    return true;
  }
  sendOk(res, result.status || 200, result.data);
  return true;
}

async function readBody(req, res) {
  try {
    const body = await parseJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendErr(res, 400, 'The request body must be a JSON object', { code: 'VALIDATION_ERROR' });
      return null;
    }
    return body;
  } catch (err) {
    sendErr(res, 400, `The request body is not valid JSON: ${err.message}`, { code: 'VALIDATION_ERROR' });
    return null;
  }
}

async function handle(req, res, pathname, method) {
  if (pathname !== PREFIX && !pathname.startsWith(`${PREFIX}/`)) return false;
  const scope = requestScope(req);

  if (pathname === PREFIX) {
    if (method !== 'GET') return sendErr(res, 405, 'Method not allowed'), true;
    return reply(res, await store.listContacts(undefined, scope));
  }

  if (pathname === `${PREFIX}/import`) {
    if (method !== 'POST') return sendErr(res, 405, 'Method not allowed'), true;
    if (checkEndpointLimit(req, res, 'socialContacts.import')) return true;
    const body = await readBody(req, res);
    if (!body) return true;
    return reply(res, await store.importContacts({ platform: body.platform, csv: body.csv }, scope));
  }

  const match = pathname.slice(PREFIX.length + 1);
  if (match && !match.includes('/')) {
    if (method !== 'PATCH' && method !== 'PUT') return sendErr(res, 405, 'Method not allowed'), true;
    const body = await readBody(req, res);
    if (!body) return true;
    let id;
    try {
      id = decodeURIComponent(match);
    } catch {
      return sendErr(res, 400, 'The contact id in the address is not valid', { code: 'VALIDATION_ERROR' }), true;
    }
    return reply(res, await store.setSelected(id, body.selected, scope));
  }

  return sendErr(res, 404, 'Unknown DM list endpoint', { code: 'NOT_FOUND' }), true;
}

const manifest = { id: 'socialContacts', label: 'DM list', prefixes: [PREFIX] };

module.exports = { handle, manifest };
