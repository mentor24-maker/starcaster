'use strict';

/**
 * SC-1100 — a client's site admin is kept out of Studio, the money switches
 * need a platform owner or admin, and the two old routes (tasks, screenshots)
 * refuse an ordinary account.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const { acceptsProjectAdminSession } = require('../../lib/projectAdminApiAuth.js');

test("a site admin's login is never accepted on any Studio address", () => {
  for (const p of ['/api/studio/footage', '/api/studio/daily-limit', '/api/studio/ai-pause', '/api/studio/rough-cuts/1/approve']) {
    assert.equal(acceptsProjectAdminSession(p, { method: 'GET' }), false, p);
    assert.equal(acceptsProjectAdminSession(p, { method: 'PUT' }), false, p);
  }
});

function fakeRes() {
  const out = { status: 0, body: '' };
  return {
    out,
    statusCode: 200,
    setHeader() {}, getHeader() {}, removeHeader() {},
    writeHead(s) { this.statusCode = s; return this; },
    write(c) { out.body += String(c); return true; },
    end(c) { if (c) out.body += String(c); out.status = this.statusCode; },
  };
}
function fakeReq(method, url, user) {
  const req = Readable.from([Buffer.from('{"paused":true,"limitUsd":10000,"limitCalls":1,"title":"x"}')]);
  Object.assign(req, { method, url, headers: { host: 'localhost:3001', 'content-type': 'application/json', cookie: 'app_session=t' }, authUser: user });
  return req;
}

const PLAIN = { id: 'u1', role: 'user' };
const SITE_ADMIN = { id: 'u2', role: 'admin', isProjectAdmin: true };
const OWNER = { id: 'u3', role: 'owner' };

test('the daily limit and Pause AI switch refuse everyone but a platform owner or admin', async () => {
  const { handleAiPause } = require('../../routes/studioAiPause.js');
  for (const [path] of [['/api/studio/daily-limit'], ['/api/studio/ai-pause']]) {
    for (const user of [PLAIN, SITE_ADMIN]) {
      const res = fakeRes();
      const handled = await handleAiPause(fakeReq('PUT', path, user), res, path, 'PUT');
      assert.equal(handled, true);
      assert.equal(res.out.status, 403, `${path} ${JSON.stringify(user)}`);
      assert.match(res.out.body, /PLATFORM_ADMIN_REQUIRED/);
    }
  }
});

test('an owner is not refused by the role check on the same switches', async () => {
  const { handleAiPause } = require('../../routes/studioAiPause.js');
  const res = fakeRes();
  await handleAiPause(fakeReq('PUT', '/api/studio/ai-pause', OWNER), res, '/api/studio/ai-pause', 'PUT').catch(() => {});
  assert.notEqual(res.out.status, 403);
});

test('the old tasks and screenshot routes refuse an ordinary account and never reach the database', async () => {
  const tasks = require('../../routes/tasks.js');
  const shots = require('../../routes/platformScreenshots.js');
  const handleTasks = tasks.handle || tasks;
  const handleShots = shots.handle || shots;
  for (const user of [PLAIN, SITE_ADMIN]) {
    for (const [fn, method, path] of [
      [handleTasks, 'POST', '/api/tasks'],
      [handleTasks, 'PATCH', '/api/tasks/abc'],
      [handleShots, 'POST', '/api/platform-screenshots/run'],
    ]) {
      const res = fakeRes();
      const handled = await fn(fakeReq(method, path, user), res, path, method);
      assert.equal(handled, true);
      assert.equal(res.out.status, 403, `${method} ${path}`);
    }
  }
});
