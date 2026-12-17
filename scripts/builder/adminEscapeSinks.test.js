'use strict';
// A name a client types must show as text in the old admin screens, never run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const JS = path.join(__dirname, '..', '..', 'public', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');
const PAYLOAD = '<img src=x onerror="window.__pwned=1">';

function helpers() {
  const src = read('core.js');
  const start = src.indexOf('// Escape a value before');
  const end = src.indexOf('// ----', start);
  assert.ok(start > 0 && end > start, 'helper block found in core.js');
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  dom.window.eval('window.App = {};' + src.slice(start, end));
  return { dom, App: dom.window.App };
}

test('escHtml / safeUrl / safeId neutralise hostile input', () => {
  const { App } = helpers();
  assert.strictEqual(App.escHtml(PAYLOAD).includes('<'), false);
  assert.strictEqual(App.escHtml(`'"&`), '&#39;&quot;&amp;');
  assert.strictEqual(App.safeUrl('javascript:alert(1)'), '');
  assert.strictEqual(App.safeUrl('//evil.example/x'), '');
  assert.strictEqual(App.safeUrl('data:text/html,<script>'), '');
  assert.strictEqual(App.safeUrl('https://ok.example/a.png'), 'https://ok.example/a.png');
  assert.strictEqual(App.safeUrl('/uploads/a.png'), '/uploads/a.png');
  assert.strictEqual(App.safeId(`1'); alert(1);//`), '1alert1');
});

test('Generation history shows a hostile asset name as text and runs nothing', async () => {
  const dom = new JSDOM(
    '<!doctype html><body><table><tbody id="generationHistoryTableBody"></tbody></table></body>',
    { runScripts: 'outside-only' },
  );
  const w = dom.window;
  const core = read('core.js');
  const start = core.indexOf('// Escape a value before');
  w.eval('window.App = { ACTION_ICONS: {} };' + core.slice(start, core.indexOf('// ----', start)));
  w.App.api = async () => ({
    assets: [{
      id: 'a1', category: 'Generated', assetName: PAYLOAD, topic: PAYLOAD,
      location: 'javascript:window.__pwned=1', generationStatus: 'completed',
      comments: PAYLOAD,
    }, {
      id: 'a2', category: 'Generated', assetName: PAYLOAD, generationStatus: 'failed', comments: PAYLOAD,
    }],
  });
  w.eval(read('assetsVideo.js'));
  await w.eval('App.assetsVideo.renderGenerationHistory ? App.assetsVideo.renderGenerationHistory() : Promise.reject(new Error("not exported"))');
  const body = w.document.getElementById('generationHistoryTableBody');
  assert.ok(body.children.length === 2, 'two rows rendered');
  assert.strictEqual(body.querySelectorAll('img').length, 0, 'no element was created from the name');
  assert.ok(body.textContent.includes(PAYLOAD), 'the name is shown as text');
  assert.ok(!/javascript:/i.test(body.innerHTML), 'no javascript: address was placed in the page');
  assert.strictEqual(w.__pwned, undefined);
});

test('Associations panel, bulk resize and CRM wrap the typed values', () => {
  assert.match(read('assetAssociations.js'), /asset-associations-asset-name">\$\{App\.escHtml\(name\)\}/);
  assert.match(read('assetAssociations.js'), /<dd>\$\{App\.escHtml\(category\)\}/);
  assert.match(read('assets.js'), /bulk-resize-image-name">\$\{App\.escHtml\(/);
  assert.match(read('crm.js'), /<th>\$\{escHtml\(f\.label\)\}<\/th>/);
  assert.match(read('crm.js'), /<label>\$\{escHtml\(f\.label\)\}<\/label>/);
  assert.match(read('crm.js'), /name="\$\{escHtml\(f\.key\)\}" type="\$\{escHtml\(f\.type\)\}"/);
});

test('no new unescaped innerHTML values (ratchet)', () => {
  const { spawnSync } = require('child_process');
  const r = spawnSync('node', [path.join(__dirname, '..', 'check_innerhtml_escape.cjs')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
