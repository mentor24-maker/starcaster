'use strict';

/**
 * Deleting a CRM form that still holds submissions is refused (SC-1088): they
 * can only be read through the form, so deleting it would strand them.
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
let COUNT;
const FORMS = [{ id: 'f_full', projectId: 'proj_a' }, { id: 'f_empty', projectId: 'proj_a' }, { id: 'f_b', projectId: 'proj_b' }];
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
  listForms: async () => [], getForm: async (id, scope) => FORMS.find((f) => f.id === id && inScope(f, scope)) || null, updateForm: async () => null,
  deleteForm: async (id) => { writes.push(['delete', id]); return { id }; },
  getLastFormStoreError: () => '',
  createForm: async (input) => { writes.push(['form', input.crmConfigId]); return { id: 'new_f', ...input }; },
});
stub('lib/crmFormSubmissionsStore.js', {
  listSubmissions: async () => [], countSubmissionsByForm: async (ids) => COUNT(ids),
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
const reset = () => {
  writes = [];
  COUNT = (ids) => ({ ok: true, data: { f_full: 3, f_empty: 0, f_b: 0 } });
};

test('a form with submissions is not deleted, and the answer says how many', async () => {
  reset();
  const r = await call('DELETE', '/api/crm/forms/f_full', 'proj_a');
  assert.equal(r.status, 409);
  assert.equal(r.parsed?.error?.code, 'CRM_FORM_HAS_SUBMISSIONS');
  assert.match(r.parsed.error.message, /3 submissions/);
  assert.deepEqual(writes, []);
});

test('a form with no submissions still deletes', async () => {
  reset();
  const r = await call('DELETE', '/api/crm/forms/f_empty', 'proj_a');
  assert.equal(r.status, 200);
  assert.deepEqual(writes, [['delete', 'f_empty']]);
});

test('a count that could not be read refuses the delete rather than assuming none', async () => {
  reset();
  COUNT = () => ({ ok: false, error: 'db down' });
  const r = await call('DELETE', '/api/crm/forms/f_empty', 'proj_a');
  assert.equal(r.status, 503);
  assert.deepEqual(writes, []);
});

test("another project's form is not found and nothing is deleted", async () => {
  reset();
  const r = await call('DELETE', '/api/crm/forms/f_b', 'proj_a');
  assert.equal(r.status, 404);
  assert.deepEqual(writes, []);
});
