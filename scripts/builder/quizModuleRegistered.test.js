'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * SC-1121 — landmine 1. `quiz` is a new builder module type, and a type the
 * GENERATED server bundle does not know is coerced to "text" on every page
 * load: a client's quiz would quietly become a text block. This reads
 * lib/builder/template.js, so it is a node-suite test, run after the build
 * (landmine 14).
 */

const template = require('../../lib/builder/template');

test('the server bundle knows quiz and does not coerce it to text', () => {
  assert.ok(template.BUILDER_MODULE_TYPES.includes('quiz'), 'run `npm run build:builder-template`');
  assert.equal(template.normalizeModuleType('quiz'), 'quiz');
});

test('a stored page keeps the quiz and its questions', () => {
  const questions = JSON.stringify([{ id: 'a', question: 'Q?', answers: ['x', 'y'], correct: 1 }]);
  const page = template.normalizeBuilderDocument({
    sections: [{ id: 's1', modules: [{ id: 'm1', type: 'quiz', settings: { questions } }] }],
  });
  const modules = page.layoutSections.flatMap((s) => s.modules || []);
  assert.deepEqual(modules.map((m) => m.type), ['quiz']);
  assert.equal(modules[0].settings.questions, questions);
});

test('a new quiz starts with no questions', () => {
  const made = template.createEmptyModule('quiz');
  assert.equal(made.settings.questions, '[]');
});
