'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { h1Problems } = require('../check_ui_doctrine.cjs');

/** H1 (Alphire UX 4.1 to 4.3, SC-1174): an admin screen's title row. */

test('passes a plain h1 title with a short line under it', () => {
  const src = '<div class="page-heading-row"><div class="page-heading-title"><h1>Settings</h1>' +
    '<p class="page-heading-desc">Project settings.</p></div></div>';
  assert.deepEqual(h1Problems(src), []);
});

test('flags a title row whose title is an h2', () => {
  const out = h1Problems('<div class="page-heading-row"><h2>Settings</h2></div>');
  assert.equal(out.length, 1);
  assert.match(out[0].why, /<h2>/);
});

test('flags a title row with a trail whose title is still an h2', () => {
  const src = '<div class="page-heading-row"><div class="page-heading-title"><nav class="page-trail">A</nav><h2>X</h2></div></div>';
  assert.equal(h1Problems(src).length, 1);
});

test('flags a "Parent: Child" title', () => {
  const out = h1Problems('<h1>Contacts: Settings</h1>');
  assert.equal(out.length, 1);
  assert.match(out[0].why, /Parent: Child/);
});

test('does not flag a title built in code with a placeholder', () => {
  assert.deepEqual(h1Problems('<h1>Channels: ${name}</h1>'), []);
});

test('flags a title in capitals', () => {
  const out = h1Problems('<h1>ROLLING FORECAST</h1>');
  assert.equal(out.length, 1);
  assert.match(out[0].why, /capitals/);
});

test('flags a line under the title over 150 characters', () => {
  const out = h1Problems(`<p class="page-heading-desc">${'x'.repeat(151)}</p>`);
  assert.equal(out.length, 1);
  assert.match(out[0].why, /151 characters/);
});

test('allows exactly 150 characters', () => {
  assert.deepEqual(h1Problems(`<p class="page-heading-desc">${'x'.repeat(150)}</p>`), []);
});
