'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { f1Problems, f1ScriptProblems, f1JsxProblems, f1DuplicateBoxIds } = require('../check_ui_doctrine.cjs');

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

test('script: a label for ANOTHER box does not name this one', () => {
  const src = "const a = document.createElement('input');\na.id = 'one';\nconst l = document.createElement('label');\nl.htmlFor = 'two';";
  assert.equal(f1ScriptProblems(src).length, 1);
  assert.deepEqual(f1ScriptProblems("const a = document.createElement('input');\na.id = 'one';\nconst l = document.createElement('label');\nl.htmlFor = 'one';"), []);
});

test('script: a table cell whose variable name contains "label" is not a label', () => {
  const src = "const labelTd = document.createElement('td');\nconst labelInput = document.createElement('input');\nlabelTd.appendChild(labelInput);";
  assert.equal(f1ScriptProblems(src).length, 1);
});

test('script: a box in a template string with quotes and nested backticks is still read', () => {
  const src = "const x = `<td>${a ? `<b>x</b>` : ''}<input id=\"v-${k}\" class='e' /></td>`;";
  assert.equal(f1ScriptProblems(src).length, 1);
  assert.deepEqual(f1ScriptProblems("const x = `<td><input aria-label=\"V ${k}\" class='e' /></td>`;"), []);
});

test('script: accept="image/*" does not hide the boxes after it', () => {
  const src = "const a = '<input type=\"file\" accept=\"image/*\" aria-label=\"Pic\" />';\nconst b = '<input name=\"q\" />';";
  assert.equal(f1ScriptProblems(src).length, 1);
});

test('script: a regular expression holding a quote does not swallow the code after it', () => {
  const src = "const q = `\"${s.replace(/\"/g, '\"\"')}\"`;\nconst b = '<input name=\"q\" />';";
  assert.equal(f1ScriptProblems(src).length, 1);
});

test('script: a label for one templated id does not name a box with a different one', () => {
  assert.equal(f1ScriptProblems("const x = `<label for=\"${a}\">A</label><input id=\"${b}\" />`;").length, 1);
  assert.deepEqual(f1ScriptProblems("const x = `<label for=\"${a}\">A</label><input id=\"${a}\" />`;"), []);
});

test('script: a label in one line of an array of lines names a box in the next', () => {
  assert.deepEqual(f1ScriptProblems("const x = ['<label for=\"q\">Q</label>', '<input id=\"q\" />'];"), []);
});

test('React panel: an id taken from a prop needs every caller\'s own htmlFor', () => {
  const helper = 'function Sel({ id }) { return <select id={id}></select>; }\n';
  assert.deepEqual(f1JsxProblems(helper + '<Field htmlFor="a"><Sel id="a" /></Field>'), []);
  assert.equal(f1JsxProblems(helper + '<label htmlFor="other">x</label><Sel id="a" />').length, 1);
  assert.equal(f1JsxProblems('function B({ name }) { return <input id={name} />; }\n<label htmlFor="z">z</label>').length, 1);
});

test('React panel: a spread inside a handler or style is not a spread of props', () => {
  assert.equal(f1JsxProblems('<input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />').length, 1);
  assert.equal(f1JsxProblems('<input style={{ ...base }} value={a} />').length, 1);
  assert.deepEqual(f1JsxProblems('<input {...props} />'), []);
  assert.deepEqual(f1JsxProblems('<input value={a} {...rest} />'), []);
});

test('an empty aria-label names nothing', () => {
  assert.equal(f1Problems('<input aria-label="" />').length, 1);
  assert.equal(f1Problems("<input aria-label=' ' />").length, 1);
  assert.equal(f1JsxProblems('<input aria-label="" value={a} />').length, 1);
  assert.equal(f1JsxProblems('<input aria-label={""} value={a} />').length, 1);
  assert.deepEqual(f1JsxProblems('<input aria-label="Name" value={a} />'), []);
});

test('an id two boxes share is not named by a label for', () => {
  const dup = f1DuplicateBoxIds(['<input id="q" />', '<input id="q" />', '<input id="z" />']);
  assert.deepEqual([...dup], ['q']);
  assert.equal(f1Problems('<label for="q">Q</label><input id="q" />', new Set(), dup).length, 1);
  assert.deepEqual(f1Problems('<label for="q">Q</label><input id="q" aria-label="Q" />', new Set(), dup), []);
  assert.deepEqual(f1Problems('<label for="z">Z</label><input id="z" />', new Set(), dup), []);
});

