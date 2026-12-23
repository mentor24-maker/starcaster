'use strict';

// Every route module must export a manifest: logRegistry() in routes/index.js
// reads it at server startup, and a missing one throws an uncaught exception
// (SC-1143 review, PR #1317).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ROUTE_MODULES } = require('../../routes/index.js');

test('every ROUTE_MODULES entry has a manifest with id, label and prefixes', () => {
  assert.ok(ROUTE_MODULES.length > 0);
  for (const mod of ROUTE_MODULES) {
    const m = mod.manifest;
    assert.ok(m, 'a route module has no manifest');
    assert.equal(typeof m.id, 'string', `manifest.id: ${JSON.stringify(m)}`);
    assert.ok(m.id.length > 0);
    assert.equal(typeof m.label, 'string', `manifest.label for ${m.id}`);
    assert.ok(Array.isArray(m.prefixes) && m.prefixes.length > 0, `manifest.prefixes for ${m.id}`);
  }
});
