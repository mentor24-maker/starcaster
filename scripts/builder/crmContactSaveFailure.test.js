'use strict';

/**
 * A contact the database did not confirm must not read as saved (SC-1023).
 *
 * Store half: lib/crmContactsStore.js against a fake database. Route half:
 * POST /api/crm/contact-submit with a contact list that refuses.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = 'proj_1';
const DOMAIN = 'tenant.example.com';
const STORE_FILE = path.join(__dirname, '..', '..', 'data', 'crm_contacts.json');

function swapper() {
  const saved = new Map();
  return {
    swap(relative, exports) {
      const file = require.resolve(`../../${relative}`);
      if (!saved.has(file)) saved.set(file, require.cache[file]);
      require.cache[file] = { id: file, filename: file, loaded: true, exports };
    },
    forget(relative) {
      const file = require.resolve(`../../${relative}`);
      if (!saved.has(file)) saved.set(file, require.cache[file]);
      delete require.cache[file];
    },
    restore() {
      for (const [file, prev] of saved.entries()) {
        if (prev) require.cache[file] = prev; else delete require.cache[file];
      }
    },
  };
}

function fileState() {
  return fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;
}

/** Load the real store; `insert` answers the POST, the probe always succeeds. */
function loadStore(insert) {
  const s = swapper();
  s.swap('lib/supabase.js', {
    isConfigured: () => true,
    tableConfig: () => ({ crmContacts: 'crm_contacts' }),
    sbQuery: async (options) => (options.method === 'POST' ? insert(options) : { ok: true, status: 200, data: [] }),
  });
  s.forget('lib/crmContactsStore.js');
  return { store: require('../../lib/crmContactsStore.js'), restore: s.restore };
}

const NEW = { crmConfigId: 'cfg_1', email: 'a@example.com', data: {}, source: 'form' };

test('a refused insert (even "schema cache") throws CONTACT_NOT_SAVED and writes no file', async () => {
  const before = fileState();
  const { store, restore } = loadStore(async () => ({ ok: false, status: 400, error: 'column x not found in the schema cache' }));
  try {
    await assert.rejects(store.createContact(NEW, { projectId: PROJECT_ID }), (e) => e.code === 'CONTACT_NOT_SAVED' && /schema cache/.test(e.reason));
    assert.equal(fileState(), before, 'the local file must not be written');
  } finally { restore(); }
});

test('a contacts table the probe cannot reach is a failure, not the local file (SC-1023 rework)', async () => {
  const before = fileState();
  const s = swapper();
  s.swap('lib/supabase.js', {
    isConfigured: () => true,
    tableConfig: () => ({ crmContacts: 'crm_contacts_does_not_exist' }),
    sbQuery: async () => ({ ok: false, status: 404, error: 'relation "crm_contacts_does_not_exist" does not exist' }),
  });
  s.forget('lib/crmContactsStore.js');
  try {
    const store = require('../../lib/crmContactsStore.js');
    await assert.rejects(store.createContact(NEW, { projectId: PROJECT_ID }), (e) => e.code === 'CONTACT_NOT_SAVED' && /could not be reached/.test(e.reason));
    assert.equal(fileState(), before, 'the local file must not be written');
  } finally { s.restore(); }
});

test('an insert answering OK with no row is a failure', async () => {
  const before = fileState();
  const { store, restore } = loadStore(async () => ({ ok: true, status: 201, data: [] }));
  try {
    await assert.rejects(store.createContact(NEW, { projectId: PROJECT_ID }), (e) => e.code === 'CONTACT_NOT_SAVED');
    assert.equal(fileState(), before);
  } finally { restore(); }
});

test('a row coming back with the new id is saved; a duplicate stays DUPLICATE_EMAIL', async () => {
  let ok = loadStore(async (o) => ({ ok: true, status: 201, data: o.body }));
  try {
    const made = await ok.store.createContact(NEW, { projectId: PROJECT_ID });
    assert.ok(made && made.id);
  } finally { ok.restore(); }
  const dupe = loadStore(async () => ({ ok: false, status: 409, error: 'duplicate key value violates unique constraint' }));
  try {
    await assert.rejects(dupe.store.createContact(NEW, { projectId: PROJECT_ID }), (e) => e.code === 'DUPLICATE_EMAIL');
  } finally { dupe.restore(); }
});

// ── The public route ─────────────────────────────────────────────────────────

