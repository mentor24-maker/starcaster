'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1125 — landmine 1. `audio` is a new builder module type, and a type the
 * GENERATED server bundle does not know is coerced to "text" on every page
 * load. Reads lib/builder/template.js, so it is a node-suite test (landmine 14).
 */

const template = require('../../lib/builder/template');

test('the server bundle knows audio and does not coerce it to text', () => {
  assert.ok(template.BUILDER_MODULE_TYPES.includes('audio'), 'run `npm run build:builder-template`');
  assert.equal(template.normalizeModuleType('audio'), 'audio');
});

test('a stored page keeps the audio file, title and transcript', () => {
  const settings = { audioUrl: 'https://blob.example/a.mp3', title: 'Listen', transcript: '<p>Words</p>' };
  const page = template.normalizeBuilderDocument({
    sections: [{ id: 's1', modules: [{ id: 'm1', type: 'audio', settings }] }],
  });
  const modules = page.layoutSections.flatMap((s) => s.modules || []);
  assert.deepEqual(modules.map((m) => m.type), ['audio']);
  assert.equal(modules[0].settings.audioUrl, settings.audioUrl);
  assert.equal(modules[0].settings.title, 'Listen');
  assert.equal(modules[0].settings.transcript, '<p>Words</p>');
});

test('a new audio player starts with no file, title or transcript', () => {
  const made = template.createEmptyModule('audio');
  assert.equal(made.settings.audioUrl, '');
  assert.equal(made.settings.title, '');
  assert.equal(made.settings.transcript, '');
});
