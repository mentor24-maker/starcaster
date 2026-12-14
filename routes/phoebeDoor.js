'use strict';

/**
 * Phoebe's door into StarCaster (SC-1007). The list of what she may do is
 * lib/phoebeDoor.js; this file is the gate and the handlers.
 *
 *   GET  /api/phoebe/projects              projects.read
 *   POST /api/phoebe/projects/<id>/domain  project.domain.set  { "domain": "..." }
 *
 * PUBLIC by necessity (Phoebe has no StarCaster login), so routes/index.js
 * exempts the /api/phoebe/ prefix. That grants nothing by itself. In order:
 *   1. PHOEBE_DOOR_TOKEN unset                    -> 503, everything refused
 *   2. no/wrong `Authorization: Bearer <token>`   -> 401 (constant-time compare)
 *   3. PHOEBE_DOOR_USER_ID unset                  -> 503 (nobody to act as)
 *   4. a path/method not on the list              -> 404
 *   5. a listed ability not in PHOEBE_DOOR_ALLOWED -> 403, naming it
 * Every write goes through projectsStore.updateProjectForUser, so membership,
 * hostname checks, the duplicate check and the read-back all apply. Every call,
 * allowed or refused, leaves one activity_log row with actor `phoebe`. The key
 * is never in an answer or a log line.
 */

const crypto = require('crypto');
const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkLimit } = require('../lib/rateLimiter');
const door = require('../lib/phoebeDoor');

const manifest = { id: 'phoebeDoor', label: 'Phoebe\'s door', prefixes: ['/api/phoebe'] };

// Swappable in tests only.
const deps = {
  projects: () => require('../lib/projectsStore'),
  logActivity: (entry) => require('../lib/activityLog').logActivity(entry),
};

function hasDoorToken(req) {
  const expected = String(process.env.PHOEBE_DOOR_TOKEN || '').trim();
  const header = String(req?.headers?.authorization || '').trim();
  if (!expected || !/^Bearer\s/i.test(header)) return false;
  const given = header.replace(/^Bearer\s+/i, '').trim();
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

async function record(abilityId, projectId, outcome, why, extra = {}, actor = 'phoebe') {
  try {
    await deps.logActivity({
      action: `phoebe.${abilityId || 'unlisted'}`,
      actor,
      entityType: projectId ? 'project' : null,
      entityId: projectId || null,
      summary: `Phoebe ${outcome === 'allowed' ? 'did' : 'was refused'}: ${abilityId || 'an unlisted call'}${why ? ` (${why})` : ''}`,
      meta: { ability: abilityId || null, projectId: projectId || null, outcome, why: why || null, ...extra },
    });
  } catch { /* logging never breaks the call */ }
}

// Only the store's own sentences written for people reach Phoebe: a 403/404/409
// or the 400 for a bad hostname. Anything else (a 5xx or a 400 carrying raw
// PostgREST text) is replaced by a fixed sentence.
function safeStoreMessage(result, fallback = 'The domain was not saved') {
  const status = Number(result?.status) || 502;
  const text = result?.error ? String(result.error) : '';
  const written = [403, 404, 409].includes(status) || (status === 400 && /^domain must be a valid hostname/.test(text));
  return written && text ? text : fallback;
}

// `actor` is 'unknown' for calls refused before the key was proven: anyone on
// the internet can make those, so the log must not say Phoebe did.
async function refuse(res, status, message, code, abilityId, projectId, actor = 'phoebe') {
  await record(abilityId, projectId, 'refused', message, {}, actor);
  return sendErr(res, status, message, { code }), true;
}

async function handle(req, res, pathname, method) {
  if (!String(pathname || '').startsWith(door.PREFIX)) return false;
  const verb = String(method || '').toUpperCase();

  // The dispatcher already counted the global limit; only the door's own one here.
  if (checkLimit(req, res, 'phoebeDoor')) return true;

  if (!String(process.env.PHOEBE_DOOR_TOKEN || '').trim()) {
    return refuse(res, 503, 'Phoebe\'s door is closed: PHOEBE_DOOR_TOKEN is not set', 'DOOR_CLOSED', null, null, 'unknown');
  }
  if (!hasDoorToken(req)) return refuse(res, 401, 'Not authenticated', 'AUTH_REQUIRED', null, null, 'unknown');

  const userId = String(process.env.PHOEBE_DOOR_USER_ID || '').trim();
  if (!userId) {
    return refuse(res, 503, 'Phoebe\'s door has no one to act as: PHOEBE_DOOR_USER_ID is not set', 'DOOR_NO_USER', null, null);
  }

  const hit = door.matchAbility(verb, pathname);
  if (!hit) return refuse(res, 404, `Phoebe's door has no ${verb} ${pathname}`, 'NOT_ON_THE_LIST', null, null);

  const { ability, params } = hit;
  const projectId = params[0] || null;
  if (!door.allowedAbilities().has(ability.id)) {
    return refuse(res, 403, `Phoebe may not ${ability.id} yet: it is not turned on in PHOEBE_DOOR_ALLOWED`, 'NOT_TURNED_ON', ability.id, projectId);
  }

  const projects = deps.projects();

  if (ability.id === 'projects.read') {
    const result = await projects.listProjectsForUser(userId);
    if (!result.ok) return refuse(res, result.status || 502, safeStoreMessage(result, 'Could not read the projects'), 'PROJECTS_UNREADABLE', ability.id, null);
    const data = (Array.isArray(result.data) ? result.data : []).map((p) => ({ id: p.id, name: p.name, domain: p.domain || '' }));
    await record(ability.id, null, 'allowed', `${data.length} project(s)`);
    return sendOk(res, 200, data), true;
  }

  if (ability.id === 'project.domain.set') {
    let body;
    try { body = await parseJsonBody(req); } catch { body = null; }
    if (!body || typeof body !== 'object' || typeof body.domain !== 'string' || !body.domain.trim()) {
      // "set" never means "clear": an empty domain would take a live site off its address.
      return refuse(res, 400, 'Send a JSON body like { "domain": "example.com" } with a domain in it. This ability sets a domain; it cannot clear one.', 'DOMAIN_REQUIRED', ability.id, projectId);
    }
    // Check the CLEANED value: "https://", "www.", "/x" and ":443" all clean to
    // "", which the store would save as a cleared domain.
    if (!projects.normalizeDomain(body.domain)) {
      return refuse(res, 400, 'That is not a domain: nothing is left once the scheme, "www.", path and port are removed. This ability sets a domain; it cannot clear one.', 'DOMAIN_REQUIRED', ability.id, projectId);
    }
    const result = await projects.updateProjectForUser(projectId, { domain: body.domain }, userId, { nameDomainHolder: true });
    if (!result.ok) return refuse(res, result.status || 502, safeStoreMessage(result), 'DOMAIN_NOT_SAVED', ability.id, projectId);
    const saved = { id: result.data.id, name: result.data.name, domain: result.data.domain || '' };
    await record(ability.id, projectId, 'allowed', `domain is now ${saved.domain || '(empty)'}`);
    return sendOk(res, 200, saved), true;
  }

  return refuse(res, 404, `Phoebe's door has no handler for ${ability.id}`, 'NOT_ON_THE_LIST', ability.id, projectId);
}

module.exports = { handle, manifest, hasDoorToken, deps };
