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
  assert.equal(tokenIn(read('_variables.css'), ':root', '--btn-secondary-disabled-border'), 'var(--border-public)');
  assert.equal(tokenIn(admin, '.builder-public-site', '--border-strong'), '#cbd5e1');
  assert.equal(tokenIn(admin, '.builder-public-site', '--btn-secondary-disabled-border'), 'var(--border-public)');
});
