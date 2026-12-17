'use strict';

const {
  parseJsonBody,
  sendOk,
  sendErr,
  sendAuthCheckUnavailable,
  normalizeEmail,
  parseCookies,
} = require('./http');

const {
  createUser,
  authenticateUser,
  createSession,
  deleteSession,
  getUserFromSessionToken,
  AuthCheckUnavailableError
} = require('../lib/authStore');
const { createPasswordResetCode, consumePasswordResetCode } = require('../lib/authPasswordReset');
const { checkEndpointLimit, clientIp } = require('../lib/rateLimiter');
const loginGuard = require('../lib/authLoginGuard');

const { sendEmail } = require('../lib/mailer');
const { linkAuthUserByEmail } = require('../lib/authPersonLink');
const {
  getInvitationByToken,
  acceptInvitation,
  isReady: invitationsReady,
} = require('../lib/appInvitationsStore');
const { addMemberToProject } = require('../lib/projectsStore');

const SESSION_COOKIE_NAME = 'app_session';

// Shown whether or not the address has an account, so the public
// forgot-password endpoint cannot be used to find out which addresses do.
const RESET_SENT_MESSAGE = 'If that email has a StarCaster account, a 6-digit reset code is on its way. It expires in 15 minutes.';
const SESSION_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

/**
 * Is sign-up invitation-only?
 *
 * Default: yes IF the invitations table exists, no if it does not. Applying
 * docs/SQL/app_invitations_setup.sql is therefore the switch — there is no
 * window where the gate is on but nobody can be invited, and no second step
 * to remember. Existing users are unaffected either way: they sign in, they
 * do not register.
 *
 * REGISTRATION_INVITE_ONLY overrides it in both directions, and 'false' is
 * the way back out if invitation email ever stops working. Vercel bakes env
 * vars in at build time, so changing it needs a redeploy (landmine 10).
 */
async function isRegistrationInviteOnly() {
  const override = String(process.env.REGISTRATION_INVITE_ONLY || '').trim().toLowerCase();
  if (override === 'false' || override === '0' || override === 'off') return false;
  if (override === 'true' || override === '1' || override === 'on') return true;

  // Only a confirmed "the invitations table does not exist" means open. A read
  // that failed or timed out says nothing about the table, so it is `null`
  // (could not check) and callers treat it as closed.
  const ready = await invitationsReady();
  if (!ready.ok) return null;
  return Boolean(ready.ready);
}

function isSecureRequest(req) {
  const host = String(req.headers.host || '');
  if (host.includes('localhost') || host.includes('127.0.0.1')) return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (proto.includes('https')) return true;
  return process.env.NODE_ENV === 'production';
}

function readSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const rawCookie = String(cookies[SESSION_COOKIE_NAME] || '').trim();
  if (rawCookie) {
    try {
      return decodeURIComponent(rawCookie).trim() || rawCookie;
    } catch {
      return rawCookie;
    }
  }

  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return '';
}

