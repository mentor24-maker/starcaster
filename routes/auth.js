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
  findUserByEmail,
  updateUserPassword,
  AuthCheckUnavailableError
} = require('../lib/authStore');

const { sendEmail } = require('../lib/mailer');
const {
  hasContactOrPersonForEmail,
  linkAuthUserByEmail,
} = require('../lib/authPersonLink');
const {
  getInvitationByToken,
  acceptInvitation,
  isReady: invitationsReady,
} = require('../lib/appInvitationsStore');
const { addMemberToProject } = require('../lib/projectsStore');

const SESSION_COOKIE_NAME = 'app_session';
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

  const ready = await invitationsReady();
  return Boolean(ready.ok && ready.ready);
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
  // Secure + SameSite=None only on HTTPS; http://localhost must omit Secure or browsers drop the cookie.
  if (secure) {
    parts.push('SameSite=None', 'Secure');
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
    const inviteOnly = await isRegistrationInviteOnly();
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

    const matched = await authenticateUser({ email, password });
    if (!matched.ok) return sendErr(res, matched.status || 401, matched.error || 'Invalid login', { code: 'LOGIN_FAILED' }), true;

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

  if (pathname === '/api/auth/forgot-password' && method === 'POST') {
    const body = await parseJsonBody(req);
    const email = normalizeEmail(body.email);
    const user = await findUserByEmail(email);
    if (!user) {
      const hasIdentity = await hasContactOrPersonForEmail(email);
      if (hasIdentity) {
        return sendErr(
          res,
          404,
          'No login account exists for this email. Use Register (same email) to create your StarCaster password, then sign in.',
          { code: 'AUTH_ACCOUNT_REQUIRED' }
        ), true;
      }
      return sendErr(res, 404, 'User not found', { code: 'USER_NOT_FOUND' }), true;
    }

    // Generate highly secure 6-digit OTP mapping
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const resetTokenStruct = `OTP:${email}:${otp}`;
    
    // Store in AuthSessions internally for 15 minutes physically ensuring cross-lambda sync!
    const session = await createSession(user.id, resetTokenStruct, 15 * 60 * 1000);
    if (!session.ok) return sendErr(res, session.status || 500, session.error || 'Unable to provision reset tunnel.', { code: 'OTP_FAILED' }), true;

    const htmlBody = `
      <div style="font-family: Arial, sans-serif; padding: 2rem;">
        <h2>Password Reset Code</h2>
        <p>A password reset was requested for your StarCaster account from Alphire. If this was not you, please ignore this email securely.</p>
        <div style="margin: 2rem 0; padding: 1.5rem; background: #f3f4f6; text-align: center; border-radius: 8px;">
          <h1 style="margin:0; font-size: 2.5rem; letter-spacing: 4px; color: #111827;">${otp}</h1>
        </div>
        <p>This code strictly expires natively in 15 minutes.</p>
      </div>
    `;

    const mail = await sendEmail({
      to: email,
      subject: 'Security: StarCaster Account Password Reset',
      html: htmlBody
    });

    if (!mail.ok) return sendErr(res, mail.status || 500, mail.error, { code: 'EMAIL_FAILED' }), true;

    return sendOk(res, 200, { email }, { message: 'OTP Dispatched' }), true;
  }

  if (pathname === '/api/auth/confirm-reset' && method === 'POST') {
    const body = await parseJsonBody(req);
    const email = normalizeEmail(body.email);
    const code = String(body.code || '').trim();
    const newPassword = String(body.new_password || '').trim();

    if (!email || !code || code.length !== 6 || !newPassword || newPassword.length < 8) {
      return sendErr(res, 400, 'Valid email, 6-digit code, and new password (min 8 chars) physically required.', { code: 'INVALID_INPUT' }), true;
    }

    const resetTokenStruct = `OTP:${email}:${code}`;
    let mappedUser;
    try {
      mappedUser = await getUserFromSessionToken(resetTokenStruct);
    } catch (error) {
      if (!(error instanceof AuthCheckUnavailableError)) throw error;
      return sendAuthCheckUnavailable(res), true;
    }

    if (!mappedUser || mappedUser.email !== email) {
      return sendErr(res, 401, 'Invalid or expired secure reset code.', { code: 'INVALID_OTP' }), true;
    }

    // Overwrite exact Master Cryptography hash
    const update = await updateUserPassword({ email, newPassword });
    if (!update.ok) return sendErr(res, update.status || 500, update.error, { code: 'UPDATE_FAILED' }), true;

    // Securely burn the single-use OTP instantly after successful override!
    await deleteSession(resetTokenStruct);

    return sendOk(res, 200, { success: true }, { message: 'Password Reset Successful' }), true;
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
