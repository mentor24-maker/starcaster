'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { f1Problems } = require('../check_ui_doctrine.cjs');

/** F1 (Alphire UX 6.1, SC-1175): every box has a permanent label. */

test('passes a box named by label for', () => {
  assert.deepEqual(f1Problems('<label for="a">Name</label><input id="a" />'), []);
});

test('passes a box inside a label', () => {
  assert.deepEqual(f1Problems('<label>Name <input name="n" /></label>'), []);
});

test('passes a box with an aria-label, and ignores hidden boxes and buttons', () => {
  assert.deepEqual(f1Problems('<input aria-label="Search" /><input type="hidden" name="x" /><input type="submit" />'), []);
});

test('flags a box with only placeholder text', () => {
  const out = f1Problems('<input id="a" placeholder="Name" />');
  assert.equal(out.length, 1);
  assert.match(out[0].why, /has no label/);
});

test('flags a label that has no for and does not wrap the box', () => {
  assert.equal(f1Problems('<label>Name</label><input name="n" />').length, 1);
});

test('the three finished screens have no unlabelled box', () => {
  for (const f of ['crm', 'contacts', 'settings']) {
    const src = fs.readFileSync(`${__dirname}/../../src/pages/${f}.html`, 'utf8');
    assert.deepEqual(f1Problems(src), [], f);
  }
});
