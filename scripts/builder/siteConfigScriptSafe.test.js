'use strict';

/**
 * A project's name is free text, and it is written into a script block on
 * every page of its public site. It must never be able to end that block.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { safeScriptJson } = require('../../lib/safeScriptJson');

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
    end(body) { this.body = String(body ?? ''); },
  };
}

const NASTY = 'x</script><b>&\u2028\u2029z';

test('safeScriptJson escapes <, >, & and the line separators, and still parses back', () => {
  const out = safeScriptJson({ n: NASTY });
  assert.ok(!/[<>&\u2028\u2029]/.test(out), out);
  assert.deepEqual(JSON.parse(out), { n: NASTY });
});

test('a project named "x</script><b>" leaves the settings block as one intact script', async () => {
  const { createPublicSitePageHandlers } = require('../../routes/publicSitePages');
  const h = createPublicSitePageHandlers({
    isRegisteredApiPath: () => false,
    lookupPage: async () => ({ lookup: 'found', page: null }),
    lookupPost: async () => null,
  });
  const res = fakeRes();
  await h.servePublicSiteHtml(
    res,
    { id: 'p-1', name: NASTY, domain: 'example.com' },
    { url: '/', headers: { host: 'example.com' } },
    '/',
  );
  const m = res.body.match(/<script>window\.__SITE_CONFIG__ = ([\s\S]*?);<\/script>/);
  assert.ok(m, 'settings block missing or cut short');
  assert.equal(JSON.parse(m[1]).projectName, NASTY);
  assert.ok(!res.body.includes('x</script><b>'), 'the name reached the page unescaped');
});
