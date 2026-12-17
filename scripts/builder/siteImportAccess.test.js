'use strict';

// SC-1104: Site Import, the Theme Wizard and Site Export are not for every
// signed-in account, and an import's limits have ceilings.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const store = require(path.join(root, 'lib', 'siteImportStore.js'));
const access = require(path.join(root, 'lib', 'siteImportAccess.js'));
const siteImport = require(path.join(root, 'routes', 'siteImport.js'));
const themeWizard = require(path.join(root, 'routes', 'themeWizard.js'));
const siteExport = require(path.join(root, 'routes', 'siteExport.js'));

function fakeRes() {
  return {
    statusCode: 0, body: '',
    setHeader() {},
    end(b) { this.body += b || ''; },
  };
}
function reqAs(role, extra = {}) {
  return {
    method: 'POST', url: '/', headers: { 'x-project-id': 'p1' },
    socket: { remoteAddress: '127.0.0.1' },
    authUser: { id: 'u1', email: 'u@x.test', role, ...extra },
  };
}

test('a plain user-role account is refused from starting an import, building and making a theme', async () => {
  for (const p of ['/api/site-import/jobs', '/api/site-import/jobs/j1/build', '/api/site-import/jobs/j1/theme']) {
    const res = fakeRes();
    assert.equal(await siteImport.handle(reqAs('user'), res, p, 'POST'), true);
    assert.equal(res.statusCode, 403, p);
  }
});

test('a client site admin session is refused even when its role says admin', async () => {
  const res = fakeRes();
  await siteImport.handle(reqAs('admin', { isProjectAdmin: true }), res, '/api/site-import/jobs', 'POST');
  assert.equal(res.statusCode, 403);
});

test('a platform admin is not refused at the door', async () => {
  const res = fakeRes();
  await siteImport.handle(reqAs('admin'), res, '/api/site-import/jobs', 'POST');
  assert.notEqual(res.statusCode, 403);
});

test('a user-role account is refused from every Theme Wizard route that changes anything', async () => {
  const paths = [
    ['POST', '/api/builder/theme-wizard/sessions'],
    ['DELETE', '/api/builder/theme-wizard/sessions/s1'],
    ['POST', '/api/builder/theme-wizard/sessions/s1/generate'],
    ['POST', '/api/builder/theme-wizard/jobs/j1/advance'],
    ['POST', '/api/builder/theme-wizard/candidates/c1/apply'],
    ['POST', '/api/builder/theme-wizard/sessions/s1/revert'],
  ];
  for (const [m, p] of paths) {
    const res = fakeRes();
    await themeWizard.handle(reqAs('user'), res, p, m);
    assert.equal(res.statusCode, 403, `${m} ${p}`);
  }
});

test('export needs a platform admin or a project owner/admin', async () => {
  assert.equal((await access.mayExportProject(reqAs('admin'), 'p1')).ok, true);
  assert.equal((await access.mayExportProject(reqAs('user', { id: '' }), 'p1')).ok, false);
  const res = fakeRes();
  const req = { ...reqAs('user', { id: '' }), method: 'GET', projectContext: { project: { id: 'p1' } } };
  await siteExport.handle(req, res, '/api/site-export/wordpress/summary', 'GET');
  assert.equal(res.statusCode, 403);
});

test('a request for a million pages is stored as the ceiling, and says it was lowered', () => {
  const caps = store.normalizeCaps({ maxPages: 1000000, maxDepth: 3 });
  assert.equal(caps.maxPages, store.CAP_CEILINGS.maxPages);
  assert.equal(caps.maxPages, 500);
  assert.equal(caps.maxDepth, 3);
  assert.deepEqual(store.capsLowered({ maxPages: 1000000, maxDepth: 3 }), ['maxPages']);
  assert.deepEqual(store.capsLowered({ maxPages: 10 }), []);
});
