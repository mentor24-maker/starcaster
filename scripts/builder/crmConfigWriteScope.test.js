'use strict';

/**
 * A write that names a CRM list only goes through when the list belongs to the
 * project the request is for (SC-1018). Stores are in-memory stand-ins; the
 * config store, like the real one, answers ANY project's config when the
 * project id is blank.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CONFIGS = [
  { id: 'cfg_a', projectId: 'proj_a' },
  { id: 'cfg_b', projectId: 'proj_b' },
  { id: 'cfg_old', projectId: '' },
];
let writes;
let emails;
const inScope = (row, scope) => !scope?.projectId || row.projectId === scope.projectId;

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('lib/crmConfigStore.js', {
  listConfigs: async (scope) => CONFIGS.filter((c) => inScope(c, scope)),
  getConfig: async (id, scope) => CONFIGS.find((c) => c.id === id && inScope(c, scope)) || null,
  createConfig: async () => null, updateConfig: async () => null, deleteConfig: async () => null,
  getLastConfigStoreError: () => '',
});
stub('lib/crmContactsStore.js', {
  listContacts: async () => [], getContact: async () => null, updateContact: async () => null,
  deleteContact: async () => null, findContactByEmail: async () => null,
  createContact: async (input) => { writes.push(['contact', input.crmConfigId]); return { id: 'new_c', ...input }; },
});
stub('lib/crmFormsStore.js', {
  listForms: async () => [], getForm: async () => null, updateForm: async () => null, deleteForm: async () => null,
  getLastFormStoreError: () => '',
  createForm: async (input) => { writes.push(['form', input.crmConfigId]); return { id: 'new_f', ...input }; },
});
stub('lib/crmFormSubmissionsStore.js', {
  listSubmissions: async () => [], countSubmissionsByForm: async () => ({ ok: true, data: {} }),
  formForSubmission: async () => null,
  contactSourceForForm: () => 'form',
  recordPublicSubmission: async () => { writes.push(['submission']); },
});
stub('lib/publicSiteHostBinding.js', {
  // The site this request arrives on is always project A.
  resolvePublicProjectForRequest: async () => ({ ok: true, projectId: 'proj_a' }),
});
stub('lib/mailer.js', { sendEmail: async () => { emails.push('mail'); return { ok: true }; } });
stub('lib/sharedRateLimit.js', { allowShared: async () => true });
stub('lib/rateLimiter.js', { clientIp: () => '1.1.1.1', checkEndpointLimit: () => false });
stub('lib/formVisitStamp.js', { makeFormVisitStamp: () => 's', checkFormVisitStamp: () => 'ok' });
stub('lib/projectSiteSettingsStore.js', { getContactAlertEmails: async () => ['owner@a.test'] });
stub('lib/crmFormRedirectPage.js', { findFormRedirectPage: async () => ({ page: null }) });
stub('lib/activityLog.js', { logActivity() {} });

const { handle } = require('../../routes/crm');

async function call(method, url, projectId, body) {
  const { Readable } = require('node:stream');
  const r = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
  Object.assign(r, {
    method, url, headers: { host: 'localhost' },
    projectContext: projectId ? { project: { id: projectId } } : null,
    authUser: { id: 'u1' },
  });
  const out = { status: 0, body: '' };
  const res = {
    statusCode: 0, setHeader() {}, getHeader() {},
    writeHead(s) { this.statusCode = s; out.status = s; },
    end(b) { out.body = b || ''; out.status = out.status || this.statusCode; },
    write(b) { out.body += b; },
  };
  await handle(r, res, new URL(url, 'http://localhost').pathname, method);
  let parsed = null;
  try { parsed = JSON.parse(out.body); } catch { /* not JSON */ }
  return { status: res.statusCode || out.status, parsed, raw: out.body };
}
const reset = () => { writes = []; emails = []; };

test("public form: another project's config answers 404 and writes and emails nothing", async () => {
  reset();
  const r = await call('POST', '/api/crm/contact-submit', null, { crmConfigId: 'cfg_b', email: 'x@x.test' });
  assert.equal(r.status, 404);
  assert.equal(r.parsed?.error?.code, 'NOT_FOUND');
  assert.deepEqual(writes, []);
  assert.deepEqual(emails, []);
});

test('public form: a made-up config id is refused the same way', async () => {
  reset();
  const r = await call('POST', '/api/crm/contact-submit', null, { crmConfigId: 'nope', email: 'x@x.test' });
  assert.equal(r.status, 404);
  assert.deepEqual(writes, []);
});

test('public form: a config with a blank project is refused, not treated as the site\'s', async () => {
  reset();
  const r = await call('POST', '/api/crm/contact-submit', null, { crmConfigId: 'cfg_old', email: 'x@x.test' });
  assert.equal(r.status, 404);
  assert.deepEqual(writes, []);
});

test("public form: the site's own config still saves the contact", async () => {
  reset();
  const r = await call('POST', '/api/crm/contact-submit', null, { crmConfigId: 'cfg_a', email: 'x@x.test' });
  assert.equal(r.status, 200);
  assert.deepEqual(writes.map((w) => w[0]), ['contact', 'submission']);
});

test("signed in: POST contacts and POST forms refuse another project's config and write nothing", async () => {
  reset();
  const c = await call('POST', '/api/crm/contacts', 'proj_a', { crmConfigId: 'cfg_b', email: 'x@x.test' });
  const f = await call('POST', '/api/crm/forms', 'proj_a', { crmConfigId: 'cfg_b', name: 'Planted' });
  assert.equal(c.status, 404);
  assert.equal(f.status, 404);
  assert.deepEqual(writes, []);
});

test('signed in with no project selected: both are refused, even for a config that exists', async () => {
  reset();
  const c = await call('POST', '/api/crm/contacts', null, { crmConfigId: 'cfg_b', email: 'x@x.test' });
  const f = await call('POST', '/api/crm/forms', null, { crmConfigId: 'cfg_b', name: 'Planted' });
  assert.equal(c.status, 404);
  assert.equal(f.status, 404);
  assert.deepEqual(writes, []);
});

test('signed in: this project\'s own config works as before', async () => {
  reset();
  const c = await call('POST', '/api/crm/contacts', 'proj_a', { crmConfigId: 'cfg_a', email: 'x@x.test' });
  const f = await call('POST', '/api/crm/forms', 'proj_a', { crmConfigId: 'cfg_a', name: 'Mine' });
  assert.equal(c.status, 201);
  assert.equal(f.status, 201);
  assert.deepEqual(writes, [['contact', 'cfg_a'], ['form', 'cfg_a']]);
});
