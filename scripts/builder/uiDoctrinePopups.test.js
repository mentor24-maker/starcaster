'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { p1Problems } = require('../check_ui_doctrine.cjs');

/** P1 (Alphire UX 9, SC-1181): no browser pop-up in an admin file. */

test('flags confirm(), window.confirm(), prompt() and alert() in an admin script', () => {
  const src = [
    "if (!confirm('Delete it?')) return;",
    "if (!window.confirm('Delete it?')) return;",
    "const v = prompt('Name');",
    "alert('Saved');",
  ].join('\n');
  assert.equal(p1Problems('public/js/messaging.js', src).length, 4);
});

test('flags a pop-up in a React admin panel', () => {
  assert.equal(p1Problems('components/foo/foo-panel.tsx', "if (confirm('x')) go();").length, 1);
});

test('passes the shared dialog, comments and similar names', () => {
  const src = [
    "if (!(await App.components.confirmDialog({ title: 'a' }))) return;",
    "const x = await App.components.promptDialog({ title: 'a' });",
    '// confirm( was the old way',
    ' * prompt() boxes',
    'const ok = userConfirm(1);',
    'obj.alert(1);',
  ].join('\n');
  assert.deepEqual(p1Problems('public/js/messaging.js', src), []);
});

test('leaves the Builder alone (rule 11.1) and files it does not cover', () => {
  assert.deepEqual(p1Problems('public/js/builder.js', "confirm('x')"), []);
  assert.deepEqual(p1Problems('public/js/richtext.js', "prompt('x')"), []);
  assert.deepEqual(p1Problems('components/builder/confirm-page-delete.tsx', "window.confirm('x')"), []);
  assert.deepEqual(p1Problems('components/foo/foo.test.tsx', "window.confirm('x')"), []);
  assert.deepEqual(p1Problems('lib/other.js', "confirm('x')"), []);
});
