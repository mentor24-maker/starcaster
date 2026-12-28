#!/usr/bin/env node
/**
 * Walk EVERY admin screen in a real browser and check its title (Alphire UX
 * 4.1 and 4.4, SC-1174): exactly one visible <h1>, and no heading under it
 * bigger than it.
 *
 * Named exceptions are in `title-walk-judge.mjs` (the Thank You preview, the
 * Project Admin sign-in card). An id that opens a DIFFERENT screen (an alias,
 * like the two that open the Workspace) is listed and not judged twice.
 *
 * Headings inside a client's page drawn in the admin (`.builder-public-site`,
 * `.client-page-preview`) are not measured: they keep the client's sizes.
 *
 * USAGE (own port; never share 3001 with another worktree)
 *   PORT=3057 node server.js
 *   UI_HARNESS_BASE_URL=http://localhost:3057 UI_HARNESS_PROJECT_ID=<id> npm run check:titles
 *
 * Exit 0 passed, 1 a screen has a title problem, 2 could not take a reading
 * (no fixture project, a stale build, or the server REFUSED requests: screens
 * then draw half their data, and a green over that means nothing). Restart the
 * server before a full walk; 178 screens can use up its request allowance.
 */
import { launch, signIn, activateProject, BASE_URL } from './app-driver.mjs';
import { judgeScreen } from './title-walk-judge.mjs';
import { verdict } from './harness-exit.mjs';

const ONLY = process.argv.includes('--screen') ? process.argv[process.argv.indexOf('--screen') + 1] : null;
const VERBOSE = process.argv.includes('--verbose');
const failures = [];
const blind = [];
let judged = 0;
const aliases = [];
const exempt = [];

const { browser, page } = await launch({ width: 1440 });
try {
  await signIn(page);
  const projectId = process.env.UI_HARNESS_PROJECT_ID;
  if (!projectId) {
    blind.push('no UI_HARNESS_PROJECT_ID: screens render empty. Run `npm run seed:ui-fixture` and export the id it prints');
  } else {
    const how = await activateProject(page, projectId);
    if (String(how).startsWith('failed')) {
      blind.push(`the fixture project ${projectId} would not activate (${how})`);
    } else {
      await page.evaluate((id) => {
        window.localStorage.setItem(window.App?.CURRENT_PROJECT_ID_STORAGE_KEY || 'alphire.currentProjectId', id);
      }, projectId);
      await page.reload();
      await page.waitForTimeout(4000);
    }
  }

  const ids = await page.evaluate(() => [...document.querySelectorAll('section.app-page')].map((s) => s.id).filter(Boolean));
  if (ids.length < 100) blind.push(`only ${ids.length} screens found; the app did not finish loading`);

  const measure = () => page.evaluate(() => {
    const sec = [...document.querySelectorAll('section.app-page')].find((s) => !s.classList.contains('hidden'));
    if (!sec) return null;
    const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const mine = (el) => shown(el) && !el.closest('.builder-public-site, .client-page-preview');
    const px = (el) => parseFloat(getComputedStyle(el).fontSize);
    return {
      active: sec.id,
      h1s: [...sec.querySelectorAll('h1')].filter(mine).map(px),
      others: [...sec.querySelectorAll('h2, h3, h4, h5, h6')].filter(mine).map(px),
    };
  });

  // The server allows 500 requests a minute across everything, and a walk of
  // ~180 screens can pass it. A refused screen draws half its data, so it is
  // never judged: wait out the minute and open it again, and only when it is
  // refused three times in a row say the instrument was blind.
  // A misspelled --screen id would match nothing and print "0 screens judged"
  // like a clean run. Say so instead, naming the id.
  if (ONLY && !ids.includes(ONLY)) blind.push(`--screen ${ONLY}: no such screen id, so nothing was checked`);

  for (const id of ids) {
    if (ONLY && id !== ONLY) continue;
    let m = null;
    let refused = true;
    for (let attempt = 0; attempt < 3 && refused; attempt += 1) {
      if (attempt > 0) {
        console.log(`  (server refused requests on ${id}; waiting 65s for its allowance, then opening it again)`);
        await page.waitForTimeout(65000);
      }
      const before = page.rateLimited;
      await page.evaluate((target) => window.App.setActivePage(target), id);
      await page.waitForTimeout(1500);
      m = await measure();
      refused = page.rateLimited > before;
    }
    if (refused) {
      blind.push(`the server kept refusing requests (429) while ${id} loaded; restart it and run again`);
      break;
    }
    if (!m) { blind.push(`no screen was showing after opening ${id}`); continue; }
    if (m.active !== id) { aliases.push(`${id} -> ${m.active}`); continue; }
    if (VERBOSE) console.log(`  ${id}: h1 ${JSON.stringify(m.h1s)} under ${JSON.stringify(m.others)}`);
    const r = judgeScreen(id, m);
    if (r.exempt) { exempt.push(`${id}: ${r.exempt}`); continue; }
    judged += 1;
    if (!r.ok) failures.push(`${id}: ${r.problems.join('; ')}`);
  }
} finally {
  await browser.close();
}

console.log(`\n${BASE_URL}: ${judged} screen(s) judged, ${exempt.length} named exception(s), ${aliases.length} alias id(s)`);
for (const e of exempt) console.log(`  exempt  ${e}`);
for (const a of aliases) console.log(`  alias   ${a}`);
for (const f of failures) console.log(`  FAIL    ${f}`);
for (const b of blind) console.log(`  BLIND   ${b}`);
process.exit(verdict({ failures: failures.length, blind: blind.length }));
