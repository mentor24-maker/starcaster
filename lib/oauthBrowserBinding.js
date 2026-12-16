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
 * A start made from a different web address than the one the provider returns
 * to (a client's own site) cannot set a cookie the return would see, so such a
 * state is left unbound and the return behaves as before for it. Whether a
 * state is bound is itself a signed claim in the state, so it cannot be
 * stripped off a link to dodge the check.
 */

const { oauthCallbackOrigin } = require('./connections/contract');
const { verifyOAuthState } = require('./metaOAuthState');

const COOKIE_NAME = 'sc_oauth_bind';
const MAX_AGE_SECONDS = 15 * 60;

function safeText(value) {
  return String(value || '').trim();
}

function requestHost(req) {
  const forwarded = safeText(req?.headers?.['x-forwarded-host']).split(',')[0].trim();
  return (forwarded || safeText(req?.headers?.host)).toLowerCase();
}

/** True when a cookie set on this request will be sent back to the return address. */
function canBindRequest(req) {
  try {
    return new URL(oauthCallbackOrigin().origin).host.toLowerCase() === requestHost(req);
  } catch {
    return false;
  }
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
  const held = readCookie(req, COOKIE_NAME);
  if (held && stateData.nonce && held === stateData.nonce) return { ok: true };
  return {
    ok: false,
    error: 'This sign-in was not started in this browser, so nothing was saved. Please press Connect again, in the browser you are signed in to Starcaster with.',
  };
}

module.exports = { COOKIE_NAME, canBindRequest, issueBinding, checkBinding };
