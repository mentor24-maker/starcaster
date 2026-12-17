'use strict';

/**
 * Activity log + form privacy (SC-1080).
 *  - the log read returns rows, and reports a refused read as a failure
 *  - a caller sees only their own project's entries; platform admins see all
 *  - nothing posts to /api/activity-log from the browser
 *  - an entry is stamped with the project of the request that caused it
 *  - a site admin is kept out of the route
 *  - a signed-in account from another project gets the public view of a form
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const calls = [];
let reply = { ok: true, status: 200, data: [] };
const supabaseFile = require.resolve(path.join('../..', 'lib/supabase'));
require.cache[supabaseFile] = {
  id: supabaseFile, filename: supabaseFile, loaded: true,
  exports: { isConfigured: () => true, sbQuery: async (q) => { calls.push(q); return reply; } },
};

const { logActivity, listActivityLog } = require('../../lib/activityLog');
const { runWithScope } = require('../../lib/requestScopeContext');
const activityRoute = require('../../routes/activityLog');
const { mayReadFullForm } = require('../../lib/crmFormVisibility');
const { PROJECT_ADMIN_SESSION_DENY_PREFIXES, acceptsProjectAdminSession } = require('../../lib/projectAdminApiAuth');

function fakeRes() {
  const r = { status: 0, body: null, set statusCode(s) { this.status = s; }, setHeader() {}, end(b) { this.body = b ? JSON.parse(b) : null; } };
  return r;
}
function req(url, authUser, projectId, extra = {}) {
  return { url, authUser, projectContext: projectId ? { project: { id: projectId }, projects: [{ id: projectId }] } : null, headers: {}, ...extra };
}

test('the log read returns the rows the store answers with', async () => {
  reply = { ok: true, status: 200, data: [{ id: 1, summary: 'x' }] };
  const out = await listActivityLog({ projectId: 'proj_a' });
  assert.equal(out.ok, true);
  assert.equal(out.entries.length, 1);
});

test('a refused read is a failure, not an empty list', async () => {
  reply = { ok: false, status: 404, error: 'relation does not exist' };
  const out = await listActivityLog({ projectId: 'proj_a' });
  assert.equal(out.ok, false);
  assert.match(out.error, /does not exist/);
});

test('a caller is filtered to their project; a platform admin is not', async () => {
  reply = { ok: true, status: 200, data: [] };
  calls.length = 0;
  await listActivityLog({ projectId: 'proj_a' });
  assert.match(calls[0].query, /project_id=eq\.proj_a/);
  calls.length = 0;
  await listActivityLog({ all: true });
  assert.doesNotMatch(calls[0].query, /project_id/);
  calls.length = 0;
  const none = await listActivityLog({});
  assert.equal(calls.length, 0, 'no project and not a platform admin reads nothing');
  assert.deepEqual(none.entries, []);
});

test('GET route: failure is an error; admin sees all; member sees own project', async () => {
  reply = { ok: false, status: 500, error: 'boom' };
  let res = fakeRes();
  await activityRoute.handle(req('/api/activity-log', { id: 'u', role: 'user' }, 'proj_a'), res, '/api/activity-log', 'GET');
  assert.equal(res.status, 500);
  assert.equal(res.body.ok, false);

  reply = { ok: true, status: 200, data: [] };
  calls.length = 0;
  res = fakeRes();
  await activityRoute.handle(req('/api/activity-log', { id: 'u', role: 'user' }, 'proj_a'), res, '/api/activity-log', 'GET');
  assert.match(calls[0].query, /project_id=eq\.proj_a/);
  calls.length = 0;
  res = fakeRes();
  await activityRoute.handle(req('/api/activity-log', { id: 'a', role: 'admin' }, 'proj_a'), res, '/api/activity-log', 'GET');
  assert.doesNotMatch(calls[0].query, /project_id/);
});

test('the browser cannot write an entry', async () => {
  calls.length = 0;
  const res = fakeRes();
  const r = req('/api/activity-log', { id: 'u', role: 'user' }, 'proj_a');
  const handled = await activityRoute.handle(r, res, '/api/activity-log', 'POST');
  assert.equal(handled, false);
  assert.equal(calls.length, 0);
});

test('an entry is stamped with the project of the request behind it', async () => {
  reply = { ok: true, status: 200, data: [] };
  calls.length = 0;
  await runWithScope({ projectId: 'proj_a', userId: 'u1' }, () => logActivity({ action: 'a.b', summary: 's' }));
  assert.equal(calls[0].body.project_id, 'proj_a');
  assert.equal(calls[0].body.owner_user_id, 'u1');
  calls.length = 0;
  await logActivity({ action: 'a.b', summary: 's' });
  assert.equal('project_id' in calls[0].body, false);
  assert.equal('owner_user_id' in calls[0].body, false);
});

test('a site admin is kept out of the activity route', () => {
  assert.ok(PROJECT_ADMIN_SESSION_DENY_PREFIXES.includes('/api/activity-log'));
  assert.equal(acceptsProjectAdminSession('/api/activity-log', { method: 'POST', req: {} }), false);
});

test('a form: only its own project (or a platform admin) gets the full record', () => {
  const form = { id: 'f', projectId: 'proj_b' };
  assert.equal(mayReadFullForm({ authUser: null }, form), false);
  assert.equal(mayReadFullForm(req('/', { id: 'u', role: 'user' }, 'proj_a'), form), false);
  assert.equal(mayReadFullForm(req('/', { id: 'u', role: 'user' }, 'proj_b'), form), true);
  assert.equal(mayReadFullForm(req('/', { id: 'a', role: 'admin' }, 'proj_a'), form), true);
  assert.equal(mayReadFullForm(req('/', { id: 'a', role: 'admin', isProjectAdmin: true }, 'proj_a'), form), false);
  assert.equal(mayReadFullForm(req('/', { id: 'u', role: 'user' }, 'proj_b'), { id: 'f' }), false);
});

test('the Activity screen scripts name a page id that exists in the admin app', () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..');
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const section = read('src/pages/observe.html');
  const menu = read('src/layout.html');
  assert.match(section, /<section id="activityLogPage"/);
  assert.match(menu, /data-page="activityLogPage"/);
  for (const file of ['public/js/activityLog.js', 'public/js/observe.js']) {
    const src = read(file);
    assert.ok(!src.includes("'activityPage'"), `${file} still names the page id that does not exist`);
    assert.ok(src.includes("'activityLogPage'"), `${file} must name activityLogPage`);
  }
});
