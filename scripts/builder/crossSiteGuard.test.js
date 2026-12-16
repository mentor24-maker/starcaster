'use strict';
// SC-1075: a write another website made the browser send is refused.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { isCrossSiteWrite } = require('../../lib/crossSiteGuard');
const { parseJsonBody } = require('../../routes/http');
const { handleRequest } = require('../../routes/index');

const req = (method, headers = {}, extra = {}) => ({ method, headers: { host: 'app.starcaster.pro', ...headers }, ...extra });

test('foreign Origin POST is refused, same-origin POST passes', () => {
  assert.equal(isCrossSiteWrite(req('POST', { origin: 'https://evil.example' }), '/api/admin/platform-users'), true);
  assert.equal(isCrossSiteWrite(req('POST', { origin: 'https://app.starcaster.pro' }), '/api/admin/platform-users'), false);
  assert.equal(isCrossSiteWrite(req('POST', { origin: 'null' }), '/api/invitations'), true);
});
test('no Origin: Sec-Fetch-Site cross-site refused; no headers passes', () => {
  assert.equal(isCrossSiteWrite(req('POST', { 'sec-fetch-site': 'cross-site' }), '/api/invitations'), true);
  assert.equal(isCrossSiteWrite(req('POST', { 'sec-fetch-site': 'same-origin' }), '/api/invitations'), false);
  assert.equal(isCrossSiteWrite(req('POST'), '/api/invitations'), false);
});
test('GET is never refused here', () => {
  assert.equal(isCrossSiteWrite(req('GET', { origin: 'https://evil.example' }), '/api/projects'), false);
});
test('forwarded host counts as own host', () => {
  assert.equal(isCrossSiteWrite(req('POST', { origin: 'https://brandonmarinoff.com', 'x-forwarded-host': 'brandonmarinoff.com' }), '/api/admin/users'), false);
});
test('public routes named in the list still accept cross-site posts', () => {
  for (const p of ['/api/contact', '/api/crm/contact-submit', '/api/public/booking/book', '/api/webhooks/resend/inbound', '/api/admin/auth/login']) {
    assert.equal(isCrossSiteWrite(req('POST', { origin: 'https://client.example' }), p), false, p);
  }
});

test('/api/tasks and non-login admin auth paths are no longer exempt', () => {
  const o = { origin: 'https://evil.example' };
  for (const p of ['/api/tasks', '/api/admin/auth/logout', '/api/admin/auth/me', '/api/admin/auth-new']) {
    assert.equal(isCrossSiteWrite(req('POST', o), p), true, p);
  }
  for (const p of ['/api/admin/auth/login', '/api/admin/auth/forgot-password', '/api/admin/auth/reset-password']) {
    assert.equal(isCrossSiteWrite(req('POST', o), p), false, p);
  }
});

test('the four named routes refuse a foreign Origin and write nothing', async () => {
  const cases = [
    ['POST', '/api/admin/platform-users'],
    ['POST', '/api/projects/abc/delete?purgeAssociated=true'],
    ['POST', '/api/invitations'],
    ['POST', '/api/admin/users'],
  ];
  for (const [method, url] of cases) {
    const r = Object.assign(new EventEmitter(), { method, url, headers: { host: 'app.starcaster.pro', origin: 'https://evil.example', cookie: 'app_session=x' } });
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    await handleRequest(r, res);
    assert.equal(res.statusCode, 403, url);
    assert.match(String(res.body), /CROSS_SITE_REQUEST/, url);
  }
});

test('JSON route refuses a form-encoded body, accepts JSON', async () => {
  await assert.rejects(parseJsonBody({ headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '5' }, body: { a: '1' } }), /must be JSON/);
  await assert.rejects(parseJsonBody({ headers: { 'content-type': 'text/plain' }, body: '{"a":1}' }), /must be JSON/);
  for (const t of ['text/plain; json', 'text/plain;json', 'text/plain; charset=json']) {
    await assert.rejects(parseJsonBody({ headers: { 'content-type': t }, body: '{"a":1}' }), /must be JSON/, t);
  }
  await assert.rejects(parseJsonBody({ headers: { 'content-type': 'text/plain', 'transfer-encoding': 'chunked' }, body: undefined }), /must be JSON/);
  assert.deepEqual(await parseJsonBody({ headers: { 'content-type': 'application/vnd.api+json' }, body: { a: 1 } }), { a: 1 });
  assert.deepEqual(await parseJsonBody({ headers: { 'content-type': 'application/json; charset=utf-8' }, body: { a: 1 } }), { a: 1 });
  assert.deepEqual(await parseJsonBody({ headers: {}, body: { a: 1 } }), { a: 1 });
});

test('a non-JSON body reaches the caller as 415, not 500', async () => {
  const r = Object.assign(new EventEmitter(), { method: 'POST', url: '/api/contact', headers: { host: 'app.starcaster.pro', 'content-type': 'text/plain', 'content-length': '5' }, body: 'hello' });
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  await handleRequest(r, res);
  assert.equal(res.statusCode, 415);
  assert.match(String(res.body), /NOT_JSON/);
});
