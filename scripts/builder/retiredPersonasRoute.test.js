'use strict';

// The old Personas screen's addresses were removed (SC-1106): no route module
// claims /api/personas any more, and the account sign-up robot is gone.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROUTE_MODULES } = require('../../routes/index');

test('no route module answers /api/personas', () => {
  for (const mod of ROUTE_MODULES) {
    const prefixes = (mod && mod.manifest && mod.manifest.prefixes) || [];
    for (const prefix of prefixes) {
      assert.ok(!'/api/personas'.startsWith(prefix) || prefix === '/api/', `${prefix} must not cover /api/personas`);
      assert.notEqual(prefix, '/api/personas');
    }
  }
});

test('the sign-up robot and the old screen file are gone', () => {
  for (const rel of ['lib/xProvisionEngine.js', 'routes/personas.js', 'public/js/personas.js']) {
    assert.equal(fs.existsSync(path.join(__dirname, '../..', rel)), false, rel);
  }
});
