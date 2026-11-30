'use strict';

/**
 * SC-946: robots.txt and sitemap.xml answered a bare "Not found" on every
 * client custom domain, though the code that builds them (SC-936) worked.
 *
 * Production runs server.js (Vercel's build: "Using server.js as the root
 * entrypoint"), and server.js sent every client-domain address with a file
 * extension to its static-file server over public/, where neither file
 * exists. middleware.mjs had been taught the two paths, but middleware is not
 * what decides a live request here.
 *
 * The first block tests the rule; the second starts the real server.js and
 * asks it, because the rule is only worth anything if server.js uses it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');

const { nonApiRequestRoute } = require('../../lib/nonApiRequestRoute');
const { isSystemHost } = require('../../lib/publicSiteHosts');

const route = (host, pathname) => nonApiRequestRoute(host, pathname, isSystemHost);

test('a client domain sends its crawl files to the page handler', () => {
  assert.equal(route('brandonmarinoff.com', '/robots.txt'), 'page');
  assert.equal(route('wavecenter.com', '/sitemap.xml'), 'page');
});

test('a client domain still sends other files to the static server', () => {
  assert.equal(route('brandonmarinoff.com', '/styles.css'), 'static');
  assert.equal(route('brandonmarinoff.com', '/foo.txt'), 'static');
  assert.equal(route('brandonmarinoff.com', '/robots.txt.bak'), 'static');
});

test('client pages are unchanged', () => {
  assert.equal(route('brandonmarinoff.com', '/'), 'page');
  assert.equal(route('brandonmarinoff.com', '/about'), 'page');
});

test('the admin host is unchanged: its robots.txt is not a client site file', () => {
  assert.equal(route('app.starcaster.pro', '/robots.txt'), 'static');
  assert.equal(route('app.starcaster.pro', '/sitemap.xml'), 'static');
  assert.equal(route('localhost', '/robots.txt'), 'static');
  assert.equal(route('starcaster-mu.vercel.app', '/sitemap.xml'), 'static');
});

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function get(port, host, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, method: 'GET', headers: { host } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }
    );
    req.on('error', reject);
    req.setTimeout(20000, () => req.destroy(new Error(`timeout on ${host}${pathname}`)));
    req.end();
  });
}

async function waitForServer(port, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server.js exited early (${child.exitCode})`);
    try {
      await get(port, 'localhost', '/api/ping');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error('server.js did not start within 20s');
}

test('server.js hands a client domain\'s robots.txt and sitemap.xml to the page handler', async (t) => {
  const port = await freePort();
  const root = path.join(__dirname, '..', '..');
  // An unreachable database: the page handler cannot find the site, so it
  // answers with its own X-Site-Handler header. What matters is that the
  // request reached it; the static server sets no such header and says
  // "Not found", which is exactly what production said.
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      SUPABASE_URL: 'http://127.0.0.1:9',
      SUPABASE_SERVICE_KEY: 'test-not-a-key',
      SUPABASE_ANON_KEY: 'test-not-a-key',
    },
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  t.after(() => child.kill('SIGKILL'));
  await waitForServer(port, child);

  for (const file of ['/robots.txt', '/sitemap.xml']) {
    const res = await get(port, 'www.brandonmarinoff.com', file);
    assert.ok(
      res.headers['x-site-handler'],
      `${file} on a client domain never reached the page handler: ${res.status} ${JSON.stringify(res.body.slice(0, 40))}`
    );
    assert.notEqual(res.body, 'Not found');
  }

  // Any other file on a client domain is still the static server's.
  const other = await get(port, 'www.brandonmarinoff.com', '/no-such-file.txt');
  assert.equal(other.headers['x-site-handler'], undefined);
  assert.equal(other.status, 404);
});
