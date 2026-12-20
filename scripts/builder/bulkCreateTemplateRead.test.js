'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveBulkCreateTemplate, BUILT_IN_PAGE_TEMPLATES } = require('../../lib/builtInPageTemplates');

/**
 * SC-1037: bulk "generate pages from a template" used to create N blank,
 * published pages when the template or shared sections could not be read,
 * and answered 200. It must refuse the whole batch and say which read failed.
 */
const goodTemplates = { ok: true, status: 200, data: [{ id: 'real', layoutSections: [{ id: 's' }] }] };
const goodSections = { ok: true, status: 200, data: [] };

test('a template read that returns ok:false is refused with 503 TEMPLATE_READ_FAILED', () => {
  const r = resolveBulkCreateTemplate({ templateId: 'real', templatesResult: { ok: false, status: 500, error: 'boom' }, savedSectionsResult: goodSections });
  assert.equal(r.ok, false);
  assert.equal(r.status, 503);
  assert.equal(r.code, 'TEMPLATE_READ_FAILED');
  assert.match(r.message, /'real'/);
  assert.match(r.message, /No pages were created/);
});

test('a template read that threw is refused with 503 TEMPLATE_READ_FAILED', () => {
  const r = resolveBulkCreateTemplate({ templateId: 'real', templatesResult: { ok: false, threw: true, status: 0, error: 'socket hang up' }, savedSectionsResult: goodSections });
  assert.equal(r.code, 'TEMPLATE_READ_FAILED');
  assert.match(r.message, /socket hang up/);
});

test('an unknown, non-built-in template id is refused with 404 TEMPLATE_NOT_FOUND', () => {
  const r = resolveBulkCreateTemplate({ templateId: 'no-such-template', templatesResult: goodTemplates, savedSectionsResult: goodSections });
  assert.equal(r.ok, false);
  assert.equal(r.status, 404);
  assert.equal(r.code, 'TEMPLATE_NOT_FOUND');
  assert.match(r.message, /'no-such-template'/);
  assert.match(r.message, /No pages were created/);
});

test('standard-right-form with no database row still goes ahead', () => {
  assert.ok(BUILT_IN_PAGE_TEMPLATES.some((t) => t.id === 'standard-right-form'));
  const r = resolveBulkCreateTemplate({ templateId: 'standard-right-form', templatesResult: goodTemplates, savedSectionsResult: goodSections });
  assert.equal(r.ok, true);
  assert.equal(r.template.id, 'standard-right-form');
});

test('a saved-sections read that failed or threw is refused with 503 SAVED_SECTIONS_READ_FAILED', () => {
  for (const bad of [{ ok: false, status: 500, error: 'x' }, { ok: false, threw: true, status: 0, error: 'y' }]) {
    const r = resolveBulkCreateTemplate({ templateId: 'real', templatesResult: goodTemplates, savedSectionsResult: bad });
    assert.equal(r.ok, false);
    assert.equal(r.status, 503);
    assert.equal(r.code, 'SAVED_SECTIONS_READ_FAILED');
    assert.match(r.message, /saved sections/);
    assert.match(r.message, /No pages were created/);
  }
});

test('zero saved sections on a good read still goes ahead', () => {
  const r = resolveBulkCreateTemplate({ templateId: 'real', templatesResult: goodTemplates, savedSectionsResult: { ok: true, status: 200, data: [] } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.savedSections, []);
});

test('the route asks the question before it creates any page, and the picker reads the same built-in list', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../routes/builder.js'), 'utf8');
  const start = src.indexOf("'/api/builder/landing-pages/bulk-create-with-model' && requestMethod");
  const body = src.slice(start);
  const ask = body.indexOf('resolveBulkCreateTemplate(');
  const create = body.indexOf('createPage(');
  assert.ok(ask > 0 && create > ask, 'resolveBulkCreateTemplate must run before createPage');
  assert.match(body.slice(ask, create), /sendErr\(res, resolved\.status/);
  assert.doesNotMatch(src, /const BUILT_IN_PAGE_TEMPLATES = \[/);
});
