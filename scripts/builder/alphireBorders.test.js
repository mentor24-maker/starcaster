'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/**
 * SC-1189 — Alphire UX 2.7: no light grey borders on the admin screens.
 *
 * Reads the CSS sources (never a generated file). Three things must hold:
 *  1. the admin value of --border-strong is at least 4.5 to 1 against every
 *     background the admin screens draw it on;
 *  2. --border-light is gone: a leftover var(--border-light) would draw no
 *     border at all;
 *  3. the Builder's drawing of a published page and the bare :root keep the
 *     pale values clients' pages have today.
 */

const ROOT = path.resolve(__dirname, '../..');
const CSS = path.join(ROOT, 'src/css');
const read = (f) => fs.readFileSync(path.join(CSS, f), 'utf8');

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const tokenIn = (css, selector, name) => {
  const block = css.match(new RegExp(`(?:^|\\n)${selector.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`));
  const m = block && block[1].match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  return m && m[1].trim();
};

const BACKGROUNDS = { '--bg-page': '#ffffff', '--bg-surface': '#ffffff', '--bg-input': '#f7f9fc', '--bg-hover': '#f1f5f9' };

test('the admin border is at least 4.5 to 1 against every admin background', () => {
  const border = tokenIn(read('_alphire-admin.css'), 'body.alphire-admin', '--border-strong');
  assert.match(border, /^#[0-9a-f]{6}$/i, 'the admin --border-strong must be a plain hex colour');
  for (const [name, bg] of Object.entries(BACKGROUNDS)) {
    assert.ok(ratio(border, bg) >= 4.5, `${border} on ${name} ${bg} is ${ratio(border, bg).toFixed(2)} to 1, under 4.5`);
  }
});

test('--border-light is used nowhere in the stylesheets or pages', () => {
  const files = [
    ...fs.readdirSync(CSS).filter((f) => f.endsWith('.css') && f !== 'styles.css').map((f) => path.join(CSS, f)),
    ...fs.readdirSync(path.join(ROOT, 'src/pages')).map((f) => path.join(ROOT, 'src/pages', f)),
    path.join(ROOT, 'public/js/training.js'),
  ];
  const hits = files.filter((f) => fs.statSync(f).isFile() && /--border-light/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(hits.map((f) => path.relative(ROOT, f)), []);
});

test('admin buttons read the dark border, hover still shows, published pages keep the pale one', () => {
  const admin = read('_alphire-admin.css');
  assert.equal(tokenIn(admin, 'body.alphire-admin', '--btn-secondary-disabled-border'), 'var(--border-strong)');
  assert.equal(tokenIn(admin, 'body.alphire-admin', '--btn-secondary-hover-border'), 'var(--ink-primary)');
  assert.equal(tokenIn(admin, 'body.alphire-admin', '--btn-secondary-border'), 'var(--border-strong)');
  // Published pages and the Builder's preview of one.
  assert.equal(tokenIn(read('_variables.css'), ':root', '--border-strong'), '#cbd5e1');
  assert.equal(tokenIn(read('_variables.css'), ':root', '--btn-secondary-disabled-border'), 'var(--border-line)');
  assert.equal(tokenIn(admin, '.builder-public-site', '--border-strong'), '#cbd5e1');
  assert.equal(tokenIn(admin, '.builder-public-site', '--btn-secondary-disabled-border'), 'var(--border-line)');
});

// SC-1189 review: a name the admin shell paints dark must still resolve pale on
// everything a client's visitor sees, and on the admin's previews of it. The
// first version moved every old --border-light rule to --border-strong, so
// tables, the event calendar, cards and carousels on published pages went from
// #e2e8f0 to #cbd5e1, and the admin's previews of client pages went dark.
const ruleFor = (css, selector) => {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let m;
  while ((m = re.exec(text))) {
    if (m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')).includes(selector)) return m[2];
  }
  return null;
};
const declared = (body, name) => {
  const m = body && body.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  return m && m[1].trim();
};

test('--border-line is dark in the admin and pale on a published page', () => {
  const admin = read('_alphire-admin.css');
  assert.equal(tokenIn(read('_variables.css'), ':root', '--border-line'), '#e2e8f0');
  const dark = tokenIn(admin, 'body.alphire-admin', '--border-line');
  for (const [name, bg] of Object.entries(BACKGROUNDS)) {
    assert.ok(ratio(dark, bg) >= 4.5, `${dark} on ${name} ${bg} is under 4.5 to 1`);
  }
  assert.equal(declared(ruleFor(admin, '.builder-public-site'), '--border-line'), '#e2e8f0');
});

test('the admin previews of client pages put the pale borders back', () => {
  const admin = read('_alphire-admin.css');
  for (const sel of ['body.alphire-admin .client-page-preview', 'body.alphire-admin .crm-form-preview-form']) {
    const body = ruleFor(admin, sel);
    assert.ok(body, `${sel} must be fenced in _alphire-admin.css`);
    assert.equal(declared(body, '--border-strong'), '#cbd5e1', sel);
    assert.equal(declared(body, '--border-line'), '#e2e8f0', sel);
    assert.equal(declared(body, '--btn-secondary-hover-border'), 'var(--ink-secondary)', sel);
  }
});

test('shared rules read --border-line, so no rule that reaches a client page picked up the dark value', () => {
  // These shared rules drew #e2e8f0 on published pages before SC-1189.
  const shared = {
    '_tables.css': /border-bottom: 1px solid var\(--border-line\)/,
    '_builder-react-overrides.css': /border: 1px solid var\(--border-line\)/,
  };
  for (const [file, re] of Object.entries(shared)) assert.match(read(file), re, file);
  // A straight swap to the dark name is what repainted client pages.
  const tables = read('_tables.css');
  assert.doesNotMatch(tables, /border-bottom: 1px solid var\(--border-strong\)/);
});

// SC-1189 review 2: fields and dialogs drawn with a pale see-through outline
// (rgba(9,16,24,.12) and the like) were missed by a search for the old grey hexes.
// Each must read the dark border under the admin shell, and only there.
test('Builder and Acquire fields, dialogs and pop-ups draw the dark border in the admin only', () => {
  const css = read('_builder-react-overrides.css');
  const wanted = [
    'pi-field', 'builder-crud-filter-input', 'builder-crud-filter-select', 'builder-section-title-input',
    'builder-module-editor-modal__dialog', 'builder-module-editor-modal__footer', 'builder-gallery-modal',
    'builder-editor-popup', 'builder-button-background-popup', 'builder-richtext-tool',
    'builder-richtext-editor.ProseMirror',
  ];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const cls of wanted) {
    const hit = [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel, body]) =>
      sel.split(',').some((s) => /^\s*body\.alphire-admin\s/.test(s) && new RegExp(`\\.${cls.replace(/\./g, '\\.')}(?![\\w-])`).test(s) && !/:focus(?!\))/.test(s))
      && /border(-top)?-color:\s*var\(--border-strong\)/.test(body));
    assert.ok(hit, `.${cls} must be given var(--border-strong) under body.alphire-admin in _builder-react-overrides.css`);
  }
  // The block must not reach a published page: nothing outside the admin class.
  const start = css.indexOf('SC-1189 review 2');
  const block = css.slice(css.indexOf('*/', start) + 2);
  for (const [, sel] of block.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)) {
    for (const s of sel.split(',')) assert.match(s.trim(), /^body\.alphire-admin\s/, `unfenced selector: ${s.trim()}`);
  }
});

