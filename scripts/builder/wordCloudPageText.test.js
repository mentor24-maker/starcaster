'use strict';

// Word cloud Discovery, web pages (SC-1149): the page reader and its route.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('stream');
const { readWebPage, htmlText, readAddresses, PAGE_TEXT_MAX } = require('../../lib/wordCloudPageText');
const route = require('../../routes/wordCloudPageText');
const { ROUTE_MODULES } = require('../../routes/index');
const { LIMITS } = require('../../lib/rateLimiter');
const { assertFastOnHostileInput } = require('./timingGuard');

const PATH = '/api/builder/word-cloud-pages';
const PUBLIC = [{ address: '93.184.216.34', family: 4 }];
const lookupPublic = async () => PUBLIC;

/** A fetch that answers from a table of address → { status, type, body, location }, and records what it was asked. */
function web(table) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    const hit = table[url];
    if (!hit) throw new Error(`no answer for ${url}`);
    const headers = new Headers();
    if (hit.type) headers.set('content-type', hit.type);
    if (hit.location) headers.set('location', hit.location);
    return new Response(hit.body ?? '', { status: hit.status ?? 200, headers });
  };
  return { fetchImpl, asked };
}
const read = (address, table, extra = {}) => readWebPage(address, { fetchImpl: web(table).fetchImpl, lookup: lookupPublic, ...extra });

test('a page is read as its words, without markup, scripts, nav or footer', async () => {
  const html = '<html><head><title>T</title><style>p{}</style></head><body><nav>Menu</nav><h1>Tennis &amp; more</h1><p>Serve <b>and</b> volley.</p><script>var x=1</script><footer>Legal</footer></body></html>';
  const r = await read('https://example.org/a', { 'https://example.org/a': { type: 'text/html; charset=utf-8', body: html } });
  assert.equal(r.problem, undefined);
  assert.match(r.text, /Tennis & more/);
  assert.match(r.text, /Serve and volley\./);
  assert.doesNotMatch(r.text, /Menu|Legal|var x/);
});

test('an inline tag does not split a word, a block tag does', () => {
  assert.equal(htmlText('<span>W</span>elcome'), 'Welcome');
  assert.match(htmlText('<p>one</p><p>two</p>'), /one\s+two/);
});

test('plain text is read as it is; other kinds are refused by name', async () => {
  const ok = await read('https://example.org/t', { 'https://example.org/t': { type: 'text/plain', body: 'hello  there' } });
  assert.equal(ok.text, 'hello there');
  const pdf = await read('https://example.org/p', { 'https://example.org/p': { type: 'application/pdf', body: '%PDF' } });
  assert.match(pdf.problem, /not a web page or plain text/);
});

test('a page that answers with an error, or with nothing to read, says why, never "no keywords"', async () => {
  const gone = await read('https://example.org/x', { 'https://example.org/x': { status: 404, type: 'text/html', body: 'x' } });
  assert.match(gone.problem, /answered 404/);
  const locked = await read('https://example.org/x', { 'https://example.org/x': { status: 403, type: 'text/html', body: 'x' } });
  assert.match(locked.problem, /sign-in or refused/);
  const empty = await read('https://example.org/x', { 'https://example.org/x': { type: 'text/html', body: '<script>1</script>' } });
  assert.match(empty.problem, /no words to read/);
});

test('a very long page says only its first part was read', async () => {
  const body = `${'reef '.repeat(PAGE_TEXT_MAX)}`;
  const r = await read('https://example.org/long', { 'https://example.org/long': { type: 'text/plain', body } });
  assert.equal(r.partial, true);
  assert.equal(r.text.length, PAGE_TEXT_MAX);
});

