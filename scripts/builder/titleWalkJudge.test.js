'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/** The verdict `npm run check:titles` gives one screen (SC-1174). */
const load = () => import('../ui/title-walk-judge.mjs');

test('one h1 with nothing bigger under it passes', async () => {
  const { judgeScreen } = await load();
  assert.equal(judgeScreen('contactsPage', { h1s: [28], others: [24, 20, 16] }).ok, true);
});

test('a screen with no h1 fails', async () => {
  const { judgeScreen } = await load();
  const r = judgeScreen('contactsPage', { h1s: [], others: [20] });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /no visible <h1>/);
});

test('a screen with two h1s fails', async () => {
  const { judgeScreen } = await load();
  const r = judgeScreen('contactsPage', { h1s: [28, 28], others: [] });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /2 visible <h1>/);
});

test('a heading bigger than the title fails', async () => {
  const { judgeScreen } = await load();
  const r = judgeScreen('contactsPage', { h1s: [28], others: [24, 32] });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /32px.*28px/);
});

test('a heading the same size as the title passes', async () => {
  const { judgeScreen } = await load();
  assert.equal(judgeScreen('contactsPage', { h1s: [28], others: [28] }).ok, true);
});

test('the named exceptions are exempt, and nothing else is', async () => {
  const { judgeScreen, EXEMPT } = await load();
  assert.deepEqual(Object.keys(EXEMPT).sort(), ['builderLandingPageThankYouPage', 'projectAdminPage']);
  assert.ok(judgeScreen('projectAdminPage', { h1s: [], others: [] }).exempt);
});
