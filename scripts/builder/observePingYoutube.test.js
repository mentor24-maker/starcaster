'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildYoutubePingUrl } = require('../../lib/youtubePing');

test('the YouTube key check is a 1-unit videos call, never a search', () => {
  const url = new URL(buildYoutubePingUrl('k'));
  assert.equal(url.pathname, '/youtube/v3/videos');
  assert.ok(url.searchParams.get('id'));
  assert.equal(url.searchParams.get('key'), 'k');
});

test('the route builds its request with that helper and needs a platform admin plus a limit', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../routes/observe.js'), 'utf8');
  assert.doesNotMatch(src, /youtube\/v3\/search/);
  const at = src.indexOf("pathname === '/api/observe/ping-youtube'");
  const block = src.slice(at, at + 700);
  assert.match(block, /isPlatformAdmin\(req\)/);
  assert.match(block, /checkEndpointLimit\(req, res, 'observe\.pingYoutube'\)/);
});