test('the sign-in page, pop-ups and builder partials have no unlabelled box and no shared box id', () => {
  const files = [
    'src/layout.html',
    ...fs.readdirSync('src/pages/builder').filter((f) => f.endsWith('.html')).map((f) => 'src/pages/builder/' + f),
    ...fs.readdirSync('src/pages').filter((f) => f.endsWith('.html')).map((f) => 'src/pages/' + f),
  ];
  const texts = files.map((f) => fs.readFileSync(f, 'utf8'));
  const dup = f1DuplicateBoxIds(texts);
  files.forEach((f, i) => assert.deepEqual(f1Problems(texts[i], new Set(), dup), [], f));
});

/** F1: the five cases SC-1177 review round 5 found the check passing. */

test('flags a switch inside a label that has no words in it', () => {
  const out = f1Problems('<label class="toggle-switch"><input type="checkbox" id="t" /><span class="toggle-track"></span></label>');
  assert.equal(out.length, 1);
  assert.deepEqual(f1Problems('<label class="toggle-switch"><input type="checkbox" id="t" /><span>CRM</span></label>'), []);
  assert.deepEqual(f1Problems('<label class="toggle-switch"><input type="checkbox" id="t" aria-label="CRM" /></label>'), []);
});

test('React: accept="image/*" does not hide a later box behind a comment', () => {
  const src = [
    '<input type="file" accept="image/*" aria-label="Logo" />',
    '<input id="bad" />',
    '/* a comment later in the file */',
  ].join('\n');
  const out = f1JsxProblems(src);
  assert.equal(out.length, 1);
  assert.equal(out[0].line, 2);
});

test("script: an empty aria-label names nothing", () => {
  assert.equal(f1ScriptProblems("const a = document.createElement('input');\na.setAttribute('aria-label', '');").length, 1);
  assert.equal(f1ScriptProblems("const a = document.createElement('input');\na.ariaLabel = '';").length, 1);
  assert.equal(f1ScriptProblems("document.createElement('input').setAttribute('aria-label', '');").length, 1);
  assert.deepEqual(f1ScriptProblems("const a = document.createElement('input');\na.setAttribute('aria-label', 'Name');"), []);
});

test('script: a label called row in another function does not name this box', () => {
  const other = "function one() {\n  const row = document.createElement('label');\n  row.textContent = 'x';\n}\n";
  const mine = "function two() {\n  const row = document.createElement('div');\n  const a = document.createElement('input');\n  row.appendChild(a);\n}\n";
  assert.equal(f1ScriptProblems(other + mine).length, 1);
  assert.equal(f1ScriptProblems(mine + other).length, 1);
  const ok = "function three() {\n  const row = document.createElement('label');\n  const a = document.createElement('input');\n  row.appendChild(a);\n}\n";
  assert.deepEqual(f1ScriptProblems(ok), []);
});

test('script: a variable that splits the tag does not hide a box without a label', () => {
  assert.equal(f1ScriptProblems("const html = '<input id=\"' + id + '\">';").length, 1);
  assert.deepEqual(f1ScriptProblems("const html = '<input aria-label=\"Name\" id=\"' + id + '\">';"), []);
  assert.deepEqual(f1ScriptProblems("const html = '<label for=\"' + id + '\">Name</label><input id=\"' + id + '\">';"), []);
});

test('script: a call with its own string between two pieces still reads as one tag (SC-1182)', () => {
  assert.equal(f1ScriptProblems("const h = '<input id=\"a\" value=\"' + esc(x || '') + '\">';").length, 1);
  assert.deepEqual(f1ScriptProblems("const h = '<label for=\"a\">A</label><input id=\"a\" value=\"' + esc(x || '') + '\">';"), []);
});

test('React: a box inside a label with no words is flagged, one with words or an expression is not (SC-1182)', () => {
  assert.equal(f1JsxProblems('const a = <label><input type="checkbox" /></label>;').length, 1);
  assert.deepEqual(f1JsxProblems('const a = <label><input type="checkbox" /> Show</label>;'), []);
  assert.deepEqual(f1JsxProblems('const a = <label>{t}<input /></label>;'), []);
});

test('a string with a box in it, passed to a call, is still read (SC-1182)', () => {
  assert.equal(f1ScriptProblems("const h = '<div>' + wrap('<input id=\"x\">') + '</div>';").length, 1);
});
