'use strict';

/**
 * Ties a provider sign-in to the browser that started it.
 *
 * The signed state says WHICH project asked for a connection, not whose browser
 * is answering. Without this, a sign-in link copied out of one client's screen
 * and opened by somebody else would file that somebody's account under the
 * first client's project. So starting a sign-in also drops a short-lived cookie
 * holding the state's nonce, and the return refuses unless the same cookie
 * comes back with it.
 *
 * EVERY start is bound, whatever address it came from. The web address a start
 * arrived at is signed into the state (`bound`). A cookie is only sent back to
 * the address that set it, and the provider returns to the app's one address,
 * so when the two differ (a client's own site, a preview address) the return
 * bounces the browser to the starting address first, and the cookie is checked
 * THERE before any code is exchanged. The address is signed, so it cannot be
 * swapped on a link, and it is only followed when it belongs to the same
 * project (or is one of the platform's own addresses).
 */

const { oauthCallbackOrigin } = require('./connections/contract');
const { verifyOAuthState } = require('./metaOAuthState');

const BAD = 'This sign-in was not started in this browser, so nothing was saved. Please press Connect again, in the browser you are signed in to Starcaster with.';
const COOKIE_NAME = 'sc_oauth_bind';
const MAX_AGE_SECONDS = 15 * 60;

function safeText(value) {
  return String(value || '').trim();
}

function requestHost(req) {
  const forwarded = safeText(req?.headers?.['x-forwarded-host']).split(',')[0].trim();
  return (forwarded || safeText(req?.headers?.host)).toLowerCase();
}

/** The address a sign-in is starting on: it goes into the signed state. */
function startHost(req) {
  return requestHost(req);
}

function readCookie(req, name) {
  const header = safeText(req?.headers?.cookie);
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

/** After an adapter built an authorize link: set the cookie for its state. */
function issueBinding(req, res, authorizeUrl) {
  let state = '';
  try { state = new URL(authorizeUrl).searchParams.get('state') || ''; } catch { return false; }
  const verified = verifyOAuthState(state);
  if (!verified.ok || !verified.data.bound || !verified.data.nonce) return false;
  const secure = /^https:/i.test(oauthCallbackOrigin().origin) ? '; Secure' : '';
  const previous = res.getHeader ? res.getHeader('Set-Cookie') : undefined;
  const cookie = `${COOKIE_NAME}=${verified.data.nonce}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_SECONDS}${secure}`;
  res.setHeader('Set-Cookie', previous ? [].concat(previous, cookie) : cookie);
  return true;
}

/** At the return: does this browser hold the cookie its state requires? */
function checkBinding(req, stateData) {
  if (!stateData?.bound) return { ok: true };
  if (requestHost(req) !== safeText(stateData.bound).toLowerCase()) return { ok: false, error: BAD };
  const held = readCookie(req, COOKIE_NAME);
  if (held && stateData.nonce && held === stateData.nonce) return { ok: true };
  return { ok: false, error: BAD };
}

/**
 * At the return: when the state was started on another address than this one,
 * where the browser must be sent to be checked ('' = nowhere, check here).
 * Only the app's own return address bounces; the target is checked by the
 * caller with `bounceAllowed`.
 */
function bounceHost(req, stateData) {
  const started = safeText(stateData?.bound).toLowerCase();
  if (!started) return '';
  const here = requestHost(req);
  if (here === started) return '';
  try {
    if (new URL(oauthCallbackOrigin().origin).host.toLowerCase() !== here) return '';
  } catch { return ''; }
  return started;
}

/** May the browser be sent to `host`? Platform addresses, or this project's own. */
async function bounceAllowed(host, projectId) {
  const { isSystemHost, normalizePublicSiteHost } = require('./publicSiteHosts');
  if (isSystemHost(host)) return true;
  try {
    const { findProjectByDomain } = require('./projectsStore');
    const found = await findProjectByDomain(normalizePublicSiteHost(host));
    return Boolean(found.ok && found.data && String(found.data.id) === String(projectId));
  } catch { return false; }
}

/** The address to send the browser on to, same path and query, on the starting host. */
function bounceUrl(req, host) {
  const local = /^(localhost|127\.0\.0\.1|.*\.local)(:\d+)?$/.test(host);
  return `${local ? 'http' : 'https'}://${host}${req.url || ''}`;
}

module.exports = { COOKIE_NAME, startHost, issueBinding, checkBinding, bounceHost, bounceAllowed, bounceUrl };
