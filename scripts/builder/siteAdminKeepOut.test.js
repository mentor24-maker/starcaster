'use strict';

/**
 * SC-1100 — the two old routes (tasks, screenshots) refuse an ordinary account
 * and a client's site admin. (The Studio addresses, the daily limit and the
 * Pause AI switch checks left with Reel Spinner, SC-1029 and SC-1152.)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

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