test('a private or local address is refused, and nothing is requested', async () => {
  for (const address of ['http://localhost:3001/', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/', 'http://printer.local/']) {
    const w = web({});
    const r = await readWebPage(address, { fetchImpl: w.fetchImpl, lookup: lookupPublic });
    assert.match(r.problem, /private or local machine/, address);
    assert.equal(w.asked.length, 0, `${address} must never be requested`);
  }
});

test('a name that points at a private address is refused', async () => {
  const w = web({});
  const r = await readWebPage('https://sneaky.example.org/', { fetchImpl: w.fetchImpl, lookup: async () => [{ address: '10.1.2.3', family: 4 }] });
  assert.match(r.problem, /private or local machine/);
  assert.equal(w.asked.length, 0);
});

test('a public address that redirects to a private one is refused before the private one is requested', async () => {
  const w = web({ 'https://example.org/go': { status: 302, location: 'http://127.0.0.1:3001/admin' } });
  const r = await readWebPage('https://example.org/go', { fetchImpl: w.fetchImpl, lookup: lookupPublic });
  assert.match(r.problem, /private or local machine/);
  assert.deepEqual(w.asked, ['https://example.org/go']);
});

test('a redirect to another public page is followed', async () => {
  const r = await read('https://example.org/old', {
    'https://example.org/old': { status: 301, location: 'https://example.org/new' },
    'https://example.org/new': { type: 'text/plain', body: 'moved here' },
  });
  assert.equal(r.text, 'moved here');
});

test('a page of 200,000 footnote markers is read in about a second, not half a minute', () => {
  const started = Date.now();
  const text = htmlText('ab<sup>1</sup> '.repeat(200000));
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  assert.match(text, /^ab 1/);
});

test('the page reader is fast on every standard hostile input (SC-1160)', () => {
  assertFastOnHostileInput(htmlText, { name: 'htmlText()' });
});

test('a page that cannot be reached, an address too long and a non-address are each named', async () => {
  const down = await readWebPage('https://example.org/down', { fetchImpl: async () => { throw new Error('ECONNRESET'); }, lookup: lookupPublic });
  assert.match(down.problem, /could not be reached/);
  const long = await readWebPage(`https://example.org/${'a'.repeat(2100)}`, {});
  assert.match(long.problem, /too long/);
  const bad = await readWebPage('not an address', {});
  assert.ok(long.problem && bad.problem);
});

test('between 1 and 10 addresses, all strings', () => {
  assert.ok(readAddresses({ addresses: ['https://a.org/'] }).addresses);
  for (const bad of [undefined, {}, { addresses: [] }, { addresses: 'x' }, { addresses: [1] }, { addresses: Array(11).fill('https://a.org/') }]) {
    assert.ok(readAddresses(bad).problem, JSON.stringify(bad));
  }
});

// ── the route ─────────────────────────────────────────────────────────────────
function call({ user = { id: 'u1' }, project = { id: 'p1' }, body = { addresses: ['https://a.org/'] }, readWebPage: reader, ip = '9.9.9.9', method = 'POST' } = {}) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.headers = { 'content-type': 'application/json' };
  req.socket = { remoteAddress: ip };
  req.method = method;
  req.url = PATH;
  req.authUser = user;
  req.projectContext = project ? { project, projects: [project] } : { project: null, projects: [] };
  const res = {
    statusCode: 0, body: '',
    writeHead(code) { this.statusCode = code; }, setHeader() {}, getHeader() {},
    end(chunk) { this.body += chunk || ''; },
  };
  const calls = [];
  const deps = { readWebPage: async (a) => { calls.push(a); return reader ? reader(a) : { address: a, text: 'words' }; } };
  return route.handle(req, res, PATH, method, deps).then((handled) => ({ handled, res, calls, json: res.body ? JSON.parse(res.body) : null }));
}

test('the route has its own module, tried before builder, with its own rate limit key', () => {
  const ids = ROUTE_MODULES.map((m) => m.manifest.id);
  assert.ok(ids.indexOf('word-cloud-pages') >= 0 && ids.indexOf('word-cloud-pages') < ids.indexOf('builder'));
  assert.ok(LIMITS['builder.wordCloudPages'], 'add the key to lib/rateLimiter.js LIMITS');
});

test('a caller who is not signed in is refused and no page is opened', async () => {
  const r = await call({ user: null });
  assert.equal(r.res.statusCode, 401);
  assert.equal(r.calls.length, 0);
});

test('a request with no active project, or the wrong method, is refused', async () => {
  const none = await call({ project: null });
  assert.equal(none.res.statusCode, 400);
  assert.equal(none.calls.length, 0);
  const get = await call({ method: 'GET' });
  assert.equal(get.res.statusCode, 405);
});

test('other paths are not this route\'s', async () => {
  const handled = await route.handle({}, {}, '/api/builder/pages', 'POST');
  assert.equal(handled, false);
});

test('a bad list of addresses is refused whole', async () => {
  const r = await call({ body: { addresses: [] } });
  assert.equal(r.res.statusCode, 400);
  assert.equal(r.calls.length, 0);
});

test('one answer per address, in order, and one bad address does not stop the others', async () => {
  const r = await call({
    body: { addresses: ['https://a.org/', 'http://127.0.0.1/', 'https://c.org/'] },
    readWebPage: (a) => (a.includes('127') ? { address: a, problem: 'points to a private or local machine, so it was not read' } : { address: a, text: 'ok' }),
  });
  assert.equal(r.res.statusCode, 200);
  assert.deepEqual(r.json.data.pages.map((p) => p.address), ['https://a.org/', 'http://127.0.0.1/', 'https://c.org/']);
  assert.match(r.json.data.pages[1].problem, /private or local/);
});

test('the route, end to end, refuses a private address with the real reader', async () => {
  const req = Readable.from([Buffer.from(JSON.stringify({ addresses: ['http://localhost:3001/'] }))]);
  req.headers = { 'content-type': 'application/json' };
  req.socket = { remoteAddress: '8.8.8.8' };
  req.authUser = { id: 'u1' };
  req.projectContext = { project: { id: 'p1' }, projects: [{ id: 'p1' }] };
  const res = { statusCode: 0, body: '', writeHead(c) { this.statusCode = c; }, setHeader() {}, getHeader() {}, end(c) { this.body += c || ''; } };
  await route.handle(req, res, PATH, 'POST');
  const pages = JSON.parse(res.body).data.pages;
  assert.match(pages[0].problem, /private or local machine/);
});
