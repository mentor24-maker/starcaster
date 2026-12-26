'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * The admin heading sizes (SC-1174) must stay off a client's page. A published
 * page carries `.builder-public-site`; the two previews that draw a client's
 * page INSIDE the admin carry `.client-page-preview`. If either loses its
 * class, module titles there shrink (a blog list title read 20px against 38px).
 */
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('every admin heading rule skips both a published page and a client-page preview', () => {
  const css = read('src/css/_typography.css');
  const rules = css.match(/:where\(body\.alphire-admin\) h[1-4]:not\([^{]*\{/g) || [];
  assert.equal(rules.length, 4);
  for (const r of rules) {
    assert.ok(r.includes('.builder-public-site *'), r);
    assert.ok(r.includes('.client-page-preview *'), r);
  }
});

test('the Theme Wizard preview wears client-page-preview', () => {
  const src = read('components/builder/builder-theme-wizard.tsx');
  assert.match(src, /className=\{`client-page-preview \$\{expandable \? "tw-preview-scale" : "tw-preview-full"\}`\}/);
});

test('the landing-page preview host wears client-page-preview', () => {
  const src = read('src/pages/builder.html');
  assert.match(src, /<div id="builderLandingPagePreviewHost" class="client-page-preview">/);
});
