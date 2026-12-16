'use strict';

/**
 * Is this request from a PLATFORM owner or admin?
 *
 * A StarCaster sign-in carries a role: `owner`, `admin`, or the default
 * `user` every invited member gets (lib/authStore.js). A client's own site
 * admin session also arrives with a role — often "admin" — but marked
 * `isProjectAdmin`: it runs one client's site, never the platform, so it is
 * refused here whatever its role says.
 *
 * One definition, because a route that forgets this check hands platform-wide
 * powers to every invited member: Settings › APIs had none at all until
 * SC-1055, including the route that returns a secret key in plain text.
 */
function isPlatformAdmin(req) {
  const user = req?.authUser;
  if (!user || user.isProjectAdmin) return false;
  const role = String(user.role || '').trim().toLowerCase();
  return role === 'owner' || role === 'admin';
}

module.exports = { isPlatformAdmin };
