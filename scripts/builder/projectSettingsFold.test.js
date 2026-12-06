'use strict';

// Settings › Projects › Edit: every section folds on a click of its heading
// (SC-956). Asserted on the source, because the page is plain HTML driven by
// the frozen vanilla app and nothing else would notice a section losing its
// fold, or (the real trap) an id the vanilla app looks up going missing when
// a section was re-wrapped — that turns a button silently dead.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// Comments are stripped first: a section described in a comment is not a
// section on the page.
const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const stripJsComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function projectEditPage() {
  const html = stripHtmlComments(read('src/pages/settings.html'));
  const start = html.indexOf('<section id="settingsProjectDetailPage"');
  assert.ok(start >= 0, 'settingsProjectDetailPage section not found');
  const end = html.indexOf('</section>\n      <section', start);
  assert.ok(end > start, 'end of settingsProjectDetailPage not found');
  return html.slice(start, end);
}

// A heading counts as foldable only when it is the summary of an OPEN
// details element: <details class="card settings-fold" open> <summary …> heading.
function foldedHeadings(markup, classAttr) {
  const re = new RegExp(
    `<details ${classAttr}="card settings-fold[^"]*" open>\\s*` +
      `<summary ${classAttr}="settings-fold-summary">\\s*` +
      `<span ${classAttr}="project-details-section-heading settings-fold-heading">([^<]+)</span>`,
    'g',
  );
  return [...markup.matchAll(re)].map((m) => m[1].trim());
}

test('the project form, Admin Team and Modules each fold, and start open', () => {
  assert.deepEqual(foldedHeadings(projectEditPage(), 'class'), ['Project Details', 'Admin Team', 'Modules']);
});

test('no section on the page keeps a plain, unfoldable heading', () => {
  assert.doesNotMatch(projectEditPage(), /<h3 class="project-details-section-heading">/);
});

test('every details element on the page is closed again (balanced markup)', () => {
  const page = projectEditPage();
  const opens = (page.match(/<details\b/g) || []).length;
  const closes = (page.match(/<\/details>/g) || []).length;
  assert.equal(opens, 3);
  assert.equal(closes, opens);
});

test('Import / Export folds the same way, and starts open', () => {
  const tsx = stripJsComments(read('components/settings/wordpress-export-panel.tsx'));
  assert.deepEqual(foldedHeadings(tsx, 'className'), ['Import / Export']);
});

// Ids the vanilla app still looks up whose markup was removed BEFORE SC-956,
// so no page carries them on main either; the code guards each one for null.
// The retired "Your Projects" Active Project picker, and the old project
// Members card (renderProjectMembers returns early when its card is absent).
const RETIRED_BEFORE_SC956 = new Set([
  'settingsProjectSelector',
  'settingsProjectMembersBody',
  'settingsProjectMembersOwnerOnly',
  'settingsProjectMemberStatus',
  'settingsProjectMembersCard',
  'settingsProjectAddMemberBtn',
  'settingsProjectMemberEmail',
  'settingsProjectMemberRole',
]);

test('every id the vanilla app looks up on this page is still on it', () => {
  // Two places look ids up, and a missing one returns undefined/null at
  // runtime with no error: the App.els registry (public/js/core.js,
  // landmine 2) and direct byId('…') calls in public/js/settings.js — which
  // is where Admin Team, Modules and Clusters live. Reading only the first
  // let a renamed Admin Team id pass this test when it was break-tested.
  const sources = read('public/js/core.js') + '\n' + read('public/js/settings.js');
  const pattern = /(?:getElementById|byId)\('((?:settingsProject|settingsAdminUser|settingsModule|settingsCluster)[A-Za-z]*)'\)/g;
  const ids = [...new Set([...sources.matchAll(pattern)].map((m) => m[1]))]
    .filter((id) => !id.startsWith('settingsProjects')) // the Projects LIST page, not this one
    .filter((id) => !RETIRED_BEFORE_SC956.has(id));
  assert.ok(ids.length >= 10, `expected the project editor's ids in App.els, found ${ids.length}`);
  const page = projectEditPage();
  const missing = ids.filter((id) => !page.includes(`id="${id}"`));
  assert.deepEqual(missing, []);
});
