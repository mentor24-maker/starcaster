'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { b2Problems, b2CreatedProblems, b2IconOnlyProblems, b2AllProblems } = require('../check_ui_doctrine.cjs');

/**
 * B2 — every admin button is `btn` plus at most one kind (Alphire UX 3.11).
 * These pin each way a button can be written, because a check that can be
 * walked around by writing the button differently has stopped checking.
 */

test('a written <button> with no class fails, with its line', () => {
  const p = b2Problems('<div>\n<button type="button">Go</button>\n</div>', 'src/pages/x.html');
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 2);
});

test('btn alone, and btn plus one kind, pass', () => {
  assert.deepEqual(b2Problems('<button class="btn">A</button><button class="btn btn-save">B</button>', 'x.html'), []);
});

test('a retired white name and two kinds both fail', () => {
  assert.equal(b2Problems('<button class="btn btn-ghost">A</button>', 'x.html').length, 1);
  assert.equal(b2Problems('<button class="btn btn-save btn-danger">A</button>', 'x.html').length, 1);
});

test('inline size or colour on a button fails', () => {
  assert.equal(b2Problems('<button class="btn" style="padding:2px">A</button>', 'x.html').length, 1);
});

test('a React button with a plain className fails', () => {
  assert.equal(b2Problems('<button type="button" className="go">Go</button>', 'a.tsx').length, 1);
});

test('a named exception passes', () => {
  assert.deepEqual(b2Problems('<button class="tab-btn">A</button>', 'x.html'), []);
  assert.deepEqual(b2Problems('<button data-btn-exception="a segmented switch" class="x">A</button>', 'x.html'), []);
});

test('a button made in code with no class, or a class without btn, fails', () => {
  const none = "const b = document.createElement('button');\nb.type = 'button';\nb.textContent = 'Go';";
  assert.equal(b2CreatedProblems(none, 'public/js/x.js').length, 1);
  const wrong = "const b = document.createElement('button');\nb.className = 'tiny-btn';";
  assert.equal(b2CreatedProblems(wrong, 'public/js/x.js').length, 1);
});

test('a button made in code with btn passes; retired names and inline looks fail', () => {
  const ok = "const b = document.createElement('button');\nb.className = 'btn btn-save';";
  assert.deepEqual(b2CreatedProblems(ok, 'public/js/x.js'), []);
  const retired = "const b = document.createElement('button');\nb.className = 'btn white-btn';";
  assert.equal(b2CreatedProblems(retired, 'public/js/x.js').length, 1);
  const inline = "const b = document.createElement('button');\nb.className = 'btn';\nb.style.padding = '4px';";
  assert.equal(b2CreatedProblems(inline, 'public/js/x.js').length, 1);
});

test('a button made in code can be a named exception', () => {
  const src = "const b = document.createElement('button');\nb.dataset.btnException = 'a switch';";
  assert.deepEqual(b2CreatedProblems(src, 'public/js/x.js'), []);
});

test('an icon-only button needs an aria-label', () => {
  assert.equal(b2IconOnlyProblems('<button class="btn">×</button>').length, 1);
  assert.equal(b2IconOnlyProblems('<button class="btn"><svg viewBox="0 0 1 1"></svg></button>').length, 1);
  assert.deepEqual(b2IconOnlyProblems('<button class="btn" aria-label="Close">×</button>'), []);
  assert.deepEqual(b2IconOnlyProblems('<button class="btn">Close</button>'), []);
});

test('b2AllProblems joins the three and orders them by line', () => {
  const src = '<button class="btn">×</button>\n<button>Go</button>';
  const p = b2AllProblems(src, 'src/pages/x.html');
  assert.deepEqual(p.map((x) => x.line), [1, 2]);
});
