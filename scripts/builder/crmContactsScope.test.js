'use strict';

/**
 * A signed-in client only reaches its own CRM contacts (SC-1017). The stores
 * are replaced by an in-memory pair that behaves like the real ones: the
 * contacts store skips its project filter when the project id is blank, and
 * deleteContact deletes by id alone.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CONFIGS = [
  { id: 'cfg_a', projectId: 'proj_a' },
  { id: 'cfg_b', projectId: 'proj_b' },
];
let contacts;
function reset() {
  contacts = [
    { id: 'c_a', crmConfigId: 'cfg_a', projectId: 'proj_a', email: 'a@a.test' },
    { id: 'c_b', crmConfigId: 'cfg_b', projectId: 'proj_b', email: 'b@b.test' },
  ];
}
reset();
const inScope = (row, scope) => !scope?.projectId || row.projectId === scope.projectId;

function stub(rel, exports) {
  const file = require.resolve(path.join('../..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('lib/crmConfigStore.js', {
  listConfigs: async (scope) => CONFIGS.filter((c) => inScope(c, scope)),
  getConfig: async (id, scope) => CONFIGS.find((c) => c.id === id && inScope(c, scope)) || null,
  createConfig: async () => null, updateConfig: async () => null, deleteConfig: async () => null,
});
stub('lib/crmContactsStore.js', {
  listContacts: async (cfg, scope) => contacts.filter((c) => c.crmConfigId === cfg && inScope(c, scope)),
  getContact: async (id, scope) => contacts.find((c) => c.id === id && inScope(c, scope)) || null,
  createContact: async () => null,
  updateContact: async (id, patch, scope) => {
    const row = contacts.find((c) => c.id === id && inScope(c, scope));
    if (!row) return null;
    Object.assign(row, patch);
    return row;
  },
  // Like the real one: by id alone.
  deleteContact: async (id) => {
    const i = contacts.findIndex((c) => c.id === id);
    return i < 0 ? null : contacts.splice(i, 1)[0];
  },
  findContactByEmail: async () => null,
});

const { handle } = require('../../routes/crm');

async function call(method, url, projectId, body) {
  const req = {
    method, url, headers: { host: 'localhost' },
    projectContext: projectId ? { project: { id: projectId } } : null,
    authUser: { id: 'u1' },
    body,
  };
  const out = { status: 0, body: '' };
  const res = {
    statusCode: 0,
    setHeader() {}, getHeader() {}, writeHead(s) { this.statusCode = s; out.status = s; },
    end(b) { out.body = b || ''; out.status = out.status || this.statusCode; },
    write(b) { out.body += b; },
  };
  const u = new URL(url, 'http://localhost');
  if (body !== undefined) {
    const raw = JSON.stringify(body);
    const { Readable } = require('node:stream');
    const r = Readable.from([Buffer.from(raw)]);
    Object.assign(r, req);
    await handle(r, res, u.pathname, method);
  } else {
    await handle(req, res, u.pathname, method);
  }
  let parsed = null;
  try { parsed = JSON.parse(out.body); } catch { /* not JSON */ }
  return { status: res.statusCode || out.status, parsed, raw: out.body };
}

test("another project's config id answers 404 with no contacts", async () => {
  reset();
  const r = await call('GET', '/api/crm/contacts?configId=cfg_b', 'proj_a');
  assert.equal(r.status, 404);
  assert.doesNotMatch(r.raw, /b@b\.test|"total"/);
});

test('own config id still lists its contacts', async () => {
  reset();
  const r = await call('GET', '/api/crm/contacts?configId=cfg_a', 'proj_a');
  assert.equal(r.status, 200);
  assert.match(r.raw, /a@a\.test/);
});

test('a contact under the own CRM with a blank project id still lists', async () => {
  reset();
  contacts.push({ id: 'c_old', crmConfigId: 'cfg_a', projectId: '', email: 'old@a.test' });
  const r = await call('GET', '/api/crm/contacts?configId=cfg_a', 'proj_a');
  assert.equal(r.status, 200);
  assert.match(r.raw, /old@a\.test/);
});

test("another project's contact: GET, PUT and DELETE answer 404 and change nothing", async () => {
  reset();
  for (const [m, body] of [['GET'], ['PUT', { email: 'x@x.test' }], ['DELETE']]) {
    const r = await call(m, '/api/crm/contacts/c_b', 'proj_a', body);
    assert.equal(r.status, 404, m);
  }
  assert.equal(contacts.length, 2);
  assert.equal(contacts.find((c) => c.id === 'c_b').email, 'b@b.test');
});

test('no active project is refused, never read or written unscoped', async () => {
  reset();
  for (const [m, url, body] of [
    ['GET', '/api/crm/contacts?configId=cfg_b'],
    ['GET', '/api/crm/contacts/c_b'],
    ['PUT', '/api/crm/contacts/c_b', { email: 'x@x.test' }],
    ['DELETE', '/api/crm/contacts/c_b'],
  ]) {
    const r = await call(m, url, null, body);
    assert.equal(r.status, 400, `${m} ${url}`);
    assert.doesNotMatch(r.raw, /b@b\.test/);
  }
  assert.equal(contacts.length, 2);
  assert.equal(contacts.find((c) => c.id === 'c_b').email, 'b@b.test');
});

test('own contact can still be opened, edited and deleted', async () => {
  reset();
  assert.equal((await call('GET', '/api/crm/contacts/c_a', 'proj_a')).status, 200);
  assert.equal((await call('PUT', '/api/crm/contacts/c_a', 'proj_a', { email: 'n@a.test' })).status, 200);
  assert.equal((await call('DELETE', '/api/crm/contacts/c_a', 'proj_a')).status, 200);
  assert.equal(contacts.length, 1);
});

test('a blank-project contact under the own CRM deletes from its project, not from another', async () => {
  reset();
  contacts.push({ id: 'c_old', crmConfigId: 'cfg_a', projectId: '', email: 'old@a.test' });
  assert.equal((await call('DELETE', '/api/crm/contacts/c_old', 'proj_b')).status, 404);
  assert.ok(contacts.some((c) => c.id === 'c_old'));
  assert.equal((await call('DELETE', '/api/crm/contacts/c_old', 'proj_a')).status, 200);
  assert.ok(!contacts.some((c) => c.id === 'c_old'));
});
