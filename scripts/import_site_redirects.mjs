#!/usr/bin/env node
/**
 * Copy the hand-built redirect tables in lib/siteRedirects.mjs into the
 * site_redirects table, one project per host (SC-957).
 *
 *   node scripts/import_site_redirects.mjs            dry run: says what it would write
 *   node scripts/import_site_redirects.mjs --apply    writes, then reads the rows back
 *
 * Safe to run twice: a pair already in the table is left alone (a different
 * destination already saved there is reported, never overwritten). A host with
 * no project is reported and skipped, never guessed at.
 */
import { createRequire } from 'node:module';
import { SITE_REDIRECTS } from '../lib/siteRedirects.mjs';

const require = createRequire(import.meta.url);
const apply = process.argv.includes('--apply');
const store = require('../lib/siteRedirectsStore.js');
const { findProjectByDomain } = require('../lib/projectsStore.js');

let problems = 0;
for (const [host, table] of Object.entries(SITE_REDIRECTS)) {
  const entries = Object.entries(table);
  const found = await findProjectByDomain(host);
  if (!found.ok) {
    console.log(`${host}: no project owns this domain (${found.error}); ${entries.length} entries skipped`);
    problems += 1;
    continue;
  }
  const project = found.data;
  const owner = project.createdByUserId;
  if (!owner) {
    console.log(`${host}: project ${project.id} has no creating user to own the rows; skipped`);
    problems += 1;
    continue;
  }
  const have = await store.listRedirects(5000, project.id);
  if (!have.ok) {
    console.log(`${host}: could not read existing rows: ${have.error}`);
    problems += 1;
    continue;
  }
  const existing = new Map(have.data.map((r) => [r.from_path, r.to_path]));
  let add = 0, same = 0, differ = 0, refused = 0;
  for (const [fromRaw, to] of entries) {
    const checked = store.validatePair({ from: fromRaw, to });
    if (!checked.ok) { console.log(`  REFUSED ${fromRaw}: ${checked.error}`); refused += 1; problems += 1; continue; }
    if (existing.has(checked.from)) {
      if (existing.get(checked.from) === to) same += 1;
      else { console.log(`  DIFFERENT ${checked.from}: table has ${existing.get(checked.from)}, code has ${to} (left alone)`); differ += 1; }
      continue;
    }
    add += 1;
    if (apply) {
      const res = await store.addRedirect({ from: checked.from, to }, { projectId: project.id, userId: owner });
      if (!res.ok) { console.log(`  FAILED ${checked.from}: ${res.error}`); problems += 1; add -= 1; }
    }
  }
  console.log(`${host} (project ${project.id}): ${entries.length} in code; ${apply ? 'wrote' : 'would write'} ${add}, already there ${same}, different ${differ}, refused ${refused}`);
  if (apply) {
    const back = await store.listRedirects(5000, project.id);
    if (!back.ok) { console.log(`  read-back failed: ${back.error}`); problems += 1; continue; }
    const untenanted = back.data.filter((r) => r.project_id !== project.id || !r.owner_user_id).length;
    console.log(`  read back ${back.data.length} rows for this project; ${untenanted} missing project or owner`);
    if (untenanted) problems += 1;
  }
}
if (!apply) console.log('\nDry run: nothing written. Run again with --apply to write.');
process.exit(problems ? 1 : 0);