function loadRoute(createContact) {
  const s = swapper();
  const mail = [];
  const submissions = [];
  s.swap('lib/supabase.js', {
    isConfigured: () => true,
    tableConfig: () => ({}),
    sbQuery: async (o) => {
      if (o.table === 'crm_form_submissions' && o.method === 'POST') submissions.push(...o.body);
      if (o.table === 'app_projects') return { ok: true, status: 200, data: [{ id: PROJECT_ID, name: 'T', domain: DOMAIN }] };
      return { ok: true, status: 200, data: o.method === 'POST' ? o.body : [] };
    },
  });
  s.swap('lib/crmConfigStore.js', { getConfig: async (id, scope) => ({ id, projectId: scope?.projectId || '' }), listConfigs: async () => [] });
  s.swap('lib/crmContactsStore.js', {
    createContact, findContactByEmail: async () => null, listContacts: async () => [],
    getContact: async () => null, updateContact: async () => null, deleteContact: async () => null,
  });
  s.swap('lib/crmFormsStore.js', {
    getForm: async (id) => (id === FORM.id ? FORM : null), listForms: async () => [FORM], createForm: async () => null,
    updateForm: async () => null, deleteForm: async () => null, getLastFormStoreError: () => '',
  });
  s.swap('lib/projectSiteSettingsStore.js', { ...require('../../lib/projectSiteSettingsStore.js'), getContactAlertEmails: async () => ['owner@example.com'] });
  s.swap('lib/mailer.js', { sendEmail: async (m) => { mail.push(m); return { ok: true }; } });
  s.swap('lib/activityLog.js', { logActivity: () => {} });
  for (const r of ['routes/crm.js', 'lib/projectScope.js', 'lib/projectsStore.js', 'lib/publicSiteHostBinding.js', 'lib/crmFormSubmissionsStore.js']) s.forget(r);
  return { route: require('../../routes/crm.js'), mail, submissions, restore: s.restore };
}

const FORM = { id: 'form_1', crmConfigId: 'cfg_1', projectId: PROJECT_ID, ownerUserId: 'u1', name: 'Contact us', successMessage: 'Thanks', errorMessage: 'Sorry', fields: [] };

let ip = 1;
async function submit(route) {
  const res = { statusCode: 0, body: '', headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(c) { this.body = c || ''; } };
  const req = {
    method: 'POST', url: '/api/crm/contact-submit',
    headers: { host: DOMAIN, 'user-agent': 't' }, socket: { remoteAddress: `198.51.100.${ip++}` },
    body: { crmConfigId: 'cfg_1', projectId: PROJECT_ID, crm_form_id: 'form_1', email: 'v@example.com', data: { message: 'hi' } },
  };
  await route.handle(req, res, '/api/crm/contact-submit', 'POST');
  let payload = null;
  try { payload = JSON.parse(res.body); } catch (_) { /* */ }
  return { status: res.statusCode, payload, raw: res.body };
}

function quiet(fn) {
  const orig = console.error;
  console.error = () => {};
  return fn().finally(() => { console.error = orig; });
}

for (const [name, create] of [
  ['the store refuses', async () => { const e = new Error('x'); e.code = 'CONTACT_NOT_SAVED'; e.reason = 'schema cache'; throw e; }],
  ['the store returns no contact id', async () => null],
]) {
  test(`submit: ${name} -> 503, no emails, no submission row, no success`, async () => {
    const { route, mail, submissions, restore } = loadRoute(create);
    try {
      const out = await quiet(() => submit(route));
      assert.equal(out.status, 503);
      assert.match(out.raw, /could not be sent/);
      assert.doesNotMatch(out.raw, /Thank you/);
      assert.equal(mail.length, 0);
      assert.equal(submissions.length, 0);
    } finally { restore(); }
  });
}

test('submit: a saved contact still answers 200 and records the submission', async () => {
  const { route, submissions, restore } = loadRoute(async (row) => ({ id: 'ct_1', ...row }));
  try {
    const out = await submit(route);
    assert.equal(out.status, 200);
    assert.equal(submissions.length, 1);
  } finally { restore(); }
});

test('submit: a duplicate email still answers 200', async () => {
  const { route, restore } = loadRoute(async () => { const e = new Error('dupe'); e.code = 'DUPLICATE_EMAIL'; throw e; });
  try {
    assert.equal((await submit(route)).status, 200);
  } finally { restore(); }
});
