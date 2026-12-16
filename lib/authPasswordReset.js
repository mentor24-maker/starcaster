'use strict';

/**
 * StarCaster password reset — emailed one-time code (SC-1054).
 *
 * The same design as lib/projectAdminPasswordReset.js, for StarCaster's own
 * sign-in. Codes live in their own table and NEVER in app_auth_sessions: a
 * row there is a sign-in, so a code parked there is one too.
 *
 *   - stored hashed, from a cryptographic random source
 *   - one live code per account: asking again retires the one before
 *   - 5 wrong guesses and the code is dead, wherever the guesses come from
 *   - only so many codes per account per hour and per day, counted in the
 *     database, so it holds across server copies and caps both guessing and
 *     the number of emails one address can be sent
 *   - every refusal reads the same, so the answers cannot be used to learn
 *     which addresses have an account
 *
 * Requires docs/SQL/app_auth_password_resets.sql. Until that table exists
 * both steps refuse (503): nobody can reset, and nothing is pretended.
 */

const crypto = require('crypto');
const { sbQuery, isConfigured: isSupabaseConfigured } = require('./supabase');
const {
  hashPassword,
  verifyPassword,
  findUserByEmail,
  updateUserPassword,
  deleteSessionsForUser,
} = require('./authStore');

const RESETS_TABLE = 'app_auth_password_resets';
const CODE_TTL_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 3;
const MAX_CODES_PER_DAY = 10;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const UNAVAILABLE = {
  ok: false,
  status: 503,
  error: 'Password reset is not available right now. Please try again later.',
};

function safeText(value) {
  return String(value || '').trim();
}

function normalizeEmail(value) {
  return safeText(value).toLowerCase();
}

/** Cryptographically uniform 6-digit code — Math.random() is not suitable here. */
function generateCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/**
 * Issue a reset code.
 *
 * `{ ok: true, data: { code, email, ttlMinutes } }` when a code was stored and
 * should be emailed. `{ ok: true, data: null }` when nothing should be sent:
 * no such account, or this address has had its share of codes for now. The
 * caller answers both the same way.
 *
 * The first database read is by EMAIL and happens before the account lookup,
 * so a missing table or a database that cannot answer fails the same way for
 * every address.
 */
async function createPasswordResetCode({ email: emailInput, now = Date.now() } = {}) {
  if (!isSupabaseConfigured()) return UNAVAILABLE;
  const email = normalizeEmail(emailInput);
  if (!email) return { ok: false, status: 400, error: 'Email is required' };

  const since = new Date(now - DAY_MS).toISOString();
  const recent = await sbQuery({
    method: 'GET',
    table: RESETS_TABLE,
    query: `select=id,created_at&email=eq.${encodeURIComponent(email)}`
      + `&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=${MAX_CODES_PER_DAY + 1}`,
  });
  if (!recent.ok) return UNAVAILABLE;
  const issued = Array.isArray(recent.data) ? recent.data : [];
  const inLastHour = issued.filter((row) => new Date(row.created_at).getTime() > now - HOUR_MS).length;
  const overBudget = issued.length >= MAX_CODES_PER_DAY || inLastHour >= MAX_CODES_PER_HOUR;

  const user = await findUserByEmail(email);
  if (!user || overBudget) return { ok: true, data: null };

  // Retire any code still outstanding so only the newest one works.
  const retired = await sbQuery({
    method: 'PATCH',
    table: RESETS_TABLE,
    query: `email=eq.${encodeURIComponent(email)}&used_at=is.null`,
    body: { used_at: new Date(now).toISOString() },
  });
  if (!retired.ok) return UNAVAILABLE;

  const code = generateCode();
  const row = {
    id: `pwreset_${now}_${crypto.randomBytes(4).toString('hex')}`,
    user_id: safeText(user.id),
    email,
    code_hash: hashPassword(code),
    attempts: 0,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + CODE_TTL_MS).toISOString(),
    used_at: null,
  };
  const inserted = await sbQuery({ method: 'POST', table: RESETS_TABLE, body: row });
  if (!inserted.ok) return UNAVAILABLE;

  return { ok: true, data: { code, email, ttlMinutes: CODE_TTL_MS / 60000 } };
}

/**
 * Check a code and set the new password. Wrong code, expired code, used code,
 * too many guesses and no such account all return the same refusal.
 */
async function consumePasswordResetCode({ email: emailInput, code: codeInput, newPassword, now = Date.now() } = {}) {
  if (!isSupabaseConfigured()) return UNAVAILABLE;
  const email = normalizeEmail(emailInput);
  const code = safeText(codeInput);
  const password = String(newPassword || '');
  if (!email || !/^\d{6}$/.test(code) || password.length < 8) {
    return { ok: false, status: 400, error: 'Enter your email, the 6-digit code and a new password of at least 8 characters.' };
  }

  const invalid = { ok: false, status: 400, error: 'That code is invalid or has expired. Request a new one.' };

  const found = await sbQuery({
    method: 'GET',
    table: RESETS_TABLE,
    query: `select=*&email=eq.${encodeURIComponent(email)}&used_at=is.null&order=created_at.desc&limit=1`,
  });
  if (!found.ok) return UNAVAILABLE;
  const row = Array.isArray(found.data) ? (found.data[0] || null) : null;
  if (!row) return invalid;
  if (new Date(row.expires_at).getTime() < now) return invalid;
  const attempts = Number(row.attempts || 0);
  if (attempts >= MAX_ATTEMPTS) return invalid;

  if (!verifyPassword(code, row.code_hash)) {
    // The guess is counted before the answer goes out. If it cannot be
    // counted, the code is not worth keeping alive: refuse without saying why.
    const counted = await sbQuery({
      method: 'PATCH',
      table: RESETS_TABLE,
      query: `id=eq.${encodeURIComponent(row.id)}`,
      body: { attempts: attempts + 1 },
    });
    if (!counted.ok) return UNAVAILABLE;
    return invalid;
  }

  // Spend the code BEFORE changing the password, so a code can never be used
  // twice even if the steps after this one fail.
  const spent = await sbQuery({
    method: 'PATCH',
    table: RESETS_TABLE,
    query: `id=eq.${encodeURIComponent(row.id)}`,
    body: { used_at: new Date(now).toISOString() },
  });
  if (!spent.ok) return UNAVAILABLE;

  const updated = await updateUserPassword({ email, newPassword: password });
  if (!updated.ok) {
    return { ok: false, status: updated.status || 500, error: updated.error || 'Unable to set the new password' };
  }

  // A password change must not leave old sign-ins working.
  const cleared = await deleteSessionsForUser(row.user_id);
  if (!cleared.ok) {
    return {
      ok: true,
      data: { email, sessionsCleared: false },
    };
  }
  return { ok: true, data: { email, sessionsCleared: true } };
}

module.exports = {
  createPasswordResetCode,
  consumePasswordResetCode,
  RESETS_TABLE,
  CODE_TTL_MS,
  MAX_ATTEMPTS,
  MAX_CODES_PER_HOUR,
  MAX_CODES_PER_DAY,
};
