'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { f1Problems, f1ScriptProblems, f1JsxProblems } = require('../check_ui_doctrine.cjs');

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

/** F1 for boxes a script builds (SC-1177 review round 2). */

test('script: passes a box with its own aria-label', () => {
  assert.deepEqual(f1ScriptProblems("const a = document.createElement('input');\na.setAttribute('aria-label', 'Name');"), []);
});

test('script: passes a box inside a label, and a label tied by for and id', () => {
  assert.deepEqual(f1ScriptProblems("const lab = document.createElement('label');\nconst a = document.createElement('input');\nlab.appendChild(a);"), []);
  assert.deepEqual(f1ScriptProblems("const l = document.createElement('label');\nl.htmlFor = 'x';\nconst a = document.createElement('select');\na.id = 'x';"), []);
});

test('script: flags a box with an id when ANOTHER box nearby has the aria-label', () => {
  const src = "const a = document.createElement('input');\na.id = 'one';\nconst b = document.createElement('input');\nb.setAttribute('aria-label', 'Two');";
  const out = f1ScriptProblems(src);
  assert.equal(out.length, 1);
  assert.equal(out[0].line, 1);
});

test('script: flags a box made without const, let or var', () => {
  assert.equal(f1ScriptProblems("this.box = document.createElement('input');").length, 1);
  assert.equal(f1ScriptProblems("els.q = document.createElement('select');\nels.q.className = 'x';").length, 1);
});

test('script: flags a box with no variable at all', () => {
  assert.equal(f1ScriptProblems("row.appendChild(document.createElement('input'));").length, 1);
});

test('script: flags a box written inside an innerHTML string, and passes it once labelled', () => {
  assert.equal(f1ScriptProblems("el.innerHTML = `<input name=\"q\" />`;").length, 1);
  assert.deepEqual(f1ScriptProblems("el.innerHTML = `<input name=\"q\" aria-label=\"Search\" />`;"), []);
  assert.equal(f1ScriptProblems("el.innerHTML = '<select id=\"s\"></select>';").length, 1);
});

test('script: flags a box made with h() unless it carries an aria-label', () => {
  assert.equal(f1ScriptProblems("const c = h('input', { type: 'checkbox' });").length, 1);
  assert.deepEqual(f1ScriptProblems("const c = h('input', { type: 'checkbox', 'aria-label': 'Pick' });"), []);
});

test('script: a hidden box and a comment are not boxes', () => {
  assert.deepEqual(f1ScriptProblems("const h1 = document.createElement('input');\nh1.type = 'hidden';"), []);
  assert.deepEqual(f1ScriptProblems("// <input name=x>\n/* const a = document.createElement('input'); */"), []);
});

test('script: the Admin screens\' own files have no unlabelled box', () => {
  const dir = `${__dirname}/../../public/js`;
  for (const f of fs.readdirSync(dir)) {
    if (!/\.js$/.test(f) || /^(builder|richtext)/.test(f)) continue;
    assert.deepEqual(f1ScriptProblems(fs.readFileSync(`${dir}/${f}`, 'utf8')), [], f);
  }
});

test('every admin page has no unlabelled box', () => {
  const dir = `${__dirname}/../../src/pages`;
  for (const f of fs.readdirSync(dir)) {
    if (!/\.html$/.test(f)) continue;
    assert.deepEqual(f1Problems(fs.readFileSync(`${dir}/${f}`, 'utf8')), [], f);
  }
});

test('React panel: flags a bare box, passes one with aria-label, a wrapping label or a matching htmlFor', () => {
  assert.equal(f1JsxProblems('<input value={a} onChange={b} />').length, 1);
  assert.equal(f1JsxProblems('<select id="x" value={a}></select>').length, 1);
  assert.deepEqual(f1JsxProblems('<input aria-label="Name" value={a} />'), []);
  assert.deepEqual(f1JsxProblems('<label>Name <input value={a} /></label>'), []);
  assert.deepEqual(f1JsxProblems('<label htmlFor="x">Name</label><input id="x" value={a} />'), []);
  assert.deepEqual(f1JsxProblems('<input type="file" hidden onChange={f} />'), []);
});
