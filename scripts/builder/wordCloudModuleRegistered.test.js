'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1147 — landmine 1. `word-cloud` is a new builder module type, and a type
 * the GENERATED server bundle does not know is coerced to "text" on every page
 * load. This reads lib/builder/template.js, so it is a node-suite test, run
 * after the build (landmine 14).
 */

const template = require('../../lib/builder/template');

test('the server bundle knows word-cloud and does not coerce it to text', () => {
  assert.ok(template.BUILDER_MODULE_TYPES.includes('word-cloud'), 'run `npm run build:builder-template`');
  assert.equal(template.normalizeModuleType('word-cloud'), 'word-cloud');
});

test('a stored page keeps the word cloud and its words', () => {
  const words = JSON.stringify([{ id: 'a', text: 'Ideas', weight: 7 }]);
  const page = template.normalizeBuilderDocument({
    sections: [{ id: 's1', modules: [{ id: 'm1', type: 'word-cloud', settings: { words, font: 'Lobster' } }] }],
  });
  const modules = page.layoutSections.flatMap((s) => s.modules || []);
  assert.deepEqual(modules.map((m) => m.type), ['word-cloud']);
  assert.equal(modules[0].settings.words, words);
  assert.equal(modules[0].settings.font, 'Lobster');
});

test('a new word cloud starts with five placeholder words', () => {
  const made = template.createEmptyModule('word-cloud');
  assert.equal(JSON.parse(made.settings.words).length, 5);
  assert.equal(made.settings.font, 'Montserrat');
});
