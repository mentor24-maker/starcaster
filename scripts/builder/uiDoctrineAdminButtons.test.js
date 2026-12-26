'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { b2Problems, b2CreatedProblems, b2IconOnlyProblems, b2KindProblems, b2AllProblems, b2IconClassReplacedProblems, b2PaintProblems, b2ParentPaintProblems } = require('../check_ui_doctrine.cjs');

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

test('a button declared with let and assigned later is still judged', () => {
  const src = "let b;\nb = document.createElement('button');\nb.className = 'tiny-btn';";
  assert.equal(b2CreatedProblems(src, 'public/js/x.js').length, 1);
  const ok = "let b;\nb = document.createElement('button');\nb.className = 'btn btn-save';";
  assert.deepEqual(b2CreatedProblems(ok, 'public/js/x.js'), []);
});

test('a button created inside another call is judged on that call', () => {
  const none = "row.appendChild(document.createElement('button'));";
  assert.equal(b2CreatedProblems(none, 'public/js/x.js').length, 1);
  const wrong = "Object.assign(document.createElement('button'), { className: 'go', textContent: 'Go' });";
  assert.equal(b2CreatedProblems(wrong, 'public/js/x.js').length, 1);
  const ok = "Object.assign(document.createElement('button'), { className: 'btn btn-danger', textContent: 'Go' });";
  assert.deepEqual(b2CreatedProblems(ok, 'public/js/x.js'), []);
  const inline = "Object.assign(document.createElement('button'), { className: 'btn', style: 'color:red' });";
  assert.equal(b2CreatedProblems(inline, 'public/js/x.js').length, 1);
});

test("a colour set with setAttribute('style', ...) or setProperty fails", () => {
  const a = "const b = document.createElement('button');\nb.className = 'btn';\nb.setAttribute('style', 'color:red');";
  assert.equal(b2CreatedProblems(a, 'public/js/x.js').length, 1);
  const c = "const b = document.createElement('button');\nb.className = 'btn';\nb.style.setProperty('background', 'red');";
  assert.equal(b2CreatedProblems(c, 'public/js/x.js').length, 1);
  const d = "const b = document.createElement('button');\nb.setAttribute('class', 'go');";
  assert.equal(b2CreatedProblems(d, 'public/js/x.js').length, 1);
});

test('a React style={{ padding, color }} on a button fails', () => {
  assert.equal(b2Problems('<button type="button" className="btn" style={{ padding: 2, color: "red" }}>Go</button>', 'a.tsx').length, 1);
  assert.deepEqual(b2Problems('<button type="button" className="btn" style={{ marginLeft: 8 }}>Go</button>', 'a.tsx'), []);
});

test('a React className={on ? "foo" : "bar"} with no btn in it fails', () => {
  assert.equal(b2Problems('<button type="button" className={on ? "foo" : "bar"}>Go</button>', 'a.tsx').length, 1);
  assert.equal(b2Problems('<button type="button" className={`foo${on ? " is-on" : ""}`}>Go</button>', 'a.tsx').length, 1);
  assert.deepEqual(b2Problems('<button type="button" className={on ? "btn btn-save" : "btn"}>Go</button>', 'a.tsx'), []);
  assert.deepEqual(b2Problems('<button type="button" className={`btn${on ? " btn-save" : ""}`}>Go</button>', 'a.tsx'), []);
  assert.deepEqual(b2Problems('<button type="button" className={cls}>Go</button>', 'a.tsx'), []); // defined elsewhere: cannot be read
});

test('className={variable} is read when the variable is defined in the file', () => {
  const bad = 'const cls = "foo bar";\nconst x = <button type="button" className={cls}>Go</button>;';
  assert.equal(b2Problems(bad, 'a.tsx').length, 1);
  const good = 'const cls = "btn btn-save";\nconst x = <button type="button" className={cls}>Go</button>;';
  assert.deepEqual(b2Problems(good, 'a.tsx'), []);
  const ternary = 'const cls = on ? "foo" : "bar";\nconst x = <button type="button" className={cls}>Go</button>;';
  assert.equal(b2Problems(ternary, 'a.tsx').length, 1);
});

test('a Delete or Remove button that is not red fails', () => {
  assert.equal(b2KindProblems('<button type="button" className="btn">Delete</button>').length, 1);
  assert.equal(b2KindProblems('<button type="button" className="btn btn-primary">Remove</button>').length, 1);
  assert.equal(b2KindProblems('<button type="button" className="btn">\n  Revoke\n</button>').length, 1);
  assert.deepEqual(b2KindProblems('<button type="button" className="btn btn-danger">Delete</button>'), []);
  assert.deepEqual(b2KindProblems('<button class="btn btn-danger tiny-btn">Remove</button>'), []);
});

