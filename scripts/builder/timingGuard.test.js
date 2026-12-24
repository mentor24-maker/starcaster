'use strict';

// The timing guard (SC-1160) must be able to FAIL. A guard that has only ever passed proves nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { assertFastOnHostileInput, HOSTILE_HTML, LIMIT_MS } = require('./timingGuard');

/** Time grows with the square of the input: the shape of the footnote bug. */
function quadratic(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) for (let j = 0; j < text.length; j++) n += (i ^ j) & 1;
  return n;
}
const linear = (text) => text.length;

const SMALL = [{ name: 'a long run', size: 30000, build: (n) => 'x'.repeat(n) }];

test('the guard fails on a deliberately slow function, naming it, the input and the seconds', () => {
  assert.throws(
    () => assertFastOnHostileInput(quadratic, { name: 'quadratic()', inputs: SMALL, limitMs: 20 }),
    (err) => /quadratic\(\)/.test(err.message) && /"a long run"/.test(err.message) && /took \d+\.\d\d s/.test(err.message) && /limit is 0\.02 s/.test(err.message),
  );
});

test('the guard passes a fast function on every standard hostile input', () => {
  const times = assertFastOnHostileInput(linear, { name: 'linear()' });
  assert.equal(times.length, HOSTILE_HTML.length);
});

test('the standard inputs include the 230,000-footnote page, and the limit is generous', () => {
  assert.ok(HOSTILE_HTML.some((i) => i.size === 230000 && i.build(1) === 'ab<sup>[1]</sup> '));
  assert.ok(LIMIT_MS >= 3000, 'a tight limit fails by chance on a loaded machine');
});

test('an error thrown by the function under test is not hidden as a pass', () => {
  assert.throws(() => assertFastOnHostileInput(() => { throw new Error('boom'); }, { name: 'bad()', inputs: SMALL }), /boom/);
});
