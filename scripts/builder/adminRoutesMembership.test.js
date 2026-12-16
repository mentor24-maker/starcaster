'use strict';

/**
 * The site-admin routes only act on a project the caller belongs to, and only
 * a site admin (not an editor) manages admin logins (SC-1056). The projects
 * store is an in-memory stand-in that, like the real one, falls back to a
 * project the caller IS in when the one named is not theirs.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

const MEMBERSHIPS = { u_b: [{ id: 'proj_b', membership: { role: 'owner' } }], u_a: [{ id: 'proj_a', membership: { role: 'owner' } }], u_m: [{ id: 'proj_b', membership: { role: 'member' } }] };
let created;
let sbCalls;

stub('lib/projectsStore.js', {
  getPublicProjectById: async () => null,
  resolveCurrentProject: async ({ userId, requestedProjectId }) => {
    const projects = MEMBERSHIPS[userId] || [];
    const project = projects.find((p) => p.id === requestedProjectId) || projects[0] || null;
    return { ok: true, status: 200, data: { project, projects } };
  },
});
stub('lib/projectAdminStore.js', {
  createAdminUser: async (input) => { created.push(input); return { ok: true, data: { id: 'x', ...input } }; },
  authenticateAdminUser: async () => ({ ok: false }), createAdminSession: async () => ({ ok: false }),
  deleteAdminSession: async () => {}, getAdminSession: async () => null,
  listAdminUsers: async (projectId) => ({ ok: true, data: [{ projectId }] }),
  updateAdminUser: async () => ({ ok: true, data: {} }),
  deleteAdminUser: async () => ({ ok: true, data: {} }),
});
stub('lib/projectAdminPasswordReset.js', { createPasswordResetCode: async () => ({}), consumePasswordResetCode: async () => ({}) });
stub('lib/projectSiteSettingsStore.js', {
  getSiteSettings: async (id) => ({ ok: true, data: { id } }),
  updateSiteSettings: async (id) => ({ ok: true, data: { id } }),
});
stub('lib/supabase.js', {
  isConfigured: () => true,
  sbQuery: async (q) => { sbCalls.push(q); return { ok: true, data: [{ id: 'proj_b', enabled_modules: {} }] }; },
});
stub('lib/publicSiteHostBinding.js', { resolvePublicProjectForRequest: async () => ({ ok: true, projectId: 'proj_b' }) });
stub('lib/mailer.js', { sendEmail: async () => ({ ok: true }) });
stub('lib/rateLimiter.js', { checkEndpointLimit: () => false });

const { handle } = require('../../routes/projectAdmin.js');

async function call(method, url, { user, ctx, headers = {}, body } = {}) {
  const req = {
    method, url, headers: { host: 'localhost', 'content-type': 'application/json', ...headers },
    authUser: user, projectContext: ctx || null,
    body: body || {},
  };
  const out = { status: 0, body: '' };
  const res = {
    statusCode: 200, headers: {},
    setHeader(k, v) { this.headers[k] = v; }, getHeader() {}, writeHead(s) { out.status = s; this.statusCode = s; },
    end(b) { out.status = out.status || this.statusCode; out.body = b || ''; },
  };
  await handle(req, res, url.split('?')[0], method);
  return out;
}

const member = { id: 'u_b', role: 'user' };
const stranger = { id: 'u_a', role: 'user' };
const plainMember = { id: 'u_m', role: 'user' };
const siteSession = (role) => ({ user: { id: 'au', role, isProjectAdmin: true }, ctx: { project: { id: 'proj_b' } } });

test('a StarCaster account outside project B is refused on every route naming B', async () => {
  created = []; sbCalls = [];
  const h = { 'x-project-id': 'proj_b' };
  const cases = [
    ['POST', '/api/admin/users', { body: { projectId: 'proj_b', email: 'a@b.c', password: 'password1' } }],
    ['GET', '/api/admin/users', {}],
    ['PUT', '/api/admin/users/x', { body: { role: 'admin' } }],
    ['DELETE', '/api/admin/users/x', {}],
    ['GET', '/api/admin/enabled-modules', {}],
    ['PATCH', '/api/admin/enabled-modules', { body: { modules: { blog: true } } }],
    ['GET', '/api/admin/site-settings', {}],
    ['PATCH', '/api/admin/site-settings', { body: { settings: { contactAlertEmails: 'x@y.z' } } }],
  ];
  for (const [method, url, opts] of cases) {
    const r = await call(method, url, { user: stranger, headers: h, ...opts });
    assert.equal(r.status, 403, `${method} ${url}`);
  }
  assert.equal(created.length, 0);
  assert.equal(sbCalls.length, 0);
});

test('a member of project B still gets through', async () => {
  created = []; sbCalls = [];
  const h = { 'x-project-id': 'proj_b' };
  assert.equal((await call('POST', '/api/admin/users', { user: member, headers: h, body: { projectId: 'proj_b', email: 'a@b.c', password: 'password1' } })).status, 201);
  assert.equal(created[0].projectId, 'proj_b');
  assert.equal((await call('GET', '/api/admin/users', { user: member, headers: h })).status, 200);
  assert.equal((await call('GET', '/api/admin/site-settings', { user: member, headers: h })).status, 200);
});

test('a plain member (not owner or admin) cannot create admin logins', async () => {
  created = [];
  const r = await call('POST', '/api/admin/users', { user: plainMember, headers: { 'x-project-id': 'proj_b' }, body: { projectId: 'proj_b', email: 'a@b.c', password: 'password1' } });
  assert.equal(r.status, 403);
  assert.equal(created.length, 0);
});

test('a site editor cannot create, re-role or delete admins, or switch modules; a site admin can', async () => {
  created = [];
  const ed = siteSession('editor');
  assert.equal((await call('POST', '/api/admin/users', { ...ed, body: { email: 'a@b.c', password: 'password1', role: 'admin' } })).status, 403);
  assert.equal((await call('PUT', '/api/admin/users/x', { ...ed, body: { role: 'admin' } })).status, 403);
  assert.equal((await call('DELETE', '/api/admin/users/x', ed)).status, 403);
  assert.equal((await call('PATCH', '/api/admin/enabled-modules', { ...ed, body: { modules: { blog: true } } })).status, 403);
  assert.equal(created.length, 0);

  const ad = siteSession('admin');
  assert.equal((await call('POST', '/api/admin/users', { ...ad, headers: { 'x-project-id': 'proj_zzz' }, body: { projectId: 'proj_zzz', email: 'a@b.c', password: 'password1' } })).status, 201);
  assert.equal(created[0].projectId, 'proj_b', 'a site session ignores the project the request names');
});