test('a Save, Update or Approve button that is not green fails', () => {
  assert.equal(b2KindProblems('<button class="btn btn-primary">Approve Post</button>').length, 1);
  assert.equal(b2KindProblems('<button class="btn">{busy ? \'Saving…\' : \'Save\'}</button>').length, 1);
  assert.equal(b2KindProblems('<button class="btn">Update List</button>').length, 1);
  assert.deepEqual(b2KindProblems('<button class="btn btn-save">Approve</button>'), []);
  assert.deepEqual(b2KindProblems('<button class="btn" data-btn-exception="a filter named Save is not a command">Save</button>'), []);
});

test('a dialog action or created button with the wrong kind fails', () => {
  assert.equal(b2KindProblems("actions.push({ label: 'Delete Project', primary: true, onClick });").length, 1);
  assert.deepEqual(b2KindProblems("actions.push({ label: 'Delete Project', danger: true, onClick });"), []);
  assert.equal(b2KindProblems("actions.push({ label: 'Save Page', primary: true });").length, 1);
  assert.deepEqual(b2KindProblems("actions.push({ label: 'Save Page', save: true });"), []);
  assert.equal(b2KindProblems("const b = document.createElement('button');\nb.className = 'btn';\nb.textContent = 'Remove';").length, 1);
  assert.deepEqual(b2KindProblems("const b = document.createElement('button');\nb.className = 'btn btn-danger';\nb.textContent = 'Remove';"), []);
});

test('a CSS rule that paints a button through its parent fails', () => {
  const rules = (css) => b2ParentPaintProblems(new Map([['a.css', css]]));
  assert.equal(rules('.bar > button { background: #000; }').length, 1);
  assert.equal(rules('#t .btn { color: #fff; }').length, 1);
  assert.equal(rules('.bar button:hover { border-color: red; }').length, 1);
  assert.deepEqual(rules('.bar > button { width: auto; white-space: nowrap; }'), []);
  assert.deepEqual(rules('body.alphire-admin .btn { background: #fff; }'), []);
  assert.deepEqual(rules('.bar .btn.btn-primary { background: blue; }'), []);
  assert.deepEqual(rules('.builder-react-root .bar button { background: red; }'), []);
});

test('a CSS rule that paints a class worn beside btn fails, with the css line', () => {
  const admin = new Map([['public/js/youtube.js', "closeBtn.className = 'btn tiny-btn youtube-miner-inline-action';"]]);
  const css = new Map([['src/css/legacy.css', '.a {\n  color: red;\n}\n.youtube-miner-inline-action {\n  background: #000;\n  border-color: #000;\n}\n']]);
  const p = b2PaintProblems(admin, css);
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 4);
  assert.equal(p[0].cls, 'youtube-miner-inline-action');
});

test('layout-only rules, a disabled fade, named exceptions and the Builder editor are judged correctly', () => {
  const admin = new Map([['public/js/x.js', "a.className = 'btn tiny-btn x-btn';\nb.className = 'btn tab-btn';\nc.className = 'btn y-btn';"]]);
  const layoutOnly = new Map([['a.css', '.x-btn { margin-top: 2px; white-space: nowrap; width: fit-content; }']]);
  assert.deepEqual(b2PaintProblems(admin, layoutOnly), []);
  const fade = new Map([['a.css', '.y-btn:disabled { opacity: 0.45; }']]);
  assert.equal(b2PaintProblems(admin, fade).length, 1);
  const exception = new Map([['a.css', '.tab-bar .tab-btn { background: transparent; }']]);
  assert.deepEqual(b2PaintProblems(admin, exception), []);
  const builder = new Map([['a.css', '.builder-react-root .x-btn { background: red; }']]);
  assert.deepEqual(b2PaintProblems(admin, builder), []);
  const hover = new Map([['a.css', '.x-btn:hover:not(:disabled) { background: #123; }']]);
  assert.equal(b2PaintProblems(admin, hover).length, 1);
});

test('the real admin files and stylesheets carry no repainted button class', () => {
  const fs = require('node:fs');
  const { run } = require('../check_ui_doctrine.cjs');
  const { failures } = run({ all: true });
  assert.deepEqual(failures.filter((f) => f.startsWith('[B2]')), []);
  assert.ok(fs.existsSync('src/css/legacy.css'));
});

test('B2: replacing the class of an App.makeIconButton button is a problem, adding one is not', () => {
  const bad = "const g = App.makeIconButton('settings', 'Settings', f);\ng.className = 'gear';\n";
  const good = "const g = App.makeIconButton('settings', 'Settings', f);\ng.classList.add('gear');\n";
  assert.equal(b2IconClassReplacedProblems(bad).length, 1);
  assert.equal(b2IconClassReplacedProblems(good).length, 0);
});