function buildSessionCookieHeader(token, req, { clear = false } = {}) {
  const secure = isSecureRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(String(token || ''))}`,
    'Path=/',
    'HttpOnly',
  ];
  if (clear) {
    parts.push('Max-Age=0');
  } else {
    parts.push(`Max-Age=${SESSION_MAX_AGE_SECONDS}`);
    parts.push(`Expires=${new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toUTCString()}`);
  }
  // Secure only on HTTPS (SameSite=Lax always, SC-1075); http://localhost must omit Secure or browsers drop the cookie.
  if (secure) {
    parts.push('SameSite=Lax', 'Secure');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function setSessionCookie(res, token, req) {
  res.setHeader('Set-Cookie', buildSessionCookieHeader(token, req));
}

function clearSessionCookie(res, req) {
  res.setHeader('Set-Cookie', buildSessionCookieHeader('', req, { clear: true }));
}

async function handle(req, res, pathname, method) {
  if (!pathname.startsWith('/api/auth')) return false;

  if (pathname === '/api/auth/me' && method === 'GET') {
    const token = readSessionToken(req);
    let user;
    try {
      user = await getUserFromSessionToken(token);
    } catch (error) {
      if (!(error instanceof AuthCheckUnavailableError)) throw error;
      return sendAuthCheckUnavailable(res), true;
    }
    if (!user) return sendErr(res, 401, 'Not authenticated', { code: 'AUTH_REQUIRED' }), true;
    return sendOk(res, 200, { user }, { user }), true;
  }

  // Lets the sign-in screen know whether to offer a "create account" form at
  // all. Public by necessity — nobody is signed in when they read it — and it
  // reveals only whether sign-up is open, which the form's presence shows
  // anyway.
  if (pathname === '/api/auth/registration-mode' && method === 'GET') {
    const mode = await isRegistrationInviteOnly();
    // "Could not check" reads as closed, so the form is not offered.
    const inviteOnly = mode !== false;
    return sendOk(res, 200, { inviteOnly }, { inviteOnly }), true;
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');
    const inviteToken = String(body.inviteToken || body.invite_token || '').trim();

    const inviteOnly = await isRegistrationInviteOnly();
    let invitation = null;

    if (inviteOnly === null) {
      return sendErr(
        res,
        503,
        'Sign-up could not be checked just now. Please try again in a moment.',
        { code: 'REGISTRATION_CHECK_UNAVAILABLE' }
      ), true;
    }

    if (inviteOnly) {
      if (!inviteToken) {
        return sendErr(
          res,
          403,
          'StarCaster accounts are by invitation only. Ask your administrator to send you an invitation.',
          { code: 'INVITE_REQUIRED' }
        ), true;
      }

      const lookup = await getInvitationByToken(inviteToken);
      if (!lookup.ok) return sendErr(res, lookup.status || 403, lookup.error, { code: 'INVITE_INVALID' }), true;
      invitation = lookup.data;

      // The invitation names the mailbox it was sent to. Without this check a
      // forwarded or leaked link would let anyone register under any address,
      // which would make the whole gate decorative.
      if (invitation.email !== email) {
        return sendErr(
          res,
          403,
          `This invitation was sent to ${invitation.email}. Sign up with that address, or ask for a new invitation.`,
          { code: 'INVITE_EMAIL_MISMATCH' }
        ), true;
      }
    }

    const created = await createUser({ name, email, password });
    if (!created.ok) return sendErr(res, created.status || 400, created.error || 'Unable to register', { code: 'REGISTER_FAILED' }), true;

    await linkAuthUserByEmail(created.data.id, email);

    if (invitation) {
      // Redeeming is conditional on the row still being pending, so a link
      // cannot be spent twice. Two racing sign-ups are not really possible
      // anyway — both would have to use the same email, and the second is
      // already rejected as a duplicate account.
      const redeemed = await acceptInvitation(invitation.id, created.data.id);
      if (!redeemed.ok) {
        return sendErr(res, redeemed.status || 409, redeemed.error, { code: 'INVITE_ALREADY_USED' }), true;
      }
      if (invitation.projectId) {
        const granted = await addMemberToProject(invitation.projectId, created.data.id, invitation.projectRole || 'member');
        if (!granted?.ok) {
          // Non-fatal: the account is real and they can still sign in. But it
          // must not be silent — this is the difference between landing in a
          // workspace and landing on the "no workspace" page.
          console.error(
            `[auth] invitation ${invitation.id} accepted but membership of ${invitation.projectId} was not granted:`,
            granted?.error || 'unknown error'
          );
        }
      }
    }

    const session = await createSession(created.data.id);
    if (!session.ok) return sendErr(res, session.status || 500, session.error || 'Unable to create session', { code: 'SESSION_FAILED' }), true;

    setSessionCookie(res, session.data.token, req);
    const payload = {
      user: created.data,
      sessionToken: session.data.token,
      projectId: invitation?.projectId || '',
    };
    return sendOk(res, 201, payload, payload), true;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await parseJsonBody(req);
    const email = normalizeEmail(body.email);
    const password = String(body.password || '');

    const attempt = { surface: 'auth.login', email, address: clientIp(req) };
    const begun = await loginGuard.beginAttempt(attempt);
    if (begun.locked) {
      if (begun.firstRefusal) await loginGuard.recordFailure({ ...attempt, locked: true });
      return sendErr(res, 429, loginGuard.LOCKED_MESSAGE, { code: 'LOGIN_LOCKED' }), true;
    }

    const matched = await authenticateUser({ email, password });
    if (!matched.ok) {
      if (matched.status === 401) await loginGuard.recordFailure(attempt);
      else await loginGuard.refundAttempt(attempt, begun); // a lookup problem is not a wrong password
      return sendErr(res, matched.status || 401, matched.error || 'Invalid login', { code: 'LOGIN_FAILED' }), true;
    }
    await loginGuard.recordSuccess(attempt, begun);

    const session = await createSession(matched.data.id);
    if (!session.ok) return sendErr(res, session.status || 500, session.error || 'Unable to create session', { code: 'SESSION_FAILED' }), true;

    setSessionCookie(res, session.data.token, req);
    return sendOk(
      res,
      200,
      { user: matched.data, sessionToken: session.data.token },
      { user: matched.data, sessionToken: session.data.token }
    ), true;
  }

  // POST /api/auth/forgot-password — PUBLIC (no sign-in).
  // One answer for every address, so it cannot be used to learn who has an
  // account or who is in a client's contacts; and a limit of its own, so it
  // cannot be used to bury an inbox (SC-1054). The code itself is issued,
  // counted and checked by lib/authPasswordReset.js.
  if (pathname === '/api/auth/forgot-password' && method === 'POST') {
    if (checkEndpointLimit(req, res, 'auth.passwordReset')) return true;

    const body = await parseJsonBody(req);
    const email = normalizeEmail(body.email);
    if (!email) return sendErr(res, 400, 'Email is required', { code: 'VALIDATION_ERROR' }), true;

    const issued = await createPasswordResetCode({ email });
    if (!issued.ok) {
      return sendErr(res, issued.status || 500, issued.error || 'Unable to start password reset', { code: 'RESET_UNAVAILABLE' }), true;
    }

    // No such account, or this address has had its share of codes for now.
    // Say exactly what the real path says, and send nothing.
    if (!issued.data) {
      return sendOk(res, 200, { emailSent: true }, { message: RESET_SENT_MESSAGE }), true;
    }

    const { code, ttlMinutes } = issued.data;
    const mail = await sendEmail({
      to: email,
      subject: 'Your StarCaster password reset code',
      text: `A password reset was requested for your StarCaster account.\n\n`
        + `Your code is ${code}\n\n`
        + `It expires in ${ttlMinutes} minutes and can be used once. `
        + `If you did not request this, you can ignore this email — your password has not changed.`,
      html: `
        <div style="font-family: Arial, Helvetica, sans-serif; padding: 24px; color: #18324a;">
          <h2 style="margin: 0 0 12px;">Password reset</h2>
          <p style="margin: 0 0 16px;">A password reset was requested for your StarCaster account.</p>
          <div style="margin: 24px 0; padding: 20px; background: #f3f6f9; border-radius: 8px; text-align: center;">
            <div style="font-size: 34px; letter-spacing: 6px; font-weight: 700;">${code}</div>
          </div>
          <p style="margin: 0 0 8px;">This code expires in ${ttlMinutes} minutes and can be used once.</p>
          <p style="margin: 0; color: #587592; font-size: 13px;">If you did not request this, you can ignore this email — your password has not changed.</p>
        </div>
      `,
    });

    // A delivery failure IS reported, as it is for client site admins
    // (routes/projectAdmin.js): a screen that says "sent" over a failed send
    // leaves a locked-out user waiting for nothing.
    if (!mail.ok) return sendErr(res, mail.status || 500, mail.error || 'Unable to send the reset email', { code: 'EMAIL_FAILED' }), true;

    return sendOk(res, 200, { emailSent: true }, { message: RESET_SENT_MESSAGE }), true;
  }

  // POST /api/auth/confirm-reset — PUBLIC (no sign-in). Holding the emailed
  // code is the authentication, so every refusal reads the same.
  if (pathname === '/api/auth/confirm-reset' && method === 'POST') {
    if (checkEndpointLimit(req, res, 'auth.passwordReset')) return true;

    const body = await parseJsonBody(req);
    const result = await consumePasswordResetCode({
      email: normalizeEmail(body.email),
      code: String(body.code || '').trim(),
      newPassword: String(body.new_password || ''),
    });
    if (!result.ok) {
      const code = result.status === 503 ? 'RESET_UNAVAILABLE' : 'RESET_INVALID';
      return sendErr(res, result.status || 400, result.error || 'Unable to reset password', { code }), true;
    }
    if (!result.data.sessionsCleared) {
      console.warn('[auth] password was reset but older sign-ins could not be cleared');
    }

    return sendOk(res, 200, { success: true }, { message: 'Password updated. You can now sign in.' }), true;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const token = readSessionToken(req);
    if (token) await deleteSession(token);
    clearSessionCookie(res, req);
    return sendOk(res, 200, { loggedOut: true }, { loggedOut: true }), true;
  }

  return sendErr(res, 404, `Auth route not found: ${method} ${pathname}`, { code: 'NOT_FOUND' }), true;
}

module.exports = {
  handle,
  manifest: {
    id: 'auth',
    label: 'Authentication',
    prefixes: ['/api/auth'],
  },
  readSessionToken,
};
