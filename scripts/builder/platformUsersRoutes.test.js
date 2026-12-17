'use strict';

/**
 * SC-1079 — the Admin screen's Edit and Delete reach a real route, and the
 * role rules hold: only an owner grants or changes owner, the last owner and
 * your own account cannot be removed, and a deleted account loses its sign-ins.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

function setup(rows) {
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/routes/admin') || key.includes('/lib/authStore')) delete require.cache[key];
  }
  const store = require('../../lib/authStore');
  const log = { sessionsEnded: [] };
  const pub = (u) => ({ ...u });
  store.listUsers = async () => ({ ok: true, data: rows.map(pub) });
  store.getUserById = async (id) => {
    const u = rows.find((r) => r.id === id);
    return u ? { ok: true, data: pub(u) } : { ok: false, status: 404, error: 'User not found' };
  };
  store.updateUser = async (id, patch) => {
    const u = rows.find((r) => r.id === id);
    Object.assign(u, patch);
    return { ok: true, data: pub(u) };
  };
  store.deleteUser = async (id) => {
    rows.splice(rows.findIndex((r) => r.id === id), 1);
    return { ok: true, data: { deleted: true, id } };
  };
  store.deleteSessionsForUser = async (id) => { log.sessionsEnded.push(id); return { ok: true, status: 200 }; };
  return { admin: require('../../routes/admin'), log };
}

async function call(admin, method, path, authUser, body) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.method = method;
  req.url = path;
  req.headers = { 'content-type': 'application/json' };
  req.authUser = authUser;
  const out = { status: 0, body: '' };
  const res = {
    setHeader() {}, getHeader() {},
    writeHead(s) { out.status = s; return this; },
    set statusCode(s) { out.status = s; }, get statusCode() { return out.status; },
    write(c) { out.body += c; }, end(c) { if (c) out.body += c; },
  };
  const handled = await admin.handle(req, res, path, method);
  return { handled, status: out.status, json: out.body ? JSON.parse(out.body) : {} };
}

const OWNER = { id: 'o1', role: 'owner' };
const ADMIN = { id: 'a1', role: 'admin' };
const rowsFor = () => [
  { id: 'o1', email: 'o1@x.c', name: 'O1', role: 'owner' },
  { id: 'a1', email: 'a1@x.c', name: 'A1', role: 'admin' },
  { id: 'u1', email: 'u1@x.c', name: 'U1', role: 'user' },
];

test('PUT on /api/admin/platform-users/<id> changes the row', async () => {
  const rows = rowsFor();
  const { admin } = setup(rows);
  const r = await call(admin, 'PUT', '/api/admin/platform-users/u1', OWNER, { name: 'New', role: 'admin' });
  assert.equal(r.status, 200);
  assert.equal(rows.find((x) => x.id === 'u1').role, 'admin');
});

test('DELETE removes the account and ends its sign-ins', async () => {
  const rows = rowsFor();
  const { admin, log } = setup(rows);
  const r = await call(admin, 'DELETE', '/api/admin/platform-users/u1', ADMIN);
  assert.equal(r.status, 200);
  assert.ok(!rows.find((x) => x.id === 'u1'));
  assert.deepEqual(log.sessionsEnded, ['u1']);
});

test('an admin cannot grant owner, nor touch an owner', async () => {
  const rows = rowsFor();
  const { admin } = setup(rows);
  assert.equal((await call(admin, 'PUT', '/api/admin/platform-users/u1', ADMIN, { name: 'U1', role: 'owner' })).status, 403);
  assert.equal((await call(admin, 'PUT', '/api/admin/platform-users/o1', ADMIN, { name: 'O1', role: 'user' })).status, 403);
  assert.equal((await call(admin, 'DELETE', '/api/admin/platform-users/o1', ADMIN)).status, 403);
  assert.equal(rows.find((x) => x.id === 'u1').role, 'user');
});

test('the last owner cannot be demoted or deleted, and nobody deletes themselves', async () => {
  const rows = rowsFor();
  const { admin } = setup(rows);
  assert.equal((await call(admin, 'PUT', '/api/admin/platform-users/o1', OWNER, { name: 'O1', role: 'user' })).json.error.code, 'LAST_OWNER');
  assert.equal((await call(admin, 'DELETE', '/api/admin/platform-users/o1', OWNER)).status, 400);
  assert.ok(rows.find((x) => x.id === 'o1'));
});

test('an unknown role is refused; a member is refused entirely', async () => {
  const { admin } = setup(rowsFor());
  assert.equal((await call(admin, 'PUT', '/api/admin/platform-users/u1', OWNER, { name: 'x', role: 'superuser' })).status, 400);
  assert.equal((await call(admin, 'DELETE', '/api/admin/platform-users/a1', { id: 'u1', role: 'user' })).status, 403);
  assert.equal((await call(admin, 'DELETE', '/api/admin/platform-users/a1', { id: 'p', role: 'admin', isProjectAdmin: true })).status, 403);
});
