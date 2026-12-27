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
  assert.strictEqual(App.safeImgUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.strictEqual(App.safeImgUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.strictEqual(App.safeImgUrl('data:text/html;base64,PHNjcmlwdD4='), '');
  assert.strictEqual(App.safeImgUrl('javascript:alert(1)'), '');
  assert.strictEqual(App.safeUrl('data:image/png;base64,iVBORw0KGgo='), '', 'plain links still refuse data:');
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

// Pull one named function out of a module's source so the REAL code renders in jsdom.
function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} found`);
  let i = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  for (; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${name} not closed`);
}
function domWithHelpers(html) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: 'outside-only' });
  const core = read('core.js');
  const start = core.indexOf('// Escape a value before');
  dom.window.eval('window.App = {};' + core.slice(start, core.indexOf('// ----', start)));
  return dom.window;
}

test('Associations panel shows a hostile asset name, category and thumbnail address as text', () => {
  const w = domWithHelpers('<div id="p"></div>');
  w.eval(`
    var els = { assetPanel: document.getElementById('p') };
    var activeAsset = { assetName: ${JSON.stringify(PAYLOAD)}, category: ${JSON.stringify(PAYLOAD)}, assetType: 'Image' };
    function displayAssetType(t) { return t; }
    function assetThumbUrl() { return 'javascript:window.__pwned=1'; }
    function renderLinkedAssociations() {}
    ${extractFn(read('assetAssociations.js'), 'renderAssetPanel')}
    renderAssetPanel();
  `);
  const p = w.document.getElementById('p');
  assert.strictEqual(p.querySelectorAll('img[onerror]').length, 0, 'no element made from the name');
  assert.ok(p.textContent.includes(PAYLOAD), 'name shown as text');
  assert.ok(!/javascript:/i.test(p.innerHTML));
  assert.strictEqual(w.__pwned, undefined);
});

test('Bulk resize list shows a hostile asset name as text', () => {
  const w = domWithHelpers('<div id="l"></div><div id="panel" class="hidden"></div>');
  w.Element.prototype.scrollIntoView = function () {};
  w.eval(`
    var els = { assetsBulkResizePanel: document.getElementById('panel'), bulkResizeImageList: document.getElementById('l') };
    function getSelectedAssets() { return [{ assetType: 'Image', assetName: ${JSON.stringify(PAYLOAD)} }]; }
    function assetImageUrl() { return 'javascript:window.__pwned=1'; }
    ${extractFn(read('assets.js'), 'openBulkResizePanel')}
    openBulkResizePanel();
  `);
  const l = w.document.getElementById('l');
  assert.strictEqual(l.querySelectorAll('img[onerror]').length, 0);
  assert.ok(l.textContent.includes(PAYLOAD));
  assert.ok(!/javascript:/i.test(l.innerHTML));
  assert.strictEqual(w.__pwned, undefined);
});

test('CRM table heading and contact form show a hostile field label, key and type as text', () => {
  const w = domWithHelpers('<table><thead id="crmContactsTableHead"></thead><tbody id="crmContactsTableBody"></tbody></table><div id="crmContactFormFields"></div>');
  const src = read('crm.js');
  const core = read('core.js');
  // The real sort and action-row helpers; the icon itself is a stub.
  w.eval(core.slice(core.indexOf('App.setSortHeader = function'), core.indexOf('App.compareSortValues = function') + core.slice(core.indexOf('App.compareSortValues = function')).indexOf('\n};') + 3));
  w.eval(core.slice(core.indexOf('App.appendTableActions = function'), core.indexOf('/** Standard actions <td>')));
  w.eval("App.makeIconButton = function (k, label, fn) { var b = document.createElement('button'); b.setAttribute('aria-label', label); b.addEventListener('click', fn); return b; };");
  w.eval(`
    var escHtml = App.escHtml;
    function el(id) { return document.getElementById(id); }
    var fields = [{ key: ${JSON.stringify('k"><img src=x onerror=window.__pwned=1>')}, label: ${JSON.stringify(PAYLOAD)}, type: ${JSON.stringify('text"><img src=x onerror=window.__pwned=1>')} }];
    function allConfigFields() { return fields; }
    var currentConfig = {};
    var currentContacts = [{ id: ${JSON.stringify('1"><img src=x onerror=window.__pwned=1>')}, email: 'a@b.c', data: {}, source: ${JSON.stringify(PAYLOAD)} }];
    var editingContactId = null;
    var crmContactsSort = { key: null, dir: 'asc' }; var crmContactsSearchBound = false;
    function openAddEditContact() {} function deleteContact() {}
    ${extractFn(src, 'crmContactCellValue')}
    ${extractFn(src, 'renderContactsTable')}
    renderContactsTable();
  `);
  const t = w.document.querySelector('table');
  assert.strictEqual(t.querySelectorAll('img').length, 0, 'no element made from a label or id');
  assert.ok(t.querySelector('th').textContent.includes(PAYLOAD));

  const form = openFormHtml(w, src);
  assert.strictEqual(form.querySelectorAll('img').length, 0);
  assert.ok(form.querySelector('label').textContent.includes(PAYLOAD));
  assert.strictEqual(w.__pwned, undefined);
});

