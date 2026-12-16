'use strict';

// Three old Builder routes make our server do work for the caller: run
// maintenance scripts, and open a browser at a typed address. They are for a
// StarCaster owner or admin only, and the browser refuses private addresses.

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkPublicUrl, isPrivateAddress } = require('../../lib/safeFetchUrl');
const route = require('../../routes/builder');

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('private and internal addresses are refused', async () => {
  const bad = [
    'http://localhost/', 'http://127.0.0.1/', 'http://10.1.2.3/', 'http://192.168.1.5/',
    'http://172.16.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://0.0.0.0/',
    'http://[::1]/', 'http://[fd00::1]/', 'http://[::ffff:10.0.0.1]/', 'http://2130706433/',
    'http://mac-mini.local:4180/', 'http://intranet/', 'http://user:pw@example.com/',
    'file:///etc/passwd', 'ftp://example.com/',
  ];
  for (const url of bad) {
    const v = await checkPublicUrl(url, { lookup: publicLookup });
    assert.equal(v.ok, false, url);
  }
});

test('a public name is allowed, a name that resolves privately is refused', async () => {
  assert.equal((await checkPublicUrl('https://example.com/a', { lookup: publicLookup })).ok, true);
  const priv = async () => [{ address: '93.184.216.34' }, { address: '10.0.0.7' }];
  assert.equal((await checkPublicUrl('https://example.com/', { lookup: priv })).ok, false);
  const none = async () => { throw new Error('ENOTFOUND'); };
  assert.equal((await checkPublicUrl('https://nothing.example/', { lookup: none })).ok, false);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
});

function fakeRes() {
  const res = { statusCode: 0, body: '', setHeader() {}, writeHead(s) { this.statusCode = s; }, end(b) { this.body = String(b || ''); } };
  return res;
}
function fakeReq(user) {
  return { method: 'POST', url: '/', headers: {}, authUser: user, on() {}, projectContext: { project: { id: 'p1' } } };
}

for (const path of [
  '/api/builder/training/acquire',
  '/api/builder/extensions/screenshot-capture',
  '/api/builder/extensions/thumbnail-capture',
]) {
  test(`${path} refuses a site admin and a plain account`, async () => {
    for (const user of [
      { role: 'admin', isProjectAdmin: true },
      { role: 'user' },
      null,
    ]) {
      const res = fakeRes();
      const handled = await route.handle(fakeReq(user), res, path, 'POST');
      assert.equal(handled, true);
      assert.equal(res.statusCode, 403, JSON.stringify(user));
    }
  });
}
