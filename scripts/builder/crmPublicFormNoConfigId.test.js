'use strict';

/**
 * The public form answer no longer hands out the contact list's id, and the
 * submit works the list out from the form itself (SC-1025).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const PROJECT_ID = 'proj_1';
const DOMAIN = 'tenant.example.com';
const FORM = { id: 'form_1', crmConfigId: 'cfg_1', projectId: PROJECT_ID, ownerUserId: 'u1', name: 'Contact us', successMessage: 'Thanks', errorMessage: 'Sorry', fields: [] };
const OTHER_FORM = { ...FORM, id: 'form_b', crmConfigId: 'cfg_2', projectId: 'proj_2' };

function load() {
  const saved = new Map();
  const swap = (rel, exports) => {
    const file = require.resolve(`../../${rel}`);
    if (!saved.has(file)) saved.set(file, require.cache[file]);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
  };
  const forget = (rel) => {
    const file = require.resolve(`../../${rel}`);
    if (!saved.has(file)) saved.set(file, require.cache[file]);
    delete require.cache[file];
  };
  const created = [];
  swap('lib/supabase.js', {
    isConfigured: () => true,
    tableConfig: () => ({}),
    sbQuery: async (o) => {
      if (o.table === 'app_projects') return { ok: true, status: 200, data: [{ id: PROJECT_ID, name: 'T', domain: DOMAIN }] };
      return { ok: true, status: 200, data: o.method === 'POST' ? o.body : [] };
    },
  });
  // Like the real store: a list is only found inside its own project.
  swap('lib/crmConfigStore.js', {
    getConfig: async (id, scope) => (id === 'cfg_1' && (!scope?.projectId || scope.projectId === PROJECT_ID) ? { id, projectId: PROJECT_ID } : null),
    listConfigs: async () => [],
  });
  swap('lib/crmContactsStore.js', {
    createContact: async (row) => { created.push(row); return { id: 'ct_1', ...row }; },
    findContactByEmail: async () => null, listContacts: async () => [],
    getContact: async () => null, updateContact: async () => null, deleteContact: async () => null,
  });
  swap('lib/crmFormsStore.js', {
    getForm: async (id) => [FORM, OTHER_FORM].find((f) => f.id === id) || null,
    listForms: async () => [FORM], createForm: async () => null,
    updateForm: async () => null, deleteForm: async () => null, getLastFormStoreError: () => '',
  });
  swap('lib/projectSiteSettingsStore.js', { ...require('../../lib/projectSiteSettingsStore.js'), getContactAlertEmails: async () => [] });
  swap('lib/mailer.js', { sendEmail: async () => ({ ok: true }) });
  swap('lib/activityLog.js', { logActivity: () => {} });
  for (const r of ['routes/crm.js', 'lib/projectScope.js', 'lib/projectsStore.js', 'lib/publicSiteHostBinding.js', 'lib/crmFormSubmissionsStore.js']) forget(r);
  const restore = () => { for (const [f, prev] of saved) { if (prev) require.cache[f] = prev; else delete require.cache[f]; } };
  return { route: require('../../routes/crm.js'), created, restore };
}

let ip = 1;
async function call(route, method, url, { body, authUser, projectContext } = {}) {
  const res = { statusCode: 0, body: '', headers: {}, setHeader(k, v) { this.headers[k] = v; }, getHeader() {}, end(c) { this.body = c || ''; } };
  const req = { method, url, headers: { host: DOMAIN, 'user-agent': 't' }, socket: { remoteAddress: `198.51.100.${ip++}` }, body, authUser, projectContext };
  await route.handle(req, res, url, method);
  let payload = null;
  try { payload = JSON.parse(res.body); } catch (_) { /* */ }
  return { status: res.statusCode, payload, raw: res.body };
}

const submit = (route, body) => call(route, 'POST', '/api/crm/contact-submit', { body: { projectId: PROJECT_ID, email: 'v@example.com', data: { message: 'hi' }, ...body } });

test('public GET of a form carries no crmConfigId; a signed-in editor still gets it', async () => {
  const { route, restore } = load();
  try {
    const open = await call(route, 'GET', '/api/crm/forms/form_1');
    assert.equal(open.status, 200);
    assert.equal(open.payload?.data?.id, 'form_1');
    assert.doesNotMatch(open.raw, /crmConfigId|cfg_1/);
    const editor = await call(route, 'GET', '/api/crm/forms/form_1', {
      authUser: { id: 'u1' }, projectContext: { project: { id: PROJECT_ID }, projects: [{ id: PROJECT_ID }] },
    });
    assert.equal(editor.status, 200);
    assert.equal(editor.payload?.data?.crmConfigId, 'cfg_1');
    // Signed in, but a member of some other project: the public view (SC-1080).
    const stranger = await call(route, 'GET', '/api/crm/forms/form_1', {
      authUser: { id: 'u2' }, projectContext: { project: { id: 'other' }, projects: [{ id: 'other' }] },
    });
    assert.equal(stranger.status, 200);
    assert.doesNotMatch(stranger.raw, /crmConfigId|cfg_1/);
  } finally { restore(); }
});

test('submit naming only the form saves into that form\'s own list', async () => {
  const { route, created, restore } = load();
  try {
    const out = await submit(route, { crm_form_id: 'form_1' });
    assert.equal(out.status, 200);
    assert.equal(created.length, 1);
    assert.equal(created[0].crmConfigId, 'cfg_1');
  } finally { restore(); }
});

test("submit naming another project's form saves nothing and answers 404", async () => {
  const { route, created, restore } = load();
  try {
    const out = await submit(route, { crm_form_id: 'form_b' });
    assert.equal(out.status, 404);
    assert.equal(created.length, 0);
    const unknown = await submit(route, { crm_form_id: 'nope' });
    assert.equal(unknown.status, 404);
    assert.equal(created.length, 0);
  } finally { restore(); }
});

test('an old embed sending the list id and no form behaves as before; neither is still 400', async () => {
  const { route, created, restore } = load();
  try {
    assert.equal((await submit(route, { crmConfigId: 'cfg_1' })).status, 200);
    assert.equal(created.length, 1);
    assert.equal((await submit(route, { crmConfigId: 'cfg_2' })).status, 404);
    assert.equal((await submit(route, {})).status, 400);
    assert.equal(created.length, 1);
  } finally { restore(); }
});