function openFormHtml(w, src) {
  // openAddEditContact fills crmContactFormFields from the config; run the real function.
  w.eval(`
    var titleEl = null;
    function el(id) { return document.getElementById(id); }
    ${extractFn(src, 'openAddEditContact').replace(/\n\s*const cancelBtn[\s\S]*$/, '\n}')}
    openAddEditContact(null);
  `);
  return w.document.getElementById('crmContactFormFields');
}

test('landing-page preview markup loses every way to run script, and keeps the text', () => {
  const { dom, App } = helpers();
  const src = read('core.js');
  const a = src.indexOf('// Take markup built from page content');
  const b = src.indexOf('// A record id for use inside');
  assert.ok(a > 0 && b > a, 'cleaner found in core.js');
  dom.window.eval(src.slice(a, b));
  const out = App.sanitizeMarkup(
    '<h1 onclick="x()">Hello</h1><img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>' +
    '<a href="  java\tscript:alert(1)">go</a><iframe src="/x"></iframe><a href="/ok">ok</a><p>keep me</p>',
  );
  assert.ok(!/onerror|onclick|<script|<iframe|javascript/i.test(out.replace(/\s+/g, '')), out);
  assert.ok(out.includes('Hello') && out.includes('keep me') && out.includes('href="/ok"'), out);
  const host = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(host);
  host.innerHTML = out;
  assert.strictEqual(dom.window.__pwned, undefined);
});

test('the guard sees values built into *Html variables and insertAdjacentHTML', () => {
  const { scan } = require('../check_innerhtml_escape.cjs');
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'escsink-'));
  const probe = (code) => { const f = path.join(tmp, 'p.js'); fs.writeFileSync(f, code); return scan(f).length; };
  assert.ok(probe('const rowHtml = `<b>${asset.assetName}</b>`; el.innerHTML = rowHtml;') > 0, 'variable build');
  assert.ok(probe('el.insertAdjacentHTML("beforeend", `<b>${asset.assetName}</b>`);') > 0, 'insertAdjacentHTML');
  assert.ok(probe('el.outerHTML = `<b>${asset.assetName}</b>`;') > 0, 'outerHTML');
  assert.ok(probe('let rowHtml = ""; rowHtml += `<b>${a.name}</b>`;') > 0, 'concatenated build');
  assert.ok(probe('const parts = []; parts.push(`<b>${asset.assetName}</b>`); el.innerHTML = parts.join("");') > 0, 'push into a plain array, then join');
  assert.ok(probe('const rows = list.map((a) => `<b>${a.assetName}</b>`); el.innerHTML = rows.join("");') > 0, 'map into a variable, then join');
  assert.ok(probe('const pos = "beforeend"; el.insertAdjacentHTML(pos, `<b>${asset.assetName}</b>`);') > 0, 'insertAdjacentHTML with a variable position');
  assert.ok(probe('const partsHtml = []; partsHtml.push(`<b>${asset.assetName}</b>`); el.innerHTML = partsHtml.join("");') > 0, 'push into an Html array');
  assert.ok(probe('const rowsHtml = list.map((a) => `<b>${a.assetName}</b>`); el.innerHTML = rowsHtml.join("");') > 0, 'map into an Html variable');
  assert.strictEqual(probe('const partsHtml = []; partsHtml.push(`<b>${App.escHtml(a.name)}</b>`); el.innerHTML = partsHtml.join("");'), 0, 'escaped push is fine');
  assert.strictEqual(probe('el.innerHTML = list.map((a) => `<b>${App.escHtml(a.name)}</b>`).join("");'), 0, 'escaped inline map is fine');
  assert.strictEqual(probe('const pos = "beforeend"; el.insertAdjacentHTML(pos, `<b>${App.escHtml(a.name)}</b>`);'), 0, 'escaped insertAdjacentHTML is fine');
  assert.strictEqual(probe('const rowHtml = `<b>${App.escHtml(asset.assetName)}</b>`; el.innerHTML = rowHtml;'), 0, 'escaped is fine');
});

test('no new unescaped innerHTML values (ratchet)', () => {
  const { spawnSync } = require('child_process');
  const r = spawnSync('node', [path.join(__dirname, '..', 'check_innerhtml_escape.cjs')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
