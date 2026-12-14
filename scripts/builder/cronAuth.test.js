'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// SC-1020: only the CRON_SECRET bearer token may authorize a scheduled job.
// The x-vercel-cron header is forgeable and must never authorize anything.
const { isAuthorizedCronRequest } = require('../../routes/index.js');

const PATH = '/api/anthropic-cost/refresh';
const SECRET = 'correct-horse-battery-staple';
const req = (headers) => ({ headers });

function withSecret(value, fn) {
  const prev = process.env.CRON_SECRET;
  if (value === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = value;
  try { fn(); } finally {
    if (prev === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = prev;
  }
}

test('forged x-vercel-cron header alone is refused, whatever CRON_SECRET is', () => {
  for (const s of [undefined, '', SECRET]) {
    withSecret(s, () => assert.equal(isAuthorizedCronRequest(req({ 'x-vercel-cron': '1' }), PATH), false));
  }
});

test('correct bearer secret is accepted', () => {
  withSecret(SECRET, () => assert.equal(isAuthorizedCronRequest(req({ authorization: `Bearer ${SECRET}` }), PATH), true));
});

test('wrong, different-length, unprefixed and empty headers are refused', () => {
  withSecret(SECRET, () => {
    for (const h of [`Bearer ${SECRET.replace(/.$/, 'X')}`, `Bearer ${SECRET}extra`, 'Bearer short', SECRET, '', 'Bearer ']) {
      assert.equal(isAuthorizedCronRequest(req({ authorization: h }), PATH), false, h);
    }
    assert.equal(isAuthorizedCronRequest(req({}), PATH), false);
  });
});

test('unset or blank CRON_SECRET refuses everything, including an empty Bearer', () => {
  for (const s of [undefined, '', '   ']) {
    withSecret(s, () => {
      assert.equal(isAuthorizedCronRequest(req({ authorization: 'Bearer ' }), PATH), false);
      assert.equal(isAuthorizedCronRequest(req({ authorization: 'Bearer x' }), PATH), false);
    });
  }
});

test('a path outside CRON_PATHS is refused even with the right secret', () => {
  withSecret(SECRET, () => assert.equal(isAuthorizedCronRequest(req({ authorization: `Bearer ${SECRET}` }), '/api/projects'), false));
});
