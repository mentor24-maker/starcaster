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

test('every other place that draws client content inside the admin is fenced', () => {
  const css = read('src/css/_typography.css');
  const rules = css.match(/:where\(body\.alphire-admin\) h[1-4]:not\([^{]*\{/g) || [];
  for (const r of rules) {
    for (const cls of ['.builder-module-preview-paragraph *', '.builder-richtext-editor *', '.builder-rich-text-content *']) {
      assert.ok(r.includes(cls), `${cls} missing from ${r}`);
    }
  }
  const html = read('src/pages/builder.html');
  for (const id of [
    'builderLandingPageVisualEditorHost',
    'builderLandingThankYouHost',
    'builderFormTemplatesPreviewHost',
    'builderEmailTemplatesPreviewHost',
  ]) {
    assert.match(html, new RegExp(`<div id="${id}" class="client-page-preview">`), id);
  }
  assert.match(read('components/builder/builder-module-card.tsx'), /className="builder-module-preview-paragraph"/);
  // The canvas is fenced ONCE at the wrapper, so every module type is covered
  // (Code and Speech Bubble drew their headings at half size without it).
  assert.match(read('components/builder/builder-module-card.tsx'), /className="builder-module-preview-button client-page-preview"/);
  assert.match(read('components/builder/builder-table-module-settings.tsx'), /className="builder-table-cell-module-preview client-page-preview"/);
  assert.match(read('components/builder/builder-forms-page.tsx'), /className="builder-forms-preview-card client-page-preview"/);
  assert.match(read('public/js/richtext.js'), /class: 'builder-richtext-editor ProseMirror'/);
});
