'use strict';

/**
 * SC-1086 — saved redirects (Settings > Redirects) must be answered on the path
 * the LIVE site uses. Vercel runs server.js as the entry point (SC-946), so
 * middleware.mjs never sees a live request; only server.js's call to the
 * database-backed resolveRedirect makes a saved redirect work.
 *
 * This is a wiring check: it fails if server.js stops reading the saved
 * redirects, or reads them AFTER the page has already been sent.
 */

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

test('package.json starts the live site from server.js', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.main, 'server.js');
});

test('server.js answers saved redirects before it sends a public page', () => {
  assert.match(server, /require\('\.\/lib\/siteRedirectsStore'\)/, 'server.js must use the database-backed store');
  const read = server.indexOf('resolveRedirect(host, pagePath)');
  const page = server.indexOf('await handleRequest(req, res);', read);
  assert.ok(read > 0, 'server.js must call resolveRedirect for public pages');
  assert.ok(page > read, 'the redirect must be looked up before the page handler runs');
  assert.match(server.slice(read, page), /writeHead\(301/, 'a hit must answer 301');
});

test('server.js does not use the code-only table, which would ignore saved redirects', () => {
  assert.doesNotMatch(server, /lib\/siteRedirects\.mjs|resolveSiteRedirect/);
});
