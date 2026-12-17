'use strict';

/**
 * Who may start Site Import, run the Theme Wizard, or export a site (SC-1104).
 *
 * Before this, those routes only checked "signed in, has a project", so any
 * invited member could queue a crawl on the Mac Mini or spend AI tokens.
 * One place for the two questions, built on the one shared platform check.
 */

const { isPlatformAdmin } = require('./platformRole');
const { listProjectsForUser } = require('./projectsStore');

/** Platform owner or admin only. */
function mayRunPlatformTools(req) {
  return isPlatformAdmin(req);
}

/** Platform owner/admin, or an owner/admin of this project. */
async function mayExportProject(req, projectId) {
  if (isPlatformAdmin(req)) return { ok: true };
  const user = req && req.authUser;
  const userId = user && !user.isProjectAdmin ? String(user.id || user.userId || '') : '';
  if (!userId || !projectId) return { ok: false };
  const listed = await listProjectsForUser(userId);
  if (!listed.ok) return { ok: false, unreadable: true };
  const mine = (Array.isArray(listed.data) ? listed.data : []).find((p) => String(p && p.id) === String(projectId));
  const role = String((mine && mine.membership && mine.membership.role) || '').trim().toLowerCase();
  return { ok: role === 'owner' || role === 'admin' };
}

module.exports = { mayRunPlatformTools, mayExportProject };