// SC-1189 review 3: a FILL is not a border. Logo tiles, thumbnail placeholders and
// the swatch checkerboard read a pale name as a background; reading --border-line
// or --border-strong there painted them dark slate in the admin. Only the event
// calendar grid (its background IS the dividing lines) and the chat thread
// connector lines may fill with a border name.
test('no plain background reads a border name, except the calendar grid and the chat connectors', () => {
  const ALLOWED = ['.builder-react-root .builder-event-calendar-grid', '.dev-chat-thread-block', '.dev-chat-children'];
  const files = fs.readdirSync(CSS).filter((f) => f.endsWith('.css') && f !== 'styles.css');
  const offenders = [];
  for (const f of files) {
    const text = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/background[a-z-]*\s*:[^;]*var\(--border-(line|strong)\)/.test(body)) continue;
      if (ALLOWED.some((a) => sel.includes(a))) continue;
      offenders.push(`${f}: ${sel.trim().replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(offenders, []);
  assert.equal(tokenIn(read('_variables.css'), ':root', '--fill-pale'), '#e2e8f0');
  assert.equal(tokenIn(read('_alphire-admin.css'), 'body.alphire-admin', '--fill-pale'), null, '--fill-pale must never be redefined for the admin');
});

test('the Builder\'s centred dialogs keep their blue frame in the admin', () => {
  const css = read('_builder-react-overrides.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  // Any admin rule that gives .builder-gallery-modal a border colour must exclude the centred one.
  for (const [, sel, body] of rules) {
    if (!/border(-top)?-color/.test(body)) continue;
    for (const s of sel.split(',')) {
      if (/^\s*body\.alphire-admin\s/.test(s) && /\.builder-gallery-modal(?![\w-])/.test(s)) {
        assert.match(s, /:not\(\.builder-centered-modal\)/, `${s.trim()} would repaint the centred dialog frame`);
      }
    }
  }
  assert.match(css, /\.builder-react-root \.builder-gallery-modal\.builder-centered-modal\s*\{[^}]*border[^}]*\}/);
});
