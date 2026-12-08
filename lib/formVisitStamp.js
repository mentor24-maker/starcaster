'use strict';

/**
 * lib/formVisitStamp.js — the "page-visit stamp" for public forms (SC-964).
 *
 * A form on a live page asks for a stamp when it appears: the time, signed so
 * only this server can have made it. POST /api/crm/contact-submit checks it.
 * A script posting straight to the address has none; one that fetched a stamp
 * and posted at once is faster than a person.
 *
 * A MISSING stamp is not refused (rollout rule): embed snippets already pasted
 * onto outside sites never send one.
 */

const crypto = require('crypto');
const { stateSigningSecret } = require('./metaOAuthState');

const MIN_AGE_MS = 3 * 1000;
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

// No new secret to set. The database key comes first because it is always
// present wherever the app runs; metaOAuthState's chain ends in a fixed
// development value that anyone reading this public repository could use.
function signature(issued) {
  const secret = String(process.env.SUPABASE_SERVICE_KEY || '').trim() || stateSigningSecret();
  // The prefix keeps a signature made here from being valid anywhere else.
  return crypto.createHmac('sha256', secret).update(`form-visit-stamp:${issued}`).digest('base64url');
}

function makeFormVisitStamp(now = Date.now()) {
  const issued = String(Math.floor(now));
  return `${issued}.${signature(issued)}`;
}

/** 'missing' | 'ok' | 'forged' | 'too-fast' | 'expired' */
function checkFormVisitStamp(stamp, now = Date.now()) {
  if (stamp === undefined || stamp === null || stamp === '') return 'missing';
  if (typeof stamp !== 'string') return 'forged';
  const match = /^(\d{1,16})\.([A-Za-z0-9_-]+)$/.exec(stamp);
  if (!match) return 'forged';
  const given = Buffer.from(match[2]);
  const expected = Buffer.from(signature(match[1]));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return 'forged';
  const age = now - Number(match[1]);
  if (age < MIN_AGE_MS) return 'too-fast';
  if (age > MAX_AGE_MS) return 'expired';
  return 'ok';
}

module.exports = { makeFormVisitStamp, checkFormVisitStamp, MIN_AGE_MS, MAX_AGE_MS };
