'use strict';

/**
 * Project Settings › Redirects: a project's "old address -> new page" pairs
 * (SC-957). The serving side is lib/siteRedirectsStore.js `resolveRedirect`,
 * called from server.js; this is the editor's API.
 *
 *   GET    /api/projects/:id/redirects         list { redirects, canEdit }
 *   POST   /api/projects/:id/redirects         add { from, to }
 *   PATCH  /api/projects/:id/redirects/:rid    change { from?, to? }
 *   DELETE /api/projects/:id/redirects/:rid    delete
 *
 * Behind the normal login. The caller must belong to project :id (read from
 * their own project list, like routes/inboundEmailSettings.js) and every
 * store call passes :id, so another project's redirect id answers 404. Only an
 * owner or admin may write. Registered ahead of `projects`, which answers 404
 * to any /api/projects path it does not know.
 *
 * Refusals (validatePair) name the value and the cause. A destination that
 * looks like a blog post slug is a WARNING returned with the saved row.
 */

const { sendOk, sendErr, parseJsonBody, normalizeApiPathname } = require('./http');

const EDIT_ROLES = Object.freeze(['owner', 'admin']);

function safeText(value) {
  return String(value || '').trim();
}

function createHandler(deps = {}) {
  const listProjectsForUser = deps.listProjectsForUser || require('../lib/projectsStore').listProjectsForUser;
  const store = deps.store || require('../lib/siteRedirectsStore');

  function sendStoreErr(res, result, fallback) {
    const extra = result?.code ? { code: result.code } : undefined;
    return sendErr(res, result?.status || 500, result?.error || fallback, extra), true;
  }

  async function summary(res, project, canEdit, extra = {}) {
    const rows = await store.listRedirects(5000, project.id);
    if (!rows.ok) return sendStoreErr(res, rows, 'Could not read this project\'s redirects');
    const payload = { redirects: rows.data.map(store.rowToModel), canEdit, ...extra };
    return sendOk(res, 200, payload, payload), true;
  }

  return async function handle(req, res, pathname, method) {
    const path = normalizeApiPathname(pathname);
    const match = path.match(/^\/api\/projects\/([^/]+)\/redirects(?:\/([^/]+))?\/?$/);
    if (!match) return false;
    const projectId = decodeURIComponent(match[1]);
    const redirectId = match[2] ? decodeURIComponent(match[2]) : '';
    const verb = String(method || '').toUpperCase();

    const userId = safeText(req?.authUser?.id);
    if (!userId) return sendErr(res, 401, 'Not authenticated', { code: 'AUTH_REQUIRED' }), true;
    const projects = await listProjectsForUser(userId);
    if (!projects.ok) return sendStoreErr(res, projects, 'Could not read your projects');
    const project = (Array.isArray(projects.data) ? projects.data : []).find((p) => safeText(p?.id) === projectId);
    if (!project) return sendErr(res, 403, 'Project not found or access denied', { code: 'FORBIDDEN' }), true;
    const canEdit = EDIT_ROLES.includes(safeText(project?.membership?.role));

    const allowed = redirectId ? ['PATCH', 'DELETE'] : ['GET', 'POST'];
    if (!allowed.includes(verb)) {
      return sendErr(res, 405, `Only ${allowed.join(' or ')} is accepted here`, { code: 'METHOD_NOT_ALLOWED' }), true;
    }
    if (verb === 'GET') {
      // What the editor's destination picker offers, and the address its
      // "Test" link opens. A failed read leaves a list empty rather than
      // failing the screen: a destination can always be typed.
      const pageRes = await store.listPageSlugs(project.id);
      const postRes = await store.listPostSlugs(project.id);
      const destinations = {
        pages: pageRes.ok ? [...pageRes.data].sort() : [],
        posts: postRes.ok ? [...postRes.data].sort() : [],
        readFailed: !pageRes.ok || !postRes.ok,
      };
      return summary(res, project, canEdit, { destinations, domain: safeText(project.domain) });
    }
    if (!canEdit) {
      return sendErr(res, 403, 'Only a project owner or admin can change this project\'s redirects', { code: 'FORBIDDEN' }), true;
    }

    if (verb === 'DELETE') {
      const gone = await store.deleteRedirect(redirectId, project.id);
      if (!gone.ok) return sendStoreErr(res, gone, 'Could not delete the redirect');
      return summary(res, project, canEdit);
    }

    const body = (await parseJsonBody(req)) || {};
    let current = null;
    if (verb === 'PATCH') {
      const found = await store.getRedirect(redirectId, project.id);
      if (!found.ok) return sendStoreErr(res, found, 'Could not read the redirect');
      if (!found.data) return sendErr(res, 404, 'That redirect is not one of this project\'s', { code: 'NOT_FOUND' }), true;
      current = found.data;
      if (body.from === undefined && body.to === undefined) {
        return sendErr(res, 400, 'Nothing to change: send from or to', { code: 'VALIDATION_ERROR' }), true;
      }
    }

    const pair = {
      from: body.from !== undefined ? body.from : current?.from_path,
      to: body.to !== undefined ? body.to : current?.to_path,
    };
    const pages = await store.listPageSlugs(project.id);
    if (!pages.ok) return sendStoreErr(res, pages, 'Could not check this project\'s pages');
    const checked = store.validatePair(pair, { pageSlugs: pages.data });
    if (!checked.ok) return sendErr(res, 400, checked.error, { code: 'VALIDATION_ERROR' }), true;

    // A duplicate old address is refused here with its own words; the unique
    // index is the backstop for two saves racing.
    const existing = await store.listRedirects(5000, project.id);
    if (!existing.ok) return sendStoreErr(res, existing, 'Could not read this project\'s redirects');
    const clash = existing.data.find((r) => r.from_path === checked.from && r.id !== redirectId);
    if (clash) {
      return sendErr(res, 409, `${checked.from} already redirects to ${clash.to_path}. Change that one instead.`, { code: 'DUPLICATE' }), true;
    }

    let warnings = [];
    // The post lookup is a paged read, so it runs only when the destination
    // could be a post's slug.
    if (store.postCandidateSlug(checked.to, pages.data)) {
      const posts = await store.listPostSlugs(project.id);
      if (posts.ok) warnings = store.destinationWarnings(checked.to, { pageSlugs: pages.data, postSlugs: posts.data });
    }

    const saved = verb === 'POST'
      ? await store.addRedirect({ from: checked.from, to: checked.to }, { projectId: project.id, userId })
      : await store.updateRedirect(redirectId, { from: checked.from, to: checked.to }, project.id);
    if (!saved.ok) return sendStoreErr(res, saved, 'Could not save the redirect');
    return summary(res, project, canEdit, { saved: store.rowToModel(saved.data), warnings });
  };
}

const manifest = {
  id: 'project-redirects',
  label: 'Project redirects (old addresses)',
  prefixes: ['/api/projects'],
};

module.exports = { handle: createHandler(), createHandler, manifest };
