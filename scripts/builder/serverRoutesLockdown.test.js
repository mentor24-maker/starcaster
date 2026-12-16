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
    'http://[::1]/', 'http://[fd00::1]/', 'http://[::ffff:10.0.0.1]/', 'http://[::127.0.0.1]/', 'http://[64:ff9b::a9fe:a9fe]/', 'http://[::ffff:0:a00:1]/', 'http://[2002:7f00:1::]/', 'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/', 'http://2130706433/',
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

test('a public IPv6 address is still allowed', async () => {
  assert.equal(isPrivateAddress('2606:4700:4700::1111'), false);
  assert.equal(isPrivateAddress('64:ff9b::808:808'), false); // NAT64 of 8.8.8.8
});

test('a name with no dot is told to include the full domain', async () => {
  const v = await checkPublicUrl('https://wavecenter/', { lookup: publicLookup });
  assert.equal(v.ok, false);
  assert.match(v.error, /full domain/);
  assert.doesNotMatch(v.error, /private/);
});

// A stand-in for Playwright's context: records the handler, and answers
// route.fetch from a table of address -> { status, location }.
function fakeBrowser(table) {
  const state = { handler: null, ws: null, fetched: [] };
  const context = {
    async route(_p, h) { state.handler = h; },
    async routeWebSocket(_p, h) { state.ws = h; },
  };
  const visit = async (url) => {
    const outcome = { aborted: null, fulfilled: null };
    let current = url;
    const route = {
      request: () => ({ url: () => url, method: () => 'GET' }),
      continue: async () => { outcome.continued = true; },
      abort: async (why) => { outcome.aborted = why; },
      fetch: async (opts = {}) => {
        current = opts.url || current;
        state.fetched.push(current);
        const row = table[current] || { status: 200 };
        return {
          status: () => row.status,
          headers: () => (row.location ? { location: row.location } : {}),
          row, current,
        };
      },
      fulfill: async ({ response }) => { outcome.fulfilled = response.current; },
    };
    await state.handler(route);
    return outcome;
  };
  return { context, state, visit };
}

test('a public address that redirects to a private one is refused and never requested', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  for (const hop of ['http://127.0.0.1:4180/', 'http://169.254.169.254/latest/meta-data', 'http://[::ffff:10.0.0.1]/']) {
    const b = fakeBrowser({ 'https://public.example/': { status: 302, location: hop } });
    await guardBrowserContext(b.context, { lookup: publicLookup });
    const out = await b.visit('https://public.example/');
    assert.equal(out.aborted, 'blockedbyclient', hop);
    assert.equal(out.fulfilled, null, hop);
    assert.deepEqual(b.state.fetched, ['https://public.example/'], 'the private address must never be requested');
  }
});

test('a redirect chain is checked at every hop, relative hops included', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  const b = fakeBrowser({
    'https://a.example/': { status: 301, location: '/next' },
    'https://a.example/next': { status: 302, location: 'https://b.example/final' },
    'https://b.example/final': { status: 200 },
  });
  await guardBrowserContext(b.context, { lookup: publicLookup });
  const out = await b.visit('https://a.example/');
  assert.equal(out.fulfilled, 'https://b.example/final');

  // second hop of the chain goes private
  const c = fakeBrowser({
    'https://a.example/': { status: 301, location: '/next' },
    'https://a.example/next': { status: 302, location: 'http://10.0.0.5/' },
  });
  await guardBrowserContext(c.context, { lookup: publicLookup });
  assert.equal((await c.visit('https://a.example/')).aborted, 'blockedbyclient');
  assert.ok(!c.state.fetched.includes('http://10.0.0.5/'));
});

test('a redirect loop stops instead of running forever', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  const b = fakeBrowser({ 'https://loop.example/': { status: 302, location: 'https://loop.example/' } });
  await guardBrowserContext(b.context, { lookup: publicLookup });
  assert.equal((await b.visit('https://loop.example/')).aborted, 'failed');
});

test('each host is looked up once per guard, and WebSockets are closed', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  let lookups = 0;
  const counting = async () => { lookups += 1; return [{ address: '93.184.216.34' }]; };
  const b = fakeBrowser({});
  await guardBrowserContext(b.context, { lookup: counting });
  await b.visit('https://cdn.example/a.png');
  await b.visit('https://cdn.example/b.js');
  assert.equal(lookups, 1);
  let closed = false;
  b.state.ws({ close: async () => { closed = true; } });
  assert.equal(closed, true);
});

test('a request on a closed context ends quietly instead of throwing', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  const b = fakeBrowser({});
  await guardBrowserContext(b.context, { lookup: publicLookup });
  const route = {
    request: () => ({ url: () => 'https://x.example/', method: () => 'GET' }),
    fetch: async () => { throw new Error('Target closed'); },
    abort: async () => { throw new Error('Target closed'); },
    fulfill: async () => {},
  };
  await b.state.handler(route); // must not throw
});
