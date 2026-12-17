'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/**
 * SC-911 — landmine 1. `booking-calendar` is a new builder module type, and a
 * type the GENERATED server bundle does not know is coerced to "text" on every
 * page load: a client's booking page would quietly become an empty text block.
 * This reads lib/builder/template.js, the generated bundle, so it is a
 * node-suite test, run after the build (landmine 14).
 */

const template = require('../../lib/builder/template');

const TYPE = 'news-headlines';

test('the server bundle knows news-headlines and does not coerce it to text', () => {
  assert.ok(template.BUILDER_MODULE_TYPES.includes(TYPE), 'run `npm run build:builder-template`');
  assert.equal(template.normalizeModuleType(TYPE), TYPE);
});

test('a stored page keeps the module and its feed list', () => {
  const feeds = JSON.stringify([{ url: 'https://a.test/rss', source: 'A', topic: '' }]);
  const page = template.normalizeBuilderDocument({
    sections: [{ id: 's1', modules: [{ id: 'm1', type: TYPE, settings: { feeds, count: '8' } }] }],
  });
  const modules = page.layoutSections.flatMap((s) => s.modules || []);
  assert.deepEqual(modules.map((m) => m.type), [TYPE]);
  assert.equal(modules[0].settings.feeds, feeds);
});

test('a new module starts with no feeds and six headlines', () => {
  const made = template.createEmptyModule(TYPE);
  assert.equal(made.settings.feeds, '[]');
  assert.equal(made.settings.count, '6');
});
