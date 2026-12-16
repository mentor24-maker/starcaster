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

test('documentation and relay IPv4 ranges are refused', async () => {
  for (const ip of ['192.0.2.1', '198.51.100.7', '203.0.113.9', '192.88.99.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  assert.equal(isPrivateAddress('203.0.114.1'), false);
});

// A stand-in for fetch(): address -> { status, location }
function fakeFetch(table, seen = []) {
  return async (url) => {
    seen.push(url);
    const row = table[url] || { status: 200 };
    return {
      status: row.status,
      headers: { get: (k) => (k.toLowerCase() === 'location' ? row.location || null : null) },
      body: { cancel: async () => {} },
    };
  };
}

test('resolvePublicRedirects returns the FINAL address so the page reports where it really is', async () => {
  const { resolvePublicRedirects } = require('../../lib/safeFetchUrl');
  const fetchImpl = fakeFetch({
    'http://a.example/': { status: 301, location: 'https://a.example/' },
    'https://a.example/': { status: 302, location: '/en/' },
    'https://a.example/en/': { status: 200 },
  });
  const v = await resolvePublicRedirects('http://a.example/', { lookup: publicLookup, fetchImpl });
  assert.equal(v.ok, true);
  assert.equal(v.url, 'https://a.example/en/');
});

test('resolvePublicRedirects refuses a redirect to a private address and never requests it', async () => {
  const { resolvePublicRedirects } = require('../../lib/safeFetchUrl');
  const seen = [];
  const fetchImpl = fakeFetch({ 'https://a.example/': { status: 302, location: 'http://169.254.169.254/latest/' } }, seen);
  const v = await resolvePublicRedirects('https://a.example/', { lookup: publicLookup, fetchImpl });
  assert.equal(v.ok, false);
  assert.deepEqual(seen, ['https://a.example/']);
  // a private starting address is refused before any request
  const seen2 = [];
  assert.equal((await resolvePublicRedirects('http://10.0.0.1/', { lookup: publicLookup, fetchImpl: fakeFetch({}, seen2) })).ok, false);
  assert.deepEqual(seen2, []);
});

test('resolvePublicRedirects stops on a loop', async () => {
  const { resolvePublicRedirects } = require('../../lib/safeFetchUrl');
  const fetchImpl = fakeFetch({ 'https://l.example/': { status: 302, location: 'https://l.example/' } });
  const v = await resolvePublicRedirects('https://l.example/', { lookup: publicLookup, fetchImpl });
  assert.equal(v.ok, false);
});

test('a redirect that turns POST into GET sends no body and no body headers', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  const calls = [];
  let handler;
  await guardBrowserContext({ route: async (_p, h) => { handler = h; } }, { lookup: publicLookup });
  const route = {
    request: () => ({
      url: () => 'https://a.example/form', method: () => 'POST',
      headers: () => ({ 'content-type': 'application/json', 'content-length': '9', accept: '*/*' }),
    }),
    fetch: async (opts = {}) => {
      calls.push(opts);
      return calls.length === 1
        ? { status: () => 303, headers: () => ({ location: '/done' }) }
        : { status: () => 200, headers: () => ({}) };
    },
    fulfill: async () => {},
    abort: async () => {},
  };
  await handler(route);
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].postData.length, 0);
  assert.deepEqual(calls[1].headers, { accept: '*/*' });
});

test('the training script run has a time limit', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../routes/builder.js'), 'utf8');
  assert.match(src, /import:training-context:apply', \{ timeout: /);
});

// ---- Round 4: Site Import worker downloads, method across hops, order ----

function fakeFetchTable(table, seen = []) {
  return async (url, opts = {}) => {
    seen.push({ url, ua: opts.headers && opts.headers['user-agent'] });
    const row = table[url] || { status: 200 };
    return {
      status: row.status, ok: row.status >= 200 && row.status < 300,
      headers: { get: (k) => (k.toLowerCase() === 'location' ? row.location || null : null) },
      body: { cancel: async () => {} },
    };
  };
}

