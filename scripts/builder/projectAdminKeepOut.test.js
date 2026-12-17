'use strict';

/**
 * Every address the contacts file serves is closed to a client's site admin
 * (SC-1103). The keep-out list is written by hand, so this reads the addresses
 * out of routes/contacts.js itself: a new one added there has to be closed, or
 * named below as deliberately open, before this passes.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { acceptsProjectAdminSession } = require('../../lib/projectAdminApiAuth');

const CONTACTS_FILE = path.join(__dirname, '..', '..', 'routes', 'contacts.js');
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

// The public contact form on a site. It takes a message from anybody and hands
// nothing back, and acceptsProjectAdminSession names it on its own.
const DELIBERATELY_OPEN = ['/api/contact'];

function addressesServed() {
  const source = fs.readFileSync(CONTACTS_FILE, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  // Quoted ('/api/segments') and as a pattern (/^\/api\/segments\/…/).
  const quoted = [...source.matchAll(/['"`](\/api\/[a-z0-9/-]+)/gi)].map((m) => m[1]);
  const patterns = [...source.matchAll(/\\\/api((?:\\\/[a-z0-9-]+)+)/gi)]
    .map((m) => `/api${m[1].replace(/\\\//g, '/')}`);
  return [...new Set([...quoted, ...patterns])];
}

for (const address of ['/api/segments', '/api/campaigns', '/api/contact-personas']) {
  test(`a site admin's sign-in is not accepted at ${address}, or at anything under it`, () => {
    for (const method of METHODS) {
      for (const pathname of [address, `${address}/`, `${address}/abc123`, `${address}/abc123/more`]) {
        assert.equal(acceptsProjectAdminSession(pathname, { method }), false, `${method} ${pathname}`);
      }
    }
  });
}

test('every address the contacts file serves is closed to a site admin, or named here as open', () => {
  const addresses = addressesServed();
  // If the reading breaks, say so rather than passing on an empty list.
  for (const known of ['/api/contacts', '/api/segments', '/api/campaigns', '/api/contact-personas', '/api/contact']) {
    assert.ok(addresses.includes(known), `could not find ${known} in routes/contacts.js; this test is reading it wrongly`);
  }
  const open = addresses.filter((address) => !DELIBERATELY_OPEN.includes(address)
    && METHODS.some((method) => acceptsProjectAdminSession(address, { method })));
  assert.deepEqual(open, [], 'close these in PROJECT_ADMIN_SESSION_DENY_PREFIXES (lib/projectAdminApiAuth.js)');
});

test('what a site admin does need still accepts their sign-in', () => {
  for (const [pathname, method] of [
    ['/api/blog/posts', 'POST'],
    ['/api/assets', 'GET'],
    ['/api/builder/pages', 'GET'],
    ['/api/crm/contacts', 'GET'],
  ]) {
    assert.equal(acceptsProjectAdminSession(pathname, { method }), true, `${method} ${pathname}`);
  }
});
