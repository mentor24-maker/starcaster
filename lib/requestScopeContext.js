'use strict';

/**
 * The project and account behind the request being handled right now.
 *
 * The dispatcher (routes/index.js) runs every route inside `runWithScope`, so
 * code far from the request (the activity log is written from ~100 places that
 * never see `req`) can ask who the entry belongs to without every caller being
 * edited. Outside a request (a script, a test) there is no scope: `{}`.
 */

const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

function runWithScope(scope, fn) {
  return storage.run({
    projectId: String(scope?.projectId || '').trim(),
    userId: String(scope?.userId || '').trim(),
  }, fn);
}

function currentScope() {
  return storage.getStore() || {};
}

module.exports = { runWithScope, currentScope };