test('fetchPublic never requests an asset whose address is private', async () => {
  const { fetchPublic } = require('../../lib/safeFetchUrl');
  for (const url of ['http://169.254.169.254/latest/meta-data', 'http://127.0.0.1:4180/x.png', 'http://[::1]/a.png']) {
    const seen = [];
    await assert.rejects(fetchPublic(url, { lookup: publicLookup, fetchImpl: fakeFetchTable({}, seen) }), /private or internal/);
    assert.deepEqual(seen, [], url);
  }
});

test('fetchPublic refuses an asset that redirects to a private address, without requesting it', async () => {
  const { fetchPublic } = require('../../lib/safeFetchUrl');
  const seen = [];
  const fetchImpl = fakeFetchTable({ 'https://cdn.example/a.png': { status: 302, location: 'http://10.0.0.5/secret.png' } }, seen);
  await assert.rejects(fetchPublic('https://cdn.example/a.png', { lookup: publicLookup, fetchImpl }), /private or internal/);
  assert.deepEqual(seen.map((s) => s.url), ['https://cdn.example/a.png']);
});

test('fetchPublic follows public redirects, sends the headers, and stops on a loop', async () => {
  const { fetchPublic } = require('../../lib/safeFetchUrl');
  const seen = [];
  const res = await fetchPublic('http://a.example/p.png', {
    lookup: publicLookup,
    headers: { 'user-agent': 'UA-1' },
    fetchImpl: fakeFetchTable({
      'http://a.example/p.png': { status: 301, location: 'https://a.example/p.png' },
      'https://a.example/p.png': { status: 200 },
    }, seen),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(seen.map((s) => s.url), ['http://a.example/p.png', 'https://a.example/p.png']);
  assert.ok(seen.every((s) => s.ua === 'UA-1'));
  await assert.rejects(
    fetchPublic('https://l.example/', { lookup: publicLookup, fetchImpl: fakeFetchTable({ 'https://l.example/': { status: 302, location: 'https://l.example/' } }) }),
    /too many times/,
  );
});

test('resolvePublicRedirects sends the capture user agent', async () => {
  const { resolvePublicRedirects } = require('../../lib/safeFetchUrl');
  const seen = [];
  await resolvePublicRedirects('https://m.example/', { lookup: publicLookup, userAgent: 'UA-2', fetchImpl: fakeFetchTable({}, seen) });
  assert.equal(seen[0].ua, 'UA-2');
});

test('POST -> 303 -> GET -> 307 keeps the GET and sends no body again', async () => {
  const { guardBrowserContext } = require('../../lib/safeFetchUrl');
  const calls = [];
  let handler;
  await guardBrowserContext({ route: async (_p, h) => { handler = h; } }, { lookup: publicLookup });
  const rows = [
    { status: () => 303, headers: () => ({ location: '/a' }) },
    { status: () => 307, headers: () => ({ location: '/b' }) },
    { status: () => 200, headers: () => ({}) },
  ];
  const route = {
    request: () => ({ url: () => 'https://a.example/form', method: () => 'POST', headers: () => ({ 'content-type': 'x', accept: '*/*' }) }),
    fetch: async (opts = {}) => { calls.push(opts); return rows[calls.length - 1]; },
    fulfill: async () => {},
    abort: async () => {},
  };
  await handler(route);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].method, 'GET', 'the 307 must not turn it back into the original POST');
  assert.equal(calls[2].postData.length, 0);
});

test('the capture routes check the address, then count the limit, then follow redirects', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../routes/builder.js'), 'utf8');
  for (const name of ['screenshotTarget', 'thumbnailTarget']) {
    const a = src.indexOf(`${name}Check = await checkPublicUrl`);
    const b = src.indexOf("checkEndpointLimit(req, res, 'builder.capture')", a);
    const c = src.indexOf(`${name} = await resolvePublicRedirects`, a);
    assert.ok(a > 0 && b > a && c > b, name);
  }
});

test('the Site Import worker downloads assets and site files only through the public-address check', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../scripts/site_import_worker.mjs'), 'utf8');
  assert.match(src, /fetchPublic\(asset\.originalUrl/);
  assert.doesNotMatch(src, /\bfetch\(asset\.originalUrl/);
  assert.match(src, /fetchSitemapUrls\(fetchSiteText/);
  assert.match(src, /parseRobots\(await fetchSiteText/);
});
