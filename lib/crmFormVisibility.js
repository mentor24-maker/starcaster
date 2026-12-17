'use strict';

const { isPlatformAdmin } = require('./platformRole');

/**
 * May this request see a form's PRIVATE details (the team's alert addresses,
 * the alert subject, the confirmation email text, the internal list id)?
 *
 * Only a caller who belongs to the project that owns the form, or a platform
 * owner/admin. Being signed in is not enough: a published page shows its
 * form's id to every visitor, so any account at all can ask for any form.
 * Everyone else gets the trimmed public view a visitor gets.
 */
function mayReadFullForm(req, form) {
  if (!req?.authUser) return false;
  if (isPlatformAdmin(req)) return true;
  const owner = String(form?.projectId || form?.project_id || '').trim();
  if (!owner) return false;
  const ctx = req.projectContext || {};
  const ids = new Set();
  if (ctx.project?.id) ids.add(String(ctx.project.id).trim());
  if (Array.isArray(ctx.projects)) {
    for (const p of ctx.projects) if (p?.id) ids.add(String(p.id).trim());
  }
  return ids.has(owner);
}

module.exports = { mayReadFullForm };
