'use strict';

/**
 * A CRM config write the database refused is an error, never a success from a
 * file the live site throws away (SC-1027, landmine 15). Supabase and the other
 * stores are stand-ins; the config store and the route are the real ones.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PGRST002 = 'Could not query the database for the schema cache. Retrying.';
let configured;
let respond;     // (call) => { ok, data?, error? }
let calls;
let fileWrites;

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('lib/supabase.js', {
  isConfigured: () => configured,
  tableConfig: () => ({ crmConfigs: 'crm_configs' }),
  sbQuery: async (c) => { calls.push(c); return respond(c); },
});
stub('lib/projectScope.js', {
  scopedListQuery: async (_t, q) => q,
  scopedIdQuery: async (_t, q) => q,
  scopedInsertRow: async (_t, row) => row,
  scopedPatchRow: async (_t, row) => row,
});
stub('lib/localDataFs.js', {
  ensureJsonFile() {},
  writeJsonAtomic(f) { fileWrites.push(f); return { ok: true }; },
});
for (const [rel, ex] of Object.entries({
  'lib/crmContactsStore.js': { listContacts: async () => [], getContact: async () => null, createContact: async () => null, updateContact: async () => null, deleteContact: async () => null, findContactByEmail: async () => null },
  'lib/crmFormsStore.js': { listForms: async () => [], getForm: async () => null, createForm: async () => null, updateForm: async () => null, deleteForm: async () => null, getLastFormStoreError: () => '' },
  'lib/crmFormSubmissionsStore.js': { listSubmissions: async () => [], countSubmissionsByForm: async () => ({ ok: true, data: {} }), formForSubmission: async () => null, contactSourceForForm: () => 'form', recordPublicSubmission: async () => {} },
  'lib/publicSiteHostBinding.js': { resolvePublicProjectForRequest: async () => ({ ok: true, projectId: 'p' }) },
  'lib/mailer.js': { sendEmail: async () => ({ ok: true }) },
  'lib/sharedRateLimit.js': { allowShared: async () => true },
  'lib/rateLimiter.js': { clientIp: () => '1.1.1.1', checkEndpointLimit: () => false },
  'lib/formVisitStamp.js': { makeFormVisitStamp: () => 's', checkFormVisitStamp: () => 'ok' },
  'lib/projectSiteSettingsStore.js': { getContactAlertEmails: async () => [] },
  'lib/crmFormRedirectPage.js': { findFormRedirectPage: async () => ({ page: null }) },
  'lib/activityLog.js': { logActivity() {} },
})) stub(rel, ex);

const store = require('../../lib/crmConfigStore');
const { handle } = require('../../routes/crm');

async function call(method, url, body) {
  const { Readable } = require('node:stream');
  const r = Readable.from([Buffer.from(JSON.stringify(body || {}))]);
  Object.assign(r, { method, url, headers: { host: 'localhost' }, projectContext: { project: { id: 'p' } }, authUser: { id: 'u1' } });
  const out = { status: 0, body: '' };
  const res = {
    statusCode: 0, setHeader() {}, getHeader() {},
    writeHead(s) { this.statusCode = s; out.status = s; },
    end(b) { out.body = b || ''; out.status = out.status || this.statusCode; },
    write(b) { out.body += b; },
  };
  await handle(r, res, url, method);
  let parsed = null;
  try { parsed = JSON.parse(out.body); } catch { /* not JSON */ }
  return { status: res.statusCode || out.status, parsed };
}

const ROW = { id: 'c1', name: 'CRM', status: 'active', standard_fields: ['email'], custom_fields: [] };
// Probe and reads fine; every write (and the PATCH/DELETE) answers PGRST002.
const refusingWrites = (c) => (c.method && c.method !== 'GET' ? { ok: false, error: PGRST002 } : { ok: true, data: [ROW] });

function reset(fn) { configured = true; respond = fn; calls = []; fileWrites = []; }

test('create refused by the database: 500 with a plain message, no file written', async () => {
  reset(refusingWrites);
  const r = await call('POST', '/api/crm/configs', { name: 'X' });
  assert.equal(r.status, 500);
  assert.match(r.parsed.error.message, /could not be saved/);
  assert.deepEqual(fileWrites, []);
});

test('update refused by the database: 500, not 404, no file written', async () => {
  reset(refusingWrites);
  const r = await call('PUT', '/api/crm/configs/c1', { name: 'Y' });
  assert.equal(r.status, 500);
  assert.deepEqual(fileWrites, []);
});

test('delete refused by the database: 500, not 404, no file written', async () => {
  reset(refusingWrites);
  const r = await call('DELETE', '/api/crm/configs/c1');
  assert.equal(r.status, 500);
  assert.deepEqual(fileWrites, []);
});

test('a PGRST002 on the table probe is not remembered', async () => {
  reset(() => ({ ok: false, error: PGRST002 }));
  const a = await call('POST', '/api/crm/configs', { name: 'X' });
  assert.equal(a.status, 500);
  const probesBefore = calls.length;
  respond = (c) => (c.method === 'POST' ? { ok: true, data: [ROW] } : { ok: true, data: [ROW] });
  const b = await call('POST', '/api/crm/configs', { name: 'X' });
  assert.equal(b.status, 201);
  assert.ok(calls.length > probesBefore, 'the database was asked again');
  assert.deepEqual(fileWrites, []);
});

test('a confirmed missing table answers 503 naming the SQL file, no file written', async () => {
  reset(() => ({ ok: false, error: 'PGRST205 Could not find the table public.crm_configs' }));
  const r = await call('POST', '/api/crm/configs', { name: 'X' });
  assert.equal(r.status, 503);
  assert.match(r.parsed.error.message, /crm_setup\.sql/);
  assert.deepEqual(fileWrites, []);
});

test('update and delete of a config that is really not there still answer 404', async () => {
  reset((c) => ({ ok: true, data: c.method === 'DELETE' ? [] : [] }));
  assert.equal((await call('PUT', '/api/crm/configs/nope', { name: 'Y' })).status, 404);
  assert.equal((await call('DELETE', '/api/crm/configs/nope')).status, 404);
});

test('with Supabase not configured at all, a save still goes to the local file', async () => {
  reset(() => { throw new Error('database must not be asked'); });
  configured = false;
  const r = await call('POST', '/api/crm/configs', { name: 'Local' });
  assert.equal(r.status, 201);
  assert.equal(fileWrites.length, 1);
});
