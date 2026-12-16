'use strict';

/**
 * POST /api/contacts/accept-project-invite when joining the project fails:
 * the person is told, and the link goes back to pending (SC-1059).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const saved = new Map();
function swap(relative, exports) {
  const file = require.resolve(`../../${relative}`);
  if (!saved.has(file)) saved.set(file, require.cache[file]);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

let calls;
let joinImpl;
let reopenImpl;
let acceptImpl;

function loadRoute() {
  const real = require('../../lib/contactProjectInvitationsStore.js');
  swap('lib/contactProjectInvitationsStore.js', {
    ...real,
    acceptContactProjectInvitation: async (...a) => { calls.accept.push(a); return acceptImpl(); },
    reopenAcceptedContactProjectInvitation: async (id) => { calls.reopen.push(id); return reopenImpl(); },
  });
  const realProjects = require('../../lib/projectsStore.js');
  swap('lib/projectsStore.js', {
    ...realProjects,
    addMemberToProject: async (...a) => { calls.join.push(a); return joinImpl(); },
  });
  const file = require.resolve('../../routes/contacts.js');
  delete require.cache[file];
  return require(file);
}

async function post(route, authUser) {
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    end(body) { this.body = body; },
  };
  const req = { method: 'POST', url: '/api/contacts/accept-project-invite', body: { token: 'tok' }, authUser, headers: {} };
  await route.handle(req, res, '/api/contacts/accept-project-invite', 'POST');
  return { status: res.statusCode, json: JSON.parse(res.body) };
}

const USER = { id: 'u1', email: 'invited@example.com' };

test.beforeEach(() => {
  calls = { accept: [], reopen: [], join: [] };
  acceptImpl = () => ({ ok: true, status: 200, data: { projectId: 'p1', invitation: { id: 'cpi_1' } } });
  reopenImpl = () => ({ ok: true, status: 200 });
  joinImpl = () => ({ ok: true, status: 200 });
});
test.after(() => {
  for (const [file, prev] of saved.entries()) {
    if (prev) require.cache[file] = prev; else delete require.cache[file];
  }
  delete require.cache[require.resolve('../../routes/contacts.js')];
});

test('no signed-in user: nothing is written', async () => {
  const r = await post(loadRoute(), { email: 'x@example.com' });
  assert.equal(r.status, 401);
  assert.equal(calls.accept.length, 0);
});

test('a failed membership write is reported and the link goes back to pending', async () => {
  joinImpl = () => ({ ok: false, status: 500, error: 'db down' });
  const r = await post(loadRoute(), USER);
  assert.equal(r.status, 500);
  assert.equal(r.json.error.code, 'INVITE_JOIN_FAILED');
  assert.match(r.json.error.message, /Try the invitation link again/);
  assert.deepEqual(calls.reopen, ['cpi_1']);
});

test('a membership write that throws is reported and the link goes back to pending', async () => {
  joinImpl = () => { throw new Error('boom'); };
  const r = await post(loadRoute(), USER);
  assert.equal(r.status, 500);
  assert.equal(r.json.error.code, 'INVITE_JOIN_FAILED');
  assert.deepEqual(calls.reopen, ['cpi_1']);
});

test('when the link cannot be reopened, the reply does not promise a retry', async () => {
  joinImpl = () => ({ ok: false, status: 500, error: 'db down' });
  reopenImpl = () => ({ ok: false, status: 500, error: 'db down' });
  const r = await post(loadRoute(), USER);
  assert.equal(r.status, 500);
  assert.doesNotMatch(r.json.error.message, /Try the invitation link again/);
  assert.match(r.json.error.message, /new invitation/);
});

test('a successful join answers 200 and does not reopen the link', async () => {
  const r = await post(loadRoute(), USER);
  assert.equal(r.status, 200);
  assert.equal(calls.reopen.length, 0);
});
