'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1122 — landmine 1. `faq` is a new builder module type, and a type the
 * GENERATED server bundle does not know is coerced to "text" on every page
 * load. This reads lib/builder/template.js, so it is a node-suite test, run
 * after the build (landmine 14).
 */

const template = require('../../lib/builder/template');

test('the server bundle knows faq and does not coerce it to text', () => {
  assert.ok(template.BUILDER_MODULE_TYPES.includes('faq'), 'run `npm run build:builder-template`');
  assert.equal(template.normalizeModuleType('faq'), 'faq');
});

test('a stored page keeps the faq and its items', () => {
  const items = JSON.stringify([{ id: 'a', question: 'Q?', answer: '<p>A</p>' }]);
  const page = template.normalizeBuilderDocument({
    sections: [{ id: 's1', modules: [{ id: 'm1', type: 'faq', settings: { items, firstOpen: 'true' } }] }],
  });
  const modules = page.layoutSections.flatMap((s) => s.modules || []);
  assert.deepEqual(modules.map((m) => m.type), ['faq']);
  assert.equal(modules[0].settings.items, items);
  assert.equal(modules[0].settings.firstOpen, 'true');
});

test('a new faq starts with no items and both switches off', () => {
  const made = template.createEmptyModule('faq');
  assert.equal(made.settings.items, '[]');
  assert.equal(made.settings.firstOpen, 'false');
  assert.equal(made.settings.onlyOneOpen, 'false');
});
