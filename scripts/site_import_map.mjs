#!/usr/bin/env node
'use strict';
/**
 * Site Import mapper — turns a completed import job's IR into Builder
 * DRAFT pages. Spec: docs/site-import/02-mapping.md (ratified 2026-08-06).
 *
 * WHAT A RUN DOES
 *   Dry run (default): maps the IR in memory, prints + uploads the
 *   reconciliation report, writes NOTHING to Builder.
 *   --apply: takes a whole-site snapshot, backs up every page it will
 *   touch to docs/SQL/backups/, copies placeholder crops + referenced
 *   assets — and every other downloaded picture and PDF, as a "not placed"
 *   Assets row (task 86bctde7n) — into the durable SiteImportApplied/<projectId>/ namespace,
 *   then creates/updates the draft pages. Never publishes anything.
 *   MENUS (task 86bchydp6, Dane 2026-10-13): --apply also builds two saved
 *   sections, LAST, after every page write — "Top Menu" (the site's logo
 *   left, its menu with dropdowns right) and "Footer Menu" (its footer
 *   links, only when it has any) — and attaches them as canonical
 *   instances: Top Menu first on every imported page, Footer Menu last.
 *   A saved section the project already has is never written to: a name in
 *   use gets "Top Menu (strandsmovie.com)" instead. A re-run updates the
 *   sections this job created (their ids live in the map checkpoint), after
 *   backing each one up. Only pages this import created are touched.
 *   --no-menus skips both.
 *   --nav: the OLDER, deliberate step, kept for projects that already have a
 *   header master of their own — writes the imported header nav into that
 *   master (backing it up first; refusing a non-empty master without
 *   --nav-replace) and attaches it to every imported page. --nav turns the
 *   new menus off for the run, so no page ever gets two menus. Site
 *   snapshots do NOT cover masters, hence the dedicated backups.
 *
 * SAFETY (all spec-mandated)
 * - Every page lands isPublished:false. The mapper cannot publish.
 * - Clobber guard: sections the mapper wrote are hash-recorded; on re-run
 *   a section whose content changed (a human redesigned it) is SKIPPED and
 *   reported as humanModified — never overwritten. --force-section <id>
 *   overrides for one section at a time.
 * - Stale sections (SC-850): an import section (`imps_`) on a page that
 *   this build no longer produces is REMOVED when its content still matches
 *   the recorded fingerprint, and KEPT (and named in the report) when it was
 *   edited since. Without this an import fix that stops making a section
 *   left the old one on every page.
 * - Deleted pages (SC-850): a page this import made and somebody deleted is
 *   LEFT OUT of a rebuild, not made again, and the report names it.
 *   --recreate-deleted makes such pages again.
 * - The report must reconcile (every IR element accounted) or --apply
 *   refuses to run.
 * - IMPORT THEME (task 86bce9wx0, Dane 2026-10-06): --apply also creates a
 *   NEW theme named after the site ("daneofearth 1", then "… 2" on a
 *   re-import — never overwriting one he adjusted) from the captured styles
 *   (lib/site-import/theme.ts) and makes it the project's DEFAULT. The
 *   previous default's id is printed and recorded on the job; making that
 *   theme the default again undoes it. --no-theme skips it.
 * - THEME ONLY (task 86bctakkk, 2026-10-27): --theme-only makes that same
 *   theme from a completed job and does NOTHING else — no page, snapshot,
 *   asset, menu or Blob write. Dry run unless --apply. For a project whose
 *   pages were built without a theme (Alphire), which used to mean
 *   re-running the whole import. The Site Import screen's "Create theme
 *   from this import" does the same (lib/siteImportTheme.js, shared).
 * - REFRESH (task 86bcynzn5, Dane 2026-11-04: "real refresh"): a confirmed
 *   re-import (checkpoints.reimportOf) has no map checkpoint of its own, so
 *   it builds against the earlier job's — the most recent one up the chain
 *   that built pages (lib/siteImportRefresh.js). Its pages are UPDATED in
 *   place, not added beside; sections edited since the first import are kept
 *   by the clobber guard; the earlier menus are updated, not twinned. The
 *   import theme is made but NOT made the default. The run opens with
 *   "Refreshing N pages built by the import of <site> on <date>; …".
 * - FORMS ONLY (task 86bcynk0e, 2026-11-05): --forms-only swaps the form
 *   SCREENSHOTS on pages an import already built for working Form modules —
 *   for sites imported before forms were rebuilt (Strands Movie). It maps the
 *   saved IR with the same mapper, writes the forms with the same functions
 *   (lib/siteImportForms.js), and touches only the placeholder modules: a
 *   placeholder a person changed is left alone and named. Backs up each page,
 *   writes drafts, reads each back, and then republishes ONLY the pages it
 *   changed that were live and had no unpublished edits before it ran.
 *   Dry run unless --apply; the dry run writes nothing at all (no report).
 *   --skip-form <key> (repeatable) leaves one form as its picture — the
 *   dry run prints each form's key beside it.
 * - Rollback: restore the snapshot id printed at apply time
 *   (POST /api/builder/page-snapshots/:id/restore) and/or the JSON backup.
 *
 * USAGE
 *   doppler run --config prd -- node scripts/site_import_map.mjs --job <id>            # dry run
 *   doppler run --config prd -- node scripts/site_import_map.mjs --job <id> --apply
 *   doppler run --config prd -- node scripts/site_import_map.mjs --job <id> --nav [--nav-replace]
 *   ... --force-section <sectionId>   (repeatable)   ... --allow-local
 *   ... --no-theme   skip the import theme (see below)
 *   ... --theme-only [--apply]   ONLY the import theme; touches no page
 *   ... --forms-only [--apply]   ONLY forms: screenshots → Form modules, and forms it
 *       already placed brought up to date (SC-860); touches no other module
 *   ... --skip-form <key>   (with --forms-only, repeatable) keep that form a picture
 *   ... --no-menus   skip the Top Menu / Footer Menu (see MENUS above)
 *   ... --nav-master <savedSectionId> pin which header master --nav writes
 *       to (default: the one the most pages reference)
 *   ... --no-fidelity   skip the difference report a real build ends with
 *       (SC-862 — see THE DIFFERENCE REPORT below)
 *   ... --result-file <path>   write what the run planned / did as JSON (the
 *       import worker passes this when the Site Import screen's Preview build
 *       / Build draft pages buttons queued the run — task 86bcz9wcx)
 */

import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mainCheckoutDir } from './lib/main_checkout.mjs';
import { copyPromotedAssets, SourceUnreachableError } from './lib/site_import_copy.mjs';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'package.json'));

// --- env resolution + guards (same pattern as site_import_worker.mjs) ----
const MAIN_CHECKOUT = mainCheckoutDir(ROOT);
const ENV_CANDIDATES = [
  process.env.STARCASTER_ENV_FILE,
  path.join(ROOT, '.env.local.cloud-backup'),
  path.join(MAIN_CHECKOUT, '.env.local.cloud-backup'),
  path.join(ROOT, '.env.local'),
  path.join(MAIN_CHECKOUT, '.env.local'),
].filter(Boolean);

if (!process.env.SUPABASE_URL) {
  for (const candidate of ENV_CANDIDATES) {
    try {
      const parsed = {};
      for (const line of readFileSync(candidate, 'utf8').split('\n')) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m) parsed[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
      }
      if (parsed.SUPABASE_URL) {
        for (const [k, v] of Object.entries(parsed)) if (!process.env[k]) process.env[k] = v;
        break;
      }
    } catch { /* next */ }
  }
}

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const flagValue = (name) => {
  const i = args.indexOf(name);
  if (i === -1) return null;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) { console.error(`${name} requires a value.`); process.exit(1); }
  return v;
};
const flagValues = (name) => {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && args[i + 1] && !args[i + 1].startsWith('--')) out.push(args[i + 1]);
  }
  return out;
};

if (!process.env.SUPABASE_URL || !(process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) {
  console.error('No Supabase credentials found. Run through Doppler:');
  console.error('  doppler run --config prd -- node scripts/site_import_map.mjs --job <id>');
  process.exit(1);
}
if (/localhost|127\.0\.0\.1/.test(process.env.SUPABASE_URL) && !flag('--allow-local')) {
  console.error('Refusing a localhost database (--allow-local overrides for local testing).');
  process.exit(1);
}
if (!process.env.BLOB_READ_WRITE_TOKEN && !flag('--theme-only') && !flag('--forms-only')) {
  console.error('BLOB_READ_WRITE_TOKEN is missing — crops/assets copy to Vercel Blob on apply.');
  process.exit(1);
}

// Compiled code older than its source once crashed an import with no word as
// to why (86bctakmc). Rebuild it — or stop, naming the command — first.
try {
  require('./scripts/lib/build_inputs.cjs').ensureBuildCurrent(ROOT, ['site-import', 'builder-template']);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const store = require('./lib/siteImportStore.js');
const pagesStore = require('./lib/builderPagesStore.js');
const snapshotsStore = require('./lib/builderPageSnapshotsStore.js');
const savedSectionsStore = require('./lib/builderSavedSectionsStore.js');
const assetsStore = require('./lib/assetsStore.js');
const { uploadBufferToBlobAtPath } = require('./lib/blobStorage.js');
const {
  mapSite, reportReconciles, mergeMappedSections, adoptLegacySectionIds,
  writeMappedPages, summarizePageWrites, dropStaleImportSections,
  buildMenuSection, planMenuTarget, attachMenuInstances, menuSiteLabel,
  referenceSectionLinks, demoteEditedSectionLinks,
} = require('./lib/site-import/dist/map.js');
const { referenceJumpLinks } = require('./lib/siteImportJumpLinks.js');
const { planImportTheme, saveImportTheme, undoLine, importPageThemePatch, followedThemeId } = require('./lib/siteImportTheme.js');
const crmConfigStore = require('./lib/crmConfigStore.js');
const crmFormsStore = require('./lib/crmFormsStore.js');
const {
  applyImportForms, fillFormIds, checkFormLinks, planFormsOnly, replaceFormPlaceholders, formsOnlyLinkPlans,
} = require('./lib/siteImportForms.js');
const publishStore = require('./lib/builderPublishStore.js');
const {
  FIDELITY_TIMEOUT_MS, fidelityScriptArgs, fidelityFailureReason, fidelityCheckpoint, fidelitySummaryLine,
} = require('./lib/siteImportFidelityRun.js');
const {
  resolveRefreshSource, planRefresh, refreshSummaryLine, findHumanModifiedSections, themeMakesDefault,
} = require('./lib/siteImportRefresh.js');

const APPLY = flag('--apply');
const NAV = flag('--nav');
const NAV_REPLACE = flag('--nav-replace');
const NO_THEME = flag('--no-theme');
const NO_FIDELITY = flag('--no-fidelity');
const RECREATE_DELETED = flag('--recreate-deleted');
const THEME_ONLY = flag('--theme-only');
const FORMS_ONLY = flag('--forms-only');
const SKIP_FORMS = new Set(flagValues('--skip-form'));
// --nav writes the project's own header master instead; doing both would
// put two menus on every imported page.
const NO_MENUS = flag('--no-menus') || NAV;
const NAV_MASTER_ID = flagValue('--nav-master');
const FORCED_SECTIONS = new Set(flagValues('--force-section'));
const NO_CARDS_PATHS = flagValues('--no-cards');
const NO_CARDS_ALL = flag('--no-cards') && NO_CARDS_PATHS.length === 0;
const NO_SLIDESHOW_PATHS = flagValues('--no-slideshow');
const NO_SLIDESHOW_ALL = flag('--no-slideshow') && NO_SLIDESHOW_PATHS.length === 0;
const JOB_ID = flagValue('--job');
const RESULT_FILE = flagValue('--result-file');
const BACKUP_DIR = path.join(ROOT, 'docs', 'SQL', 'backups');

const log = (...parts) => console.log(...parts);
function must(res, what) {
  if (!res || res.ok === false) throw new Error(`${what}: ${res?.error || `status ${res?.status}`}`);
  return res.data;
}
/**
 * What this run planned and did, for the Site Import screen (task 86bcz9wcx).
 * Written to --result-file at the end, success or failure. Plain words only —
 * the operator reads these lines as they are.
 */
const RESULT = { mode: APPLY ? 'apply' : 'preview', pages: [], theme: null, warnings: [], refresh: '', applied: null, reportUrl: '', fidelity: null };
const warn = (line) => { RESULT.warnings.push(String(line)); };
function writeResult(extra = {}) {
  if (!RESULT_FILE) return;
  try {
    writeFileSync(RESULT_FILE, JSON.stringify({ ...RESULT, ...extra }, null, 2));
  } catch (err) {
    console.error(`could not write --result-file ${RESULT_FILE}: ${err.message || err}`);
  }
}
/**
 * A page the import recorded, or null when it has been deleted since (a
 * clean 404 — SC-850 leaves such pages out). Any other failure throws.
 */
async function readImportedPage(pageId, scope) {
  const res = await pagesStore.getPage(pageId, scope);
  if (res && res.ok === false && res.status === 404) return null;
  return must(res, `read page ${pageId}`);
}
const sha256 = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function fetchJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json();
}

async function copyBlob(fromUrl, toPathname, mimeType) {
  let buffer;
  try {
    const res = await fetch(fromUrl, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buffer = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    throw new SourceUnreachableError(`${err.message || err} copying ${fromUrl}`);
  }
  const up = await uploadBufferToBlobAtPath({ pathname: toPathname, mimeType, fileBuffer: buffer });
  return must(up, `Blob copy to ${toPathname}`).location;
}

/**
 * A page's own background and the text colours that read on it (task
 * 86bctde6u), as a patch for a page write. On a re-import it is applied only
 * where the page has no background of its own yet — one somebody set in the
 * Builder is theirs. Text colours go into the page's stored theme, which the
 * renderer lets win over a named theme exactly when the page paints its own
 * background (resolveRenderTheme). Empty when the page follows the theme.
 */
function pageGroundPatch(page, current) {
  if (!page.pageBackground || !page.textColors) return {};
  const existing = current?.pageBackground;
  if (existing && existing.mode && existing.mode !== 'none') return {};
  const theme = current?.theme && typeof current.theme === 'object' ? current.theme : {};
  const typography = theme.typography && typeof theme.typography === 'object' ? theme.typography : {};
  const { text, heading, link } = page.textColors;
  return {
    pageBackground: { ...(existing || {}), ...page.pageBackground },
    theme: {
      ...theme,
      typography: {
        ...typography,
        colors: { ...(typography.colors || {}), text, heading, link, linkHover: link },
      },
    },
  };
}

/** Deep string replace of job-namespace URLs with applied-namespace URLs. */
function rewriteUrls(value, urlMap) {
  let json = JSON.stringify(value);
  for (const [from, to] of urlMap) json = json.split(JSON.stringify(from).slice(1, -1)).join(JSON.stringify(to).slice(1, -1));
  return JSON.parse(json);
}

async function main() {
  if (!JOB_ID) {
    console.error('Usage: doppler run --config prd -- node scripts/site_import_map.mjs --job <id> [--apply] [--no-menus] [--nav]');
    process.exit(1);
  }
  let job = must(await store.getJob(JOB_ID), 'load job');
  const scope = { projectId: job.projectId, userId: job.ownerUserId || '' };
  if (THEME_ONLY && FORMS_ONLY) throw new Error('--theme-only and --forms-only are separate passes — run one at a time.');
  if (!THEME_ONLY && !FORMS_ONLY) log(`Mode:    ${APPLY ? 'APPLY (writes drafts)' : 'DRY RUN (no writes)'}${NAV ? ' + NAV' : ''}${NO_MENUS ? ' (no menus)' : ''}`);
  log(`Job:     ${job.id} (${job.sourceUrl})`);
  log(`Project: ${job.projectId}`);
  if (THEME_ONLY) return runThemeOnly(job, scope);
  if (FORMS_ONLY) return runFormsOnly(job, scope);
  const irUrl = job.checkpoints?.normalize?.blobPath;
  if (!irUrl) throw new Error('Job has no normalize checkpoint — run the import worker first.');
  const ir = await fetchJson(irUrl);

  // A confirmed re-import has no map checkpoint of its own: it REFRESHES the
  // pages the earlier import built (task 86bcynzn5), so it starts from that
  // job's page ids, section fingerprints and menu sections. Without this every
  // earlier page counted as a taken address and a second set landed beside it.
  const { prior, refresh, unbuiltChain } = await resolveRefreshSource(job, async (id) => {
    const res = await store.getJob(id);
    if (res && res.ok === false && res.status === 404) return null;
    return must(res, `load earlier import ${id}`);
  });
  if (refresh) {
    log(`Refresh: this is a re-import — building against the pages job ${refresh.job.id} (${refresh.job.sourceUrl}) built.`);
  } else if (unbuiltChain?.length) {
    log(`Re-import of ${unbuiltChain.map((j) => j.id).join(' → ')}, none of which had pages built — this is a first build.`);
  }
  const priorPageIds = prior.pageIds || {};
  const priorHashes = prior.sectionHashes || {};

  // Existing pages: slugs the mapper must not claim + the re-run targets.
  const existingPages = must(await pagesStore.listPages(5000, scope), 'list pages');
  const importOwnedIds = new Set(Object.values(priorPageIds));
  const existingSlugs = existingPages.filter((p) => !importOwnedIds.has(String(p.id))).map((p) => p.slug).filter(Boolean);

  const out = mapSite(ir, {
    existingSlugs,
    skipAllSlideshows: NO_SLIDESHOW_ALL,
    skipSlideshowPaths: NO_SLIDESHOW_PATHS,
    skipAllCardGrids: NO_CARDS_ALL,
    skipCardGridPaths: NO_CARDS_PATHS,
    menus: !NO_MENUS,
  });

  // ---- Old section names (task 86bcyrt21) ---------------------------------
  // Section ids used to start with the page's crawl position and now start
  // with its address. A page this job built under the old names keeps its
  // sections: each is renamed to its new id, and its fingerprint carried
  // across, so the guard below still knows which ones somebody edited. An
  // untouched section is fingerprinted as renamed (the mapper refreshes it);
  // an edited one keeps its old fingerprint, which no longer matches, so it
  // stays protected.
  const sectionHashesIn = { ...priorHashes };
  const pageForId = new Map();
  let adoptedCount = 0;
  for (const page of out.pages) {
    const existingId = priorPageIds[page.key];
    if (!existingId) continue;
    pageForId.set(String(existingId), page);
    const current = existingPages.find((p) => String(p.id) === String(existingId));
    if (!current) continue;
    const before = current.layoutSections || [];
    const { sections, renames } = adoptLegacySectionIds(before, page.sections);
    if (!renames.size) continue;
    for (const [oldId, newId] of renames) {
      const oldHash = priorHashes[oldId];
      if (!oldHash) continue;
      const was = before.find((sec) => sec.id === oldId);
      const now = sections.find((sec) => sec.id === newId);
      sectionHashesIn[newId] = sha256(was) === oldHash ? sha256(now) : oldHash;
    }
    current.layoutSections = sections;
    adoptedCount += renames.size;
  }
  if (adoptedCount) log(`Old section names: ${adoptedCount} section(s) built under crawl-order ids recognised and renamed — none added twice.`);
  const adoptOldNames = (fresh) => {
    const page = pageForId.get(String(fresh.id));
    if (!page) return fresh;
    return { ...fresh, layoutSections: adoptLegacySectionIds(fresh.layoutSections || [], page.sections).sections };
  };

  // ---- Clobber guard (dry run computes it too, so reports are identical) --
  const protectedSections = findHumanModifiedSections(out.pages, {
    priorPageIds, sectionHashes: sectionHashesIn, existingPages, forced: FORCED_SECTIONS, fingerprint: sha256,
  });
  for (const { section } of protectedSections) {
    const form = section.dispositions.form || 0;
    out.report.elements.humanModified += section.dispositions.mapped + section.dispositions.placeholder + form;
    out.report.elements.mapped -= section.dispositions.mapped;
    out.report.elements.placeholder -= section.dispositions.placeholder;
    out.report.elements.form -= form;
  }
  const protectedIds = new Set(protectedSections.map((p) => p.section.id));
  // A jump link to a section a person edited would point at an anchor name
  // the kept copy never received: list it as a leftover, not as linked, and
  // do not store it by reference (review of SC-854). Before the dry run's
  // report, so preview and apply say the same thing.
  out.sectionLinks = demoteEditedSectionLinks(
    out.report, out.sectionLinks || [], new Map(protectedSections.map((p) => [p.section.id, p.live])),
  );
  const refreshLine = refresh
    ? refreshSummaryLine(refresh, planRefresh(out.pages, priorPageIds, existingPages), protectedIds.size, { recreateDeleted: RECREATE_DELETED })
    : '';

  // ---- Stale sections and deleted pages (SC-850) --------------------------
  // Planned against the startup listing so the dry run says exactly what
  // --apply will do; --apply asks the same question again of each page as it
  // reads it at write time.
  const staleIo = { recordedHash: (id) => sectionHashesIn[id], fingerprint: sha256 };
  const sectionLabel = (s) => `${s.id}${s.title || s.name ? ` ("${s.title || s.name}")` : ''}`;
  const liveIds = new Set(existingPages.map((p) => String(p.id)));
  const deletedPages = out.pages.filter((p) => priorPageIds[p.key] && !liveIds.has(String(priorPageIds[p.key])));
  const leftOutKeys = new Set(RECREATE_DELETED ? [] : deletedPages.map((p) => p.key));
  const stalePlan = [];
  for (const page of out.pages) {
    const current = existingPages.find((p) => String(p.id) === String(priorPageIds[page.key] || ''));
    if (!current) continue;
    const { removed, keptEdited } = dropStaleImportSections(current.layoutSections || [], page.sections, staleIo);
    if (removed.length || keptEdited.length) stalePlan.push({ page, removed, keptEdited });
  }

  // ---- Report ------------------------------------------------------------
  if (refreshLine) log(`\n${refreshLine}`);
  RESULT.refresh = refreshLine;
  {
    const existingIds = new Set(existingPages.map((p) => String(p.id)));
    const nameByKey = new Map(out.pages.map((p) => [p.key, p.name]));
    RESULT.pages = out.report.pages.filter((p) => !leftOutKeys.has(p.key)).map((p) => ({
      path: p.path,
      slug: p.slug,
      name: nameByKey.get(p.key) || p.slug,
      action: priorPageIds[p.key] && existingIds.has(String(priorPageIds[p.key])) ? 'update' : 'create',
      modules: p.modules,
      placeholders: p.placeholders,
    }));
  }
  if (out.report.skipped.length) warn(`${out.report.skipped.length} part(s) of the old site could not be placed on any page.`);
  if (protectedIds.size) warn(`${protectedIds.size} section(s) were edited by a person since the last build and will be left exactly as they are.`);
  if (deletedPages.length) {
    const names = deletedPages.map((p) => `/${p.slug}`).join(', ');
    warn(RECREATE_DELETED
      ? `${deletedPages.length} page(s) this import made were deleted since the last build and will be made again (--recreate-deleted): ${names}.`
      : `${deletedPages.length} page(s) this import made were deleted since the last build, left out: ${names}.`);
  }
  const keptStale = stalePlan.flatMap((p) => p.keptEdited.map((s) => `/${p.page.slug}: ${sectionLabel(s)}`));
  if (keptStale.length) {
    warn(`${keptStale.length} old section(s) this build no longer makes were edited since the last build, so they stay: ${keptStale.join('; ')}.`);
  }
  log('\nReconciliation:', JSON.stringify(out.report.elements));
  if (out.report.skipped.length) log('Skipped:', JSON.stringify(out.report.skipped, null, 2));
  for (const p of out.report.pages) {
    log(`  ${p.path}  →  /${p.slug}   ${p.modules} modules (${p.placeholders} placeholders)${p.background ? `   own background ${p.background}` : ""}`);
  }
  if (out.report.repeatCaptures.length) {
    // Capture reached one page by more than one URL. Mapped once — the
    // alternative was every copy piled onto one page (task 86bch6ger).
    log(`${out.report.repeatCaptures.length} duplicate capture(s) skipped (same path, same content as one already mapped):`);
    for (const r of out.report.repeatCaptures) log(`  ${r.path}  (${r.url}, ${r.elements} elements)`);
  }
  log(`Pages: ${out.pages.length} — each becomes its own Builder page.`);
  if (deletedPages.length) {
    log(`Deleted since the last build${RECREATE_DELETED ? ' — made again (--recreate-deleted)' : ', left out (--recreate-deleted makes them again)'}:`);
    for (const p of deletedPages) log(`  /${p.slug} (was page ${priorPageIds[p.key]})`);
  }
  if (stalePlan.length) {
    log('Old sections this build no longer makes:');
    for (const { page, removed, keptEdited } of stalePlan) {
      log(`  /${page.slug}: ${removed.length} removed (untouched since the import made them), ${keptEdited.length} kept (edited since)`);
      for (const s of keptEdited) log(`     kept: ${sectionLabel(s)}`);
    }
  }
  RESULT.staleSections = stalePlan.map(({ page, removed, keptEdited }) => ({
    slug: page.slug, removed: removed.length, kept: keptEdited.map((s) => s.id),
  }));
  RESULT.leftOutPages = RECREATE_DELETED ? [] : deletedPages.map((p) => ({ slug: p.slug, pageId: String(priorPageIds[p.key]) }));
  if (protectedIds.size) {
    log(`Hash guard: ${protectedIds.size} section(s) human-modified — will be left untouched:`);
    for (const { page, section } of protectedSections) log(`  ${page.slug} :: ${section.id} (${section.title})`);
  }
  if (NO_SLIDESHOW_ALL) {
    log('Slideshows: vetoed for this run (--no-slideshow) — image runs stay as images.');
  } else if (NO_SLIDESHOW_PATHS.length) {
    log(`Slideshows: vetoed on ${NO_SLIDESHOW_PATHS.join(', ')}`);
  }
  if (out.slideshows.length) {
    log('\nWill consolidate image runs into slideshows (an intent guess — veto below):');
    for (const plan of out.slideshows) {
      log(`  ${plan.pagePath || '/'}  →  ${plan.slideCount} slides, absorbs ${plan.absorbedIds.length} image element(s)`);
      log(`     keep them as images with: --no-slideshow ${plan.pagePath || '/'}`);
    }
    log('  (already applied? scripts/site_import_revert_slideshow.mjs restores the images)\n');
  }
  if (NO_CARDS_ALL) {
    log('Card grids: vetoed for this run (--no-cards) — repeated blocks stay as separate modules.');
  } else if (NO_CARDS_PATHS.length) {
    log(`Card grids: vetoed on ${NO_CARDS_PATHS.join(', ')}`);
  }
  if (out.cardGrids?.length) {
    // Same reasoning as slideshows: this is an inference about INTENT, so
    // the guess and the evidence for it are printed before anything is
    // written, with the veto right next to them.
    log('\nWill consolidate repeated blocks into Feature Cards (an intent guess — veto below):');
    for (const plan of out.cardGrids) {
      log(`  ${plan.pagePath || '/'}  →  ${plan.cardCount} cards, absorbs ${plan.absorbedIds.length} element(s)`);
      log(`     matched shape: ${plan.signature}`);
      log(`     titles: ${plan.titles.join(' | ')}`);
      log(`     keep them separate with: --no-cards ${plan.pagePath || '/'}`);
    }
    log('');
  }
  if (out.report.placeholderPatterns?.length) {
    // Placeholders are the importer admitting it has no rule for
    // something. Grouped and ranked, a big group with a simple shape is a
    // mapping rule waiting to be written — that is how image-only tables
    // were found (13 of delraytennis.com's 16 "tables").
    log('\nPlaceholders by shape (each is content with no mapping rule yet):');
    for (const pattern of out.report.placeholderPatterns.slice(0, 8)) {
      log(`  ${String(pattern.count).padStart(3)}x  ${pattern.signature}`);
    }
    log('');
  }
  log(`Assets: promote ${out.report.assets.promoted}, not placed but kept ${out.report.assets.unplaced}, crops ${out.report.assets.cropsCopied}, left in namespace ${out.report.assets.leftInNamespace}`);
  logMenuPlan(job, out, prior);
  logJumpLinks(out);
  logTextPictures(out);
  logFormsPlan(out, prior);

  if (!reportReconciles(out.report)) {
    throw new Error('Report does not reconcile — refusing to proceed. This is a mapper bug; file it.');
  }
  const reportUrl = must(await uploadBufferToBlobAtPath({
    pathname: `SiteImport/${job.id}/map-report.json`,
    mimeType: 'application/json',
    fileBuffer: Buffer.from(JSON.stringify(out.report, null, 2)),
  }), 'upload report').location;
  log(`Report: ${reportUrl}`);
  RESULT.reportUrl = reportUrl;

  // Dry-run nav preview only. On --apply the nav step runs LAST (below):
  // it mutates pages (attaching the master instance), and any page write
  // that follows from pre-fetched state would silently strip those
  // attachments — which is exactly what happened on 2026-08-06 (the menu
  // vanished from the public site after a combined --nav --apply run).
  if (NAV && !APPLY) await runNav(job, scope, out);

  // The import theme: derived now so the dry run shows exactly what --apply
  // would save. Named against the project's CURRENT themes.
  const themePlan = NO_THEME ? null : await planImportTheme(job, scope, { ir });
  // A refresh makes its theme but leaves the project's default alone: the
  // site has been running on whatever default it has since the first import,
  // possibly one Dane chose, and a refresh is not a new look.
  const makeThemeDefault = themeMakesDefault(refresh);
  if (themePlan) {
    log(makeThemeDefault
      ? `\nImport theme "${themePlan.name}" (becomes the project default on --apply):`
      : `\nImport theme "${themePlan.name}" (made on --apply, NOT made the default — this is a refresh; the current default stays):`);
    for (const note of themePlan.notes) log(`  ${note}`);
    RESULT.theme = {
      name: themePlan.name,
      palette: themePlan.theme?.palette && typeof themePlan.theme.palette === 'object' ? themePlan.theme.palette : {},
      notes: themePlan.notes || [],
      makesDefault: makeThemeDefault,
    };
  } else {
    log('\nImport theme: skipped (--no-theme).');
    RESULT.theme = { skipped: true };
  }

  if (!APPLY) {
    log('\nDry run complete. Re-run with --apply to create the draft pages.');
    return;
  }

  // ---- APPLY -------------------------------------------------------------
  // 1. Whole-site snapshot (pages only — the nav step has its own master
  //    backup) + JSON backup of pages we will update.
  const snapshot = must(await snapshotsStore.createPageSnapshot(
    { label: `pre-site-import-map ${job.id}`, pages: existingPages }, scope
  ), 'create snapshot');
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(BACKUP_DIR, `site_import_map_${job.id}_${stamp}.json`);
  writeFileSync(backupPath, JSON.stringify({ jobId: job.id, snapshotId: snapshot.id, pages: existingPages }, null, 2));
  log(`Snapshot: ${snapshot.id}  Backup: ${path.relative(ROOT, backupPath)}`);

  // 2. Copy crops + promoted assets + overflow HTML into the durable
  //    project namespace; build the URL rewrite map.
  const applied = `SiteImportApplied/${job.projectId}`;
  const urlMap = new Map();
  for (const crop of out.copyPlan.crops) {
    if (urlMap.has(crop.fromUrl)) continue;
    urlMap.set(crop.fromUrl, await copyBlob(crop.fromUrl, `${applied}/crops/${crop.sourceId}.png`, 'image/png'));
  }
  const uncopyable = [
    ...await copyPromotedAssets(out.copyPlan.assets, copyBlob, applied, urlMap),
    // Downloaded files no page uses (task 86bctde7n): same deterministic
    // paths, so a re-run copies onto itself rather than beside itself.
    ...await copyPromotedAssets(out.copyPlan.unplaced, copyBlob, applied, urlMap),
  ];
  if (uncopyable.length) {
    log(`${uncopyable.length} image(s) could not be copied — the original site refused them; they keep their original address:`);
    for (const s of uncopyable) log(`  ${s.fromUrl}  (${s.reason})`);
    warn(`${uncopyable.length} picture(s) could not be copied because the old site refused them; they still point at the old site.`);
  }
  const overflowUrls = new Map();
  for (const overflow of out.copyPlan.sourceOverflows) {
    overflowUrls.set(overflow.moduleId, must(await uploadBufferToBlobAtPath({
      pathname: `${applied}/source/${overflow.sourceId}.html`,
      mimeType: 'text/html',
      fileBuffer: Buffer.from(overflow.html),
    }), 'upload overflow source').location);
  }
  log(`Copied ${urlMap.size} blob(s) + ${overflowUrls.size} overflow source(s) to ${applied}/`);

  // 3. Promote referenced assets into the project's library (URL = copied
  //    URL, same string that lands in the page JSON, so "Used In" matches).
  //    Keyed by location, because --apply is re-run routinely — a second
  //    pass, a later --nav pass — and an unconditional create minted a
  //    fresh row every time. The blob copy above is idempotent (a
  //    deterministic path), so this must be too, or the library fills with
  //    rows pointing at one file: 335 rows for 48 images in Delray inside
  //    three days (2026-08-09).
  const libraryRows = must(await assetsStore.listAssets(scope), 'list project assets');
  const knownLocations = new Set(libraryRows.map((row) => row.location).filter(Boolean));
  let promoted = 0;
  for (const asset of out.copyPlan.assets) {
    const location = urlMap.get(asset.fromUrl) || asset.fromUrl;
    if (!location || knownLocations.has(location)) continue;
    knownLocations.add(location);
    must(await assetsStore.createAsset({
      assetName: asset.originalUrl.split('/').pop() || asset.assetId,
      assetType: (asset.mimeType || '').startsWith('image/') ? 'Image' : 'File',
      category: 'Site Import',
      location,
      caption: asset.altText,
      comments: `Imported from ${asset.originalUrl} (job ${JOB_ID})`,
    }, scope), `promote asset ${asset.assetId}`);
    promoted += 1;
  }
  log(`Assets promoted: ${promoted} new, ${out.copyPlan.assets.length - promoted} already in the library.`);

  // 3b. Every other downloaded picture and PDF gets a row too, marked as not
  //     placed (task 86bctde7n) — Alphire downloaded 48 files and Assets
  //     showed 10. Same location key, so a re-apply adds nothing twice; and
  //     a file the origin refused stays out rather than pointing elsewhere.
  const createdLocations = [];
  for (const asset of out.copyPlan.unplaced) {
    const location = urlMap.get(asset.fromUrl);
    if (!location || knownLocations.has(location)) continue;
    knownLocations.add(location);
    const file = asset.originalUrl.replace(/[#?].*$/, '').split('/').pop() || asset.assetId;
    must(await assetsStore.createAsset({
      assetName: file,
      assetType: (asset.mimeType || '').startsWith('image/') ? 'Image' : 'File',
      category: 'Site Import',
      location,
      caption: asset.altText,
      comments: `Not placed on any page. Downloaded from ${asset.originalUrl} (job ${JOB_ID})`,
    }, scope), `add unplaced asset ${asset.assetId}`);
    createdLocations.push(location);
  }
  log(`Assets not placed on any page: ${createdLocations.length} new, ${out.copyPlan.unplaced.length - createdLocations.length} already in the library.`);

  // Read the rows back (landmine 12): an insert that "succeeds" can land
  // with no tenant, and then the row is in nobody's Assets.
  if (createdLocations.length) {
    const after = must(await assetsStore.listAssets(scope), 'read back project assets');
    const byLocation = new Map(after.map((row) => [row.location, row]));
    const untenanted = createdLocations.filter((loc) => {
      const row = byLocation.get(loc);
      return !row || !row.project_id || !row.owner_user_id;
    });
    if (untenanted.length) {
      console.error(`\nERROR: ${untenanted.length} new Assets row(s) did not read back with both project_id and owner_user_id:`);
      for (const loc of untenanted) console.error(`  ${loc}`);
      warn(`${untenanted.length} new picture(s) in Assets did not save against this project.`);
      process.exitCode = 1;
    } else {
      log(`  read back: all ${createdLocations.length} carry project_id and owner_user_id.`);
    }
  }

  // 3c. Forms (task 86bcynjx2): rebuild each source form as a Starcaster
  //     form BEFORE the pages, so each page's Form module is written with
  //     its form's id already in it. Add-only on the CRM; a re-run updates
  //     the forms recorded in the checkpoint instead of making twins.
  let formIds = {};
  let formCheckpoint = { ...(prior.forms || {}) };
  if (out.forms.length) {
    log(`\nForms: rebuilding ${out.forms.length} form(s) under Contacts › Forms`);
    const applied = await applyImportForms(out.forms, {
      configStore: crmConfigStore,
      formsStore: crmFormsStore,
      scope,
      prior: prior.forms || {},
      log,
    });
    formIds = applied.formIds;
    formCheckpoint = { ...formCheckpoint, ...applied.checkpoint };
    for (const r of applied.results) {
      const entry = out.report.forms.rebuilt.find((f) => f.key === r.key);
      if (entry) { entry.outcome = r.outcome; entry.formId = r.formId; }
      log(`  "${r.name}" (${r.formId}): ${r.outcome}, ${r.questions} question(s); read back with project_id and owner_user_id`);
    }
    // Recorded NOW, not with the rest of the checkpoint: if a page write
    // below fails, the next run must still find these forms, not make twins.
    job = must(await store.updateJob(job.id, {
      checkpoints: { ...(job.checkpoints || {}), map: { ...(job.checkpoints?.map || {}), forms: formCheckpoint } },
    }), 'record form ids');
  }

  // 3b. The import theme: create, make default, READ BACK (landmine 12 —
  //     an insert that "succeeds" can still land without its tenant). Saved
  //     BEFORE the pages, because every page this run writes names it: a page
  //     that names no theme gets none of its type or text colours on the live
  //     site, only the shell's colours (SC-861 — Bayside's headings went live
  //     in the app's own blue).
  let themeCheckpoint = null;
  if (themePlan) {
    themeCheckpoint = await saveImportTheme(themePlan, scope, { makeDefault: makeThemeDefault });
    if (makeThemeDefault) {
      log(`Theme "${themeCheckpoint.name}" created (${themeCheckpoint.id}) and is now the project default.`);
      log(`  ${undoLine(themeCheckpoint)}`);
    } else {
      log(`Theme "${themeCheckpoint.name}" created (${themeCheckpoint.id}); the project default is unchanged (refresh).`);
    }
  }
  const pageTheme = {
    followThemeId: followedThemeId(themePlan, themeCheckpoint),
    previousDefaultId: themeCheckpoint?.previousDefaultId || '',
  };
  if (pageTheme.followThemeId) log(`  every page this run writes names theme ${pageTheme.followThemeId}, unless it was pointed at another theme on purpose`);

  // 4. Write pages: rewrite URLs, attach overflow links, strip engine
  //    bookkeeping, respect the hash guard, create or update.
  const sectionHashes = { ...sectionHashesIn };
  /** pageId -> section ids this run owns; hashed at the very end. */
  const ownedSectionIds = new Map();
  // Keyed by page.key, never by source path: two captures of "/" keyed by
  // path found each other's page and were appended onto it (86bch6ger).
  /** pageId -> { slug, removed ids } — read back after the loop. */
  const staleRemoved = new Map();
  const { pageIds, writes, leftOut } = await writeMappedPages(out.pages, {
    priorPageIds,
    recreateDeleted: RECREATE_DELETED,
    prepareSections: (page) => page.sections.map(({ sourceElementIds, dispositions, ...section }) => {
      const clean = rewriteUrls(section, urlMap);
      fillFormIds([clean], formIds);
      for (const module of clean.modules) {
        const overflowUrl = overflowUrls.get(module.id);
        if (overflowUrl) module.settings.importSourceHtmlUrl = overflowUrl;
      }
      return clean;
    }),
    getPage: async (id) => {
      const fresh = await pagesStore.getPage(id, scope);
      // Only a clean "not found" means the page was deleted (and is then
      // left out). A failed read must stop the run, never pass as deleted.
      if (fresh && fresh.ok === false && fresh.status === 404) return null;
      return adoptOldNames(must(fresh, `read page ${id}`));
    },
    createPage: async (page, sections) => must(await pagesStore.createPage({
      name: page.name,
      slug: page.slug,
      templateId: '',
      templateKind: 'modular',
      isPublished: false,
      layoutSections: sections,
      ...pageGroundPatch(page, null),
      ...importPageThemePatch(null, pageTheme),
    }, scope), `create ${page.slug}`),
    updatePage: async (page, current, merged) =>
      must(await pagesStore.updatePage(current.id, { ...current, layoutSections: merged, ...pageGroundPatch(page, current), ...importPageThemePatch(current, pageTheme) }, scope), `update ${page.slug}`),
    mergeSections: (existing, incoming, page) => {
      const stale = dropStaleImportSections(existing, incoming, staleIo);
      const pageId = String(priorPageIds[page.key]);
      if (stale.removed.length) staleRemoved.set(pageId, { slug: page.slug, ids: stale.removed.map((s) => s.id) });
      if (stale.removed.length || stale.keptEdited.length) {
        log(`  /${page.slug}: removed ${stale.removed.length} old section(s) this build no longer makes; kept ${stale.keptEdited.length} edited since`);
      }
      return mergeMappedSections(stale.sections, incoming, protectedIds);
    },
    onWrite: (page, pageId, sections, action) => {
      ownedSectionIds.set(pageId, sections.map((s) => s.id).filter((id) => !protectedIds.has(id)));
      const reportPage = out.report.pages.find((p) => p.key === page.key);
      if (reportPage) reportPage.builderPageId = pageId;
      log(`  ${action === 'created' ? 'created' : 'updated'} /${page.slug} (page ${pageId}, draft)`);
    },
  });
  const writeSummary = summarizePageWrites(out.pages.length - leftOut.length, writes);
  log(`Pages: ${writeSummary.created} created, ${writeSummary.updated} updated — ${writeSummary.distinctPages} distinct page(s) for ${out.pages.length - leftOut.length} in the report.`);
  if (leftOut.length) log(`  left out ${leftOut.length} page(s) deleted since the last build: ${leftOut.map((p) => `/${p.slug}`).join(', ')}`);
  // A page left out here that the startup listing still had was deleted
  // while this run was going; say so rather than let the report disagree.
  const lateDeleted = leftOut.filter((p) => !leftOutKeys.has(p.key));
  if (lateDeleted.length) warn(`${lateDeleted.length} page(s) were deleted while this build ran and were left out: ${lateDeleted.map((p) => `/${p.slug}`).join(', ')}.`);

  // 4-. Read back every page a stale section was removed from (SC-850): the
  //     write succeeding does not prove the section is gone.
  for (const [pageId, { slug, ids }] of staleRemoved) {
    const after = must(await pagesStore.getPage(pageId, scope), `read back /${slug}`);
    const still = (after.layoutSections || []).filter((s) => ids.includes(s.id)).map((s) => s.id);
    if (still.length) {
      console.error(`\nERROR: /${slug} (page ${pageId}) still holds ${still.length} old section(s) after the write: ${still.join(', ')}`);
      warn(`/${slug}: ${still.length} old section(s) did not come off the page.`);
      process.exitCode = 1;
    } else {
      log(`  read back /${slug}: the ${ids.length} removed section(s) are gone`);
    }
    for (const id of ids) if (!still.includes(id)) delete sectionHashes[id];
  }
  if (writeSummary.problems.length) {
    // Not thrown: the pages are already written, and the checkpoint below
    // must still record them so a re-run finds them. But the run fails.
    console.error('\nERROR: what was written does not match the report:');
    for (const problem of writeSummary.problems) console.error(`  ${problem}`);
    for (const problem of writeSummary.problems) warn(problem);
    process.exitCode = 1;
  }

  // 4-. Read back the theme each page names (SC-861): a page left naming
  //     none renders with no theme type at all on the live site.
  if (pageTheme.followThemeId) {
    const unnamed = [];
    for (const page of out.pages) {
      const id = pageIds[page.key];
      if (!id) continue;
      const after = must(await pagesStore.getPage(id, scope), `read back /${page.slug}`);
      if (!String(after.themeId || '').trim()) unnamed.push(`/${page.slug}`);
    }
    if (unnamed.length) {
      console.error(`\nERROR: ${unnamed.length} page(s) name no theme after the write: ${unnamed.join(', ')}`);
      warn(`${unnamed.length} page(s) name no theme, so their headings and links ignore the import theme on the live site.`);
      process.exitCode = 1;
    } else {
      log('Theme: read back — every page this run wrote names a theme.');
    }
  }

  // 4-. Jump links by reference, now that every page has its id (SC-854).
  //     Never throws: the checkpoint below must still record these pages,
  //     or the next run builds a second set. A failed page fails the run.
  const jump = await referenceJumpLinks({
    out, pageIds, ownedSectionIds, pagesStore, scope, referenceSectionLinks,
    log, warn, error: (line) => console.error(`\n${line}`),
  });
  if (jump.failed.length) process.exitCode = 1;

  // 4a. Read the Form modules back: each must hold its form's id.
  if (out.forms.length) {
    const pagesByKey = new Map();
    for (const page of out.pages) {
      const id = pageIds[page.key];
      if (!id) continue;
      const fresh = await pagesStore.getPage(id, scope);
      if (fresh.ok && fresh.data) pagesByKey.set(page.key, fresh.data);
    }
    const links = checkFormLinks(out.forms, formIds, pagesByKey, protectedIds);
    if (links.problems.length) {
      console.error('\nERROR: a Form module does not hold its form\'s id:');
      for (const problem of links.problems) console.error(`  ${problem}`);
      warn(`${links.problems.length} form(s) on the new pages are not linked to their rebuilt form.`);
      process.exitCode = 1;
    } else {
      log(`Forms: read back ${links.checked} Form module(s) — each holds its form's id.`);
    }
    if (links.skipped.length) log(`  not rewritten (section edited by a person, so protected): ${links.skipped.join(', ')}`);
  }

  // 5. Checkpoint + final report (now carrying page ids).
  const checkpoints = {
    ...(job.checkpoints || {}),
    map: {
      at: new Date().toISOString(),
      snapshotId: snapshot.id,
      reportUrl,
      pageIds,
      sectionHashes,
      appliedNamespace: applied,
      ...(refresh ? { refreshedFrom: refresh.job.id } : {}),
      ...(themeCheckpoint ? { theme: themeCheckpoint } : {}),
      // How a re-run finds the forms it made (task 86bcynjx2).
      ...(Object.keys(formCheckpoint).length ? { forms: formCheckpoint } : {}),
      // Carried over until the menu step below replaces it: these ids are
      // how a re-run finds the sections it made instead of minting twins.
      ...(prior.menus ? { menus: prior.menus } : {}),
    },
  };
  job = must(await store.updateJob(job.id, { checkpoints }), 'record map checkpoint');
  must(await uploadBufferToBlobAtPath({
    pathname: `SiteImport/${job.id}/map-report.json`,
    mimeType: 'application/json',
    fileBuffer: Buffer.from(JSON.stringify(out.report, null, 2)),
  }), 'update report');
  RESULT.applied = {
    created: writeSummary.created,
    updated: writeSummary.updated,
    pages: writeSummary.distinctPages,
    snapshotId: snapshot.id,
    backup: path.relative(ROOT, backupPath),
    theme: themeCheckpoint ? { name: themeCheckpoint.name, madeDefault: themeCheckpoint.madeDefault } : null,
  };
  log(`\nAPPLY complete: ${writeSummary.distinctPages} draft page(s) (${writeSummary.created} created, ${writeSummary.updated} updated). Nothing was published.`);
  if (refreshLine) log(refreshLine);
  log(`Rollback: restore snapshot ${snapshot.id} (Builder > page snapshots) or ${path.relative(ROOT, backupPath)}`);

  // Menus and nav LAST: nothing may write pages after the master instances
  // attach (2026-08-06: a page write from pre-fetched state stripped them).
  if (!NO_MENUS) {
    const menuIds = await runMenus(job, scope, out, urlMap, checkpoints);
    checkpoints.map = { ...checkpoints.map, menus: menuIds };
  }
  if (NAV) await runNav(job, scope, out);

  // Fingerprint the sections only NOW, once every write in this run has
  // landed. Hashing them during the write loop recorded a state the nav
  // step then changed (attaching the master re-serializes the whole page),
  // so the next run saw a mismatch and the clobber guard protected the
  // pages from the mapper itself — 150 elements reported human-modified
  // on 2026-08-07 with nobody having touched them.
  const settledHashes = { ...sectionHashes };
  for (const [pageId, sectionIds] of ownedSectionIds) {
    if (!sectionIds.length) continue;
    const settled = await pagesStore.getPage(pageId, scope);
    if (!settled.ok) continue;
    for (const section of settled.data.layoutSections || []) {
      if (sectionIds.includes(section.id)) settledHashes[section.id] = sha256(section);
    }
  }
  must(await store.updateJob(job.id, {
    checkpoints: { ...checkpoints, map: { ...checkpoints.map, sectionHashes: settledHashes } },
  }), 'record settled section hashes');
  log(`Clobber guard: fingerprinted ${Object.keys(settledHashes).length} import-owned section(s).`);

  // 6. The difference report, LAST — it measures the pages as built.
  if (NO_FIDELITY) {
    log('\nDifference report: skipped (--no-fidelity).');
  } else {
    await runDifferenceReport(job.id);
  }
}

/**
 * THE DIFFERENCE REPORT (SC-862). A real build ends by running
 * scripts/site_import_fidelity.mjs over the pages it just wrote and recording
 * the outcome on the job (checkpoints.fidelity), so the Imports screen shows
 * it without anyone having to remember. Dane's rule (DOCTRINE §6.25) is that
 * every difference it lists is a missing capability to file; it ran only by
 * hand until Bayside went live on 2026-11-17 without it.
 *
 * A report that cannot be made does NOT fail the build — the pages are
 * written and good — but it is recorded as 'failed' with the reason, shown on
 * the screen and added to the build's warnings. Never skipped quietly.
 */
async function runDifferenceReport(jobId) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'site-import-fidelity-run-'));
  const resultFile = path.join(dir, 'result.json');
  log('\nDifference report: comparing every built page with the original (this takes a few minutes)…');
  const run = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'site_import_fidelity.mjs'), ...fidelityScriptArgs(jobId, resultFile)], {
      cwd: ROOT, env: process.env, stdio: ['ignore', 'inherit', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk).slice(-20000);
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), FIDELITY_TIMEOUT_MS);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stderr }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: 1, signal: null, stderr: '', error: `could not start the report script: ${err.message}` }); });
  });
  let result = null;
  try { result = JSON.parse(readFileSync(resultFile, 'utf8')); } catch { /* none written */ }
  rmSync(dir, { recursive: true, force: true });
  const checkpoint = fidelityCheckpoint({
    exitCode: run.code,
    result,
    error: run.error || fidelityFailureReason(run.stderr, run.code, run.signal),
  });
  RESULT.fidelity = checkpoint;
  const line = fidelitySummaryLine(checkpoint);
  log(line);
  if (checkpoint.status !== 'done') warn(line);
  // Re-read: the report runs for minutes, and the row must not be written
  // from a copy older than that.
  const fresh = must(await store.getJob(jobId), 'reload job for the difference report');
  const saved = await store.updateJob(jobId, { checkpoints: { ...(fresh.checkpoints || {}), fidelity: checkpoint } });
  if (!saved || saved.ok === false) {
    const why = `Difference report: made, but it could not be recorded on the import (${saved?.error || `status ${saved?.status}`}), so the Imports screen will not show it.`;
    console.error(`\nERROR: ${why}`);
    warn(why);
    process.exitCode = 1;
    return;
  }
  const back = must(await store.getJob(jobId), 'read back the difference report');
  if (back.checkpoints?.fidelity?.at !== checkpoint.at) {
    const why = 'Difference report: the import row did not read back with the report on it, so the Imports screen will not show it.';
    console.error(`\nERROR: ${why}`);
    warn(why);
    process.exitCode = 1;
  }
}

/**
 * --theme-only: the import theme and nothing else (task 86bctakkk). The
 * pages' updated_at is read before and after, and a change fails the run —
 * "touches no page" is checked, not assumed.
 */
async function runThemeOnly(job, scope) {
  log(`Mode:    THEME ONLY — ${APPLY ? 'creates the import theme' : 'dry run, writes nothing'}; no page is touched`);
  const stampsOf = async () => new Map(must(await pagesStore.listPages(5000, scope), 'list pages').map((p) => [String(p.id), p.updatedAt]));
  const before = await stampsOf();
  const plan = await planImportTheme(job, scope);
  log(`\nImport theme "${plan.name}" (becomes the project default on --apply):`);
  for (const note of plan.notes) log(`  ${note}`);
  if (!APPLY) {
    log('\nDry run complete. Re-run with --theme-only --apply to create it.');
    return;
  }
  const checkpoint = await saveImportTheme(plan, scope, { makeDefault: true });
  log(`Theme "${checkpoint.name}" created (${checkpoint.id}) and is now the project default.`);
  log(`  ${undoLine(checkpoint)}`);
  must(await store.updateJob(job.id, {
    checkpoints: { ...(job.checkpoints || {}), theme: { ...checkpoint, at: new Date().toISOString() } },
  }), 'record theme checkpoint');
  const after = await stampsOf();
  const changed = [...after].filter(([id, at]) => before.get(id) !== at).map(([id]) => id);
  if (changed.length) {
    console.error(`ERROR: ${changed.length} page(s) changed while the theme was made: ${changed.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  log(`Pages untouched: all ${after.size} page(s) read back with the same updated_at as before.`);
}

/**
 * --forms-only (task 86bcynk0e): the form screenshots on pages this import
 * already built become working Form modules. Nothing else on any page moves.
 */
async function runFormsOnly(job, scope) {
  log(`Mode:    FORMS ONLY — ${APPLY ? 'swaps form screenshots for working forms' : 'dry run, writes nothing'}; only form placeholders are touched`);
  const irUrl = job.checkpoints?.normalize?.blobPath;
  if (!irUrl) throw new Error('Job has no normalize checkpoint — run the import worker first.');

  // The pages THIS import created live in the map checkpoint — its own, or
  // (for a confirmed re-import) the earlier job's that built them.
  const { prior, refresh } = await resolveRefreshSource(job, async (id) => {
    const res = await store.getJob(id);
    if (res && res.ok === false && res.status === 404) return null;
    return must(res, `load earlier import ${id}`);
  });
  const owner = refresh ? refresh.job : job;
  const ownedIds = new Set(Object.values(prior.pageIds || {}).map(String));
  if (!ownedIds.size) {
    log('\nForms: this import built no pages, so there is nothing to swap. Nothing was written.');
    return;
  }
  if (refresh) log(`Pages:   built by job ${owner.id} (this job re-imports it).`);

  const ir = await fetchJson(irUrl);
  const sourceHtml = new Map();
  for (const page of ir.pages || []) {
    for (const section of page.sections || []) {
      for (const el of section.elements || []) sourceHtml.set(String(el.sourceId), String(el.html || ''));
    }
  }
  // The same mapper as a full import, so a form gets the same plan, key and
  // name either way — and a later full re-import finds the forms made here.
  const mapOut = mapSite(ir, { existingSlugs: [], menus: false });

  const allPages = must(await pagesStore.listPages(5000, scope), 'list pages');
  const owned = allPages.filter((p) => ownedIds.has(String(p.id)));
  const gone = ownedIds.size - owned.length;
  const plan = planFormsOnly(owned, mapOut, sourceHtml, { skip: SKIP_FORMS, priorForms: prior.forms || {} });
  const unknownSkips = [...SKIP_FORMS].filter((key) => !(mapOut.forms || []).some((f) => f.key === key));
  if (unknownSkips.length) throw new Error(`--skip-form names no form this import read: ${unknownSkips.join(', ')} — check the key in the dry run.`);

  log(`\nPages built by this import: ${owned.length}${gone ? ` (${gone} since deleted)` : ''} — no other page is read for changes.`);
  const ownedNow = new Set(owned.map((p) => String(p.id)));
  for (const m of plan.missing) m.pageDeleted = !ownedNow.has(String((prior.pageIds || {})[m.pageKey] || ''));
  logFormsOnlyPlan(plan, prior);

  // Which touched pages go live again afterwards: only those that were live
  // AND had no unpublished edits before this pass. Anything else would put a
  // person's half-finished draft in front of visitors (landmine 16).
  const touchedIds = [...new Set(plan.replacements.map((r) => r.pageId))];
  const pending = must(await publishStore.listPendingPublish(job.projectId), 'read which pages have unpublished edits');
  const pendingIds = new Set(pending.map((p) => String(p.id)));
  const republish = [];
  const notRepublished = [];
  for (const id of touchedIds) {
    const page = owned.find((p) => String(p.id) === id);
    if (!page.isPublished) notRepublished.push({ page, why: 'it is not published — it stays a draft' });
    else if (pendingIds.has(id)) notRepublished.push({ page, why: 'it already had unpublished edits before this pass — publish it yourself when they are ready' });
    else republish.push(page);
  }
  if (touchedIds.length) {
    log('\nPublishing after the swap:');
    for (const page of republish) log(`  republish /${page.slug} — it is live with no other unpublished edits`);
    for (const { page, why } of notRepublished) log(`  leave /${page.slug} unpublished: ${why}`);
  }

  if (!APPLY) {
    log(plan.replacements.length || plan.refresh.length
      ? '\nDry run complete — nothing was written. Re-run with --forms-only --apply to make these changes.'
      : '\nDry run complete — nothing to swap or update, nothing was written.');
    return;
  }
  if (!plan.replacements.length && !plan.refresh.length) {
    log('\nNothing to change: no form screenshot on this import\'s pages is waiting to be swapped, and no form it placed needs updating. Nothing was written.');
    return;
  }
  if (!plan.replacements.length) {
    // Only forms already on the pages: update the form records. A page holds
    // its form by id and the form is read when the page is shown, so no page
    // is written and nothing is republished.
    await refreshPlacedForms(plan.refresh, owner, prior, scope);
    return;
  }

  // ---- APPLY -------------------------------------------------------------
  // 1. Back up every page this pass will touch, before anything is written.
  const touchedPages = owned.filter((p) => touchedIds.includes(String(p.id)));
  const snapshot = must(await snapshotsStore.createPageSnapshot(
    { label: `pre-site-import-forms-only ${job.id}`, pages: touchedPages }, scope
  ), 'create snapshot');
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(BACKUP_DIR, `site_import_forms_${job.id}_${stamp}.json`);
  writeFileSync(backupPath, JSON.stringify({ jobId: job.id, snapshotId: snapshot.id, pages: touchedPages }, null, 2));
  log(`\nSnapshot: ${snapshot.id}  Backup: ${path.relative(ROOT, backupPath)}`);

  // 2. The forms — the same writer as a full import; recorded at once on the
  //    job that holds the pages, so a failure below cannot lead to twins.
  log(`Forms: building ${plan.plans.length} form(s) under Contacts › Forms${plan.refresh.length ? `, and updating ${plan.refresh.length} already placed` : ''}`);
  const applied = await applyImportForms([...plan.plans, ...plan.refresh], {
    configStore: crmConfigStore, formsStore: crmFormsStore, scope, prior: prior.forms || {}, log,
    updateOnly: new Set(plan.refresh.map((p) => p.key)),
  });
  for (const r of applied.results) log(r.skipped ? `  "${r.name}"${r.formId ? ` (${r.formId})` : ''}: ${r.outcome}` : `  "${r.name}" (${r.formId}): ${r.outcome}, ${r.questions} question(s); read back with project_id and owner_user_id`);
  const formCheckpoint = { ...(prior.forms || {}), ...applied.checkpoint };
  const ownerNow = must(await store.getJob(owner.id), 'reload the job that built the pages');
  must(await store.updateJob(owner.id, {
    checkpoints: { ...(ownerNow.checkpoints || {}), map: { ...(ownerNow.checkpoints?.map || {}), forms: formCheckpoint } },
  }), 'record form ids');

  // 3. Each page: re-read, re-check, swap, write, READ BACK before the next.
  const sectionHashes = { ...(prior.sectionHashes || {}) };
  const written = [];
  for (const id of touchedIds) {
    const fresh = must(await pagesStore.getPage(id, scope), `re-read page ${id}`);
    // Re-planned on the page as it is NOW: an edit made since the dry-run
    // read is caught here, not overwritten.
    const now = planFormsOnly([fresh], mapOut, sourceHtml, { skip: SKIP_FORMS, priorForms: prior.forms || {} });
    for (const left of now.leftAlone) log(`  /${fresh.slug}: left ${left.moduleId} alone — ${left.reason}`);
    if (!now.replacements.length) { log(`  /${fresh.slug}: nothing left to swap (changed since it was read)`); continue; }
    const before = fresh.layoutSections || [];
    const next = replaceFormPlaceholders(before, now.replacements, applied.formIds);
    must(await pagesStore.updatePage(fresh.id, { ...fresh, layoutSections: next }, scope), `update /${fresh.slug}`);
    const back = must(await pagesStore.getPage(id, scope), `read back /${fresh.slug}`);
    const links = checkFormLinks(formsOnlyLinkPlans(now.plans, now.replacements), applied.formIds, new Map([[String(id), back]]));
    if (links.problems.length || (back.layoutSections || []).length !== before.length) {
      console.error(`\nERROR: /${fresh.slug} did not read back as written — stopping before any other page.`);
      for (const problem of links.problems) console.error(`  ${problem}`);
      if ((back.layoutSections || []).length !== before.length) console.error(`  it had ${before.length} section(s) and now has ${(back.layoutSections || []).length}`);
      console.error(`  Restore it from snapshot ${snapshot.id} or ${path.relative(ROOT, backupPath)}`);
      process.exitCode = 1;
      return;
    }
    // A section the import still owned (fingerprint matched) gets its new
    // fingerprint, so a later full re-import does not treat the swap as a
    // person's edit. A section somebody changed keeps the old one — still theirs.
    for (const sectionId of new Set(now.replacements.map((r) => r.sectionId))) {
      const was = before.find((s) => s.id === sectionId);
      const is = (back.layoutSections || []).find((s) => s.id === sectionId);
      if (was && is && sectionHashes[sectionId] && sectionHashes[sectionId] === sha256(was)) sectionHashes[sectionId] = sha256(is);
    }
    written.push({ page: back, count: now.replacements.length });
    log(`  /${back.slug} (page ${back.id}): ${now.replacements.length} form screenshot(s) → Form module; read back, each holds its form's id (draft)`);
  }
  const ownerAfter = must(await store.getJob(owner.id), 'reload the job that built the pages');
  must(await store.updateJob(owner.id, {
    checkpoints: { ...(ownerAfter.checkpoints || {}), map: { ...(ownerAfter.checkpoints?.map || {}), forms: formCheckpoint, sectionHashes } },
  }), 'record section fingerprints');

  // 4. Republish ONLY the pages named above — never a bare publish, and an
  //    empty list publishes nothing (selectPagesToPublish).
  const writtenIds = new Set(written.map((w) => String(w.page.id)));
  const pageIds = republish.map((p) => String(p.id)).filter((id) => writtenIds.has(id));
  const published = [];
  if (pageIds.length) {
    let buildId;
    for (let round = 0; round < 20; round += 1) {
      const res = must(await publishStore.publishPages(job.projectId, { pageIds, buildId }), 'republish the swapped pages');
      buildId = res.buildId;
      published.push(...res.pages);
      if (res.done) break;
    }
  }
  log(`\nAPPLY complete: ${written.length} page(s) changed, ${written.reduce((n, w) => n + w.count, 0)} form screenshot(s) swapped.`);
  log(published.length
    ? `Republished: ${published.map((p) => `/${p.slug}`).join(', ')} — nothing else was published.`
    : 'Republished: none — nothing was published.');
  for (const { page, why } of notRepublished) log(`  /${page.slug} not republished: ${why}`);
  log(`Rollback: restore snapshot ${snapshot.id} (Builder > page snapshots) or ${path.relative(ROOT, backupPath)}`);
}

/**
 * --forms-only with nothing to swap: bring the forms this import already
 * placed up to date (SC-860). The same writer as every other path, so a form
 * changed in Contacts › Forms since the import wrote it is left alone and
 * named. Each form is read back by the writer; the checkpoint is recorded
 * on the job that holds the pages.
 */
async function refreshPlacedForms(plans, owner, prior, scope) {
  log(`\nForms: updating ${plans.length} form(s) this import already placed`);
  const applied = await applyImportForms(plans, {
    configStore: crmConfigStore, formsStore: crmFormsStore, scope, prior: prior.forms || {}, log,
    updateOnly: new Set(plans.map((p) => p.key)),
  });
  for (const r of applied.results) log(r.skipped ? `  "${r.name}"${r.formId ? ` (${r.formId})` : ''}: ${r.outcome}` : `  "${r.name}" (${r.formId}): ${r.outcome}, ${r.questions} question(s); read back with project_id and owner_user_id`);
  const ownerNow = must(await store.getJob(owner.id), 'reload the job that built the pages');
  must(await store.updateJob(owner.id, {
    checkpoints: { ...(ownerNow.checkpoints || {}), map: { ...(ownerNow.checkpoints?.map || {}), forms: { ...(prior.forms || {}), ...applied.checkpoint } } },
  }), 'record form ids');
  log('\nAPPLY complete: no page was changed and nothing was published — each page shows its form by id, so the update is live at once.');
}

/** The forms-only dry run's promise, in plain words — --apply prints it too. */
function logFormsOnlyPlan(plan, prior) {
  const pagesWith = new Set(plan.replacements.map((r) => r.slug));
  log(`\nForms: ${plan.replacements.length} form screenshot(s) to swap on ${pagesWith.size} page(s), ${plan.plans.length} distinct form(s)`);
  for (const f of plan.plans) {
    const on = plan.replacements.filter((r) => r.planKey === f.key).map((r) => `/${r.slug}`);
    const again = prior.forms?.[f.key]?.formId ? ` — updates the form made before (${prior.forms[f.key].formId})` : ' — new form';
    log(`  "${f.name}", ${f.fields.length} question(s), on ${on.join(', ')}${again}`);
    log(`     key: ${f.key}   (keep it a picture with: --skip-form ${f.key})`);
    for (const q of f.fields) log(`     question: ${q.label} (${q.type}${q.required ? ', required' : ''}${q.options.length ? `, ${q.options.length} choices` : ''})`);
    log(`     button: "${f.submitLabel}"`);
    for (const k of f.kept) log(`     kept "${k.name}" = "${k.value}" — ${k.why}`);
    for (const d of f.dropped) log(`     dropped ${d.what} — ${d.why}`);
    for (const n of f.notes) log(`     ${n.what} — ${n.why}`);
  }
  for (const key of new Set(plan.vetoed.map((v) => v.planKey))) {
    const on = plan.vetoed.filter((v) => v.planKey === key).map((v) => `/${v.slug}`);
    log(`  kept as a picture (--skip-form ${key}): ${on.join(', ')}`);
  }
  if (plan.alreadyForms.length) log(`  already a working form: ${plan.alreadyForms.length} (${[...new Set(plan.alreadyForms.map((a) => `/${a.slug}`))].join(', ')})`);
  for (const f of plan.refresh || []) {
    const made = prior.forms?.[f.key]?.formId;
    log(`  update "${f.name}"${made ? ` (${made})` : ''} to what the source shows now — labels ${f.styles?.labelPosition || 'as they are'}, ${f.fields.filter((q) => q.width === 'half').length} half-width question(s); a form changed in Contacts › Forms is left alone`);
  }
  for (const s of plan.refreshSkipped || []) log(`  not updating "${s.name}" on ${s.slugs.join(', ')}: ${s.reason}`);
  for (const l of plan.leftAlone) log(`  left alone on /${l.slug} (${l.moduleId}): ${l.reason}`);
  for (const m of plan.missing) {
    log(m.pageDeleted
      ? `  not swapped on ${m.pagePath} (${m.sourceId}): that page has been deleted`
      : `  no longer on ${m.pagePath} (${m.sourceId}): the screenshot was removed or replaced — not put back`);
  }
  const pics = new Map();
  for (const p of plan.pictures) {
    const entry = pics.get(p.reason) || [];
    entry.push(`/${p.slug}`);
    pics.set(p.reason, entry);
  }
  for (const [reason, slugs] of pics) log(`  stays a picture on ${slugs.length} page(s): ${reason}`);
}

/**
 * The Forms section of the report (task 86bcynjx2): every form on the source
 * site — rebuilt (with its question count, and whether a re-run will update
 * the one it made) or left as a picture (with the reason) — plus everything
 * the form reader kept or dropped, in plain words.
 */
function logFormsPlan(out, prior) {
  const { rebuilt, pictures } = out.report.forms;
  if (!rebuilt.length && !pictures.length) {
    log('\nForms: none on the source site.');
    return;
  }
  log(`\nForms: ${rebuilt.length} rebuilt as working forms, ${pictures.length} left as a picture`);
  for (const f of rebuilt) {
    const again = prior.forms?.[f.key]?.formId ? ` — updates the form made last time (${prior.forms[f.key].formId})` : '';
    log(`  rebuilt, ${f.questions} question(s): "${f.name}" on ${f.pages.join(', ')}${again}`);
    for (const line of [...f.kept, ...f.dropped, ...f.notes]) log(`     ${line}`);
  }
  for (const p of pictures) log(`  left as a picture on ${p.pagePath}: ${p.reason}`);
}

/** What became of the original's jump links (task SC-854), dry run and
 *  apply alike — every one the import could not point anywhere, by name. */
function logJumpLinks(out) {
  const j = out.report.jumpLinks;
  if (!j || (!j.linked && !j.skipLinks && !j.unresolved.length && !j.notRecorded)) {
    log('\nJump links: the original has none.');
    return;
  }
  log(`\nJump links: ${j.linked} now go to an imported section${j.skipLinks ? `; ${j.skipLinks} "skip to content" link(s) left out` : ''}.`);
  if (j.unresolved.length) {
    log(`  ${j.unresolved.length} could not be pointed at a section (kept as written, listed in the report):`);
    for (const u of j.unresolved) log(`  - ${u.page}: "${u.label || u.href}" (${u.href}) — ${u.why}`);
  }
  if (j.notRecorded) log(`  ${j.notRecorded.links} not matched yet: ${j.notRecorded.why}`);
}

/** Pictures inside a text block whose file was never copied into our storage
 *  (SC-1115): each stays on the original site, where the page cleaner removes
 *  it, so each is named here instead of vanishing quietly. */
function logTextPictures(out) {
  const list = out.report.textPictures || [];
  if (!list.length) return;
  log(`\nPictures inside text that were NOT copied (${list.length}) — they will show as empty space until fixed:`);
  for (const p of list) log(`  - ${p.page}: ${p.src} — ${p.why}`);
}

/** What the menu step will build — the dry run's promise, and --apply's. */
function logMenuPlan(job, out, prior) {
  if (NO_MENUS) {
    log(`\nMenus: skipped (${NAV ? '--nav writes the header master instead' : '--no-menus'}).`);
    return;
  }
  const menus = out.report.menus;
  const reused = (kind) => (prior.menus?.[kind] ? ` (re-run: updates saved section ${prior.menus[kind]} if it still exists)` : '');
  log('\nMenus (attached to every imported page on --apply):');
  log(menus.top
    ? `  Top Menu: ${menus.top.items} link(s), ${menus.top.topLevel} at the top level; logo ${menus.top.logo ? 'yes (left column)' : 'no'}${reused('top')}`
    : '  Top Menu: none');
  log(menus.footer ? `  Footer Menu: ${menus.footer.items} link(s)${reused('footer')}` : '  Footer Menu: none');
  for (const note of menus.notes) log(`  - ${note}`);
}

/**
 * --apply's menu step (task 86bchydp6): create or update the Top Menu and
 * Footer Menu saved sections, attach them to the imported pages, propagate.
 * Returns the saved-section ids for the job's map checkpoint.
 */
async function runMenus(job, scope, out, urlMap, checkpoints) {
  const prior = job.checkpoints?.map?.menus || {};
  const ids = { ...prior };
  const siteLabel = menuSiteLabel(job.sourceUrl);
  const savedSections = must(await savedSectionsStore.listSavedSections(1000, scope), 'list saved sections');
  const attached = {};
  /** kind -> did the master's content change this run? */
  const masterChanged = {};
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');

  for (const kind of ['top', 'footer']) {
    const built = buildMenuSection(kind, out.menus, job.id);
    if (!built) {
      const why = out.menus.notes.filter((n) => (kind === 'top' ? /Top Menu/ : /Footer Menu/).test(n));
      log(`Menus: no ${kind === 'top' ? 'Top' : 'Footer'} Menu — ${why.join('; ') || 'nothing to build'}.`);
      continue;
    }
    // The logo's URL becomes the project's own copy, like every image, and
    // a jump link becomes a link to its section by reference (SC-854).
    const section = referenceSectionLinks(
      [rewriteUrls(built, urlMap)], out.sectionLinks || [], job.checkpoints?.map?.pageIds || {}
    ).sections[0];
    const target = planMenuTarget(kind, savedSections, prior[kind] || '', siteLabel);
    let saved;
    let before = '';
    if (target.action === 'update') {
      const current = savedSections.find((s) => String(s.id) === target.id);
      before = sha256(current?.section || null);
      const backupPath = path.join(BACKUP_DIR, `site_import_menu_${kind}_${job.id}_${stamp}.json`);
      writeFileSync(backupPath, JSON.stringify({ jobId: job.id, master: current }, null, 2));
      saved = must(await savedSectionsStore.updateSavedSection(target.id, { name: target.name, section }, scope, { unread: true }), `update "${target.name}"`);
      log(`Menus: updated "${target.name}" (${target.id}) — this job made it; backup → ${path.relative(ROOT, backupPath)}`);
    } else {
      saved = must(await savedSectionsStore.createSavedSection({ name: target.name, section }, scope), `create "${target.name}"`);
      log(`Menus: created "${target.name}" (${saved.id}).`);
      if (target.name !== (kind === 'top' ? 'Top Menu' : 'Footer Menu')) {
        log(`  (the project already has a section named "${kind === 'top' ? 'Top Menu' : 'Footer Menu'}" — left untouched)`);
      }
    }
    ids[kind] = String(saved.id);
    // Record the id at once: a run that dies before the end must still find
    // this section next time, not make a second one.
    must(await store.updateJob(job.id, {
      checkpoints: { ...checkpoints, map: { ...checkpoints.map, menus: { ...ids } } },
    }), 'record menu section ids');
    // Read it back (landmine 12): the insert succeeding is not the row
    // landing in this project.
    const reread = must(await savedSectionsStore.getSavedSection(ids[kind], scope), `re-read "${target.name}"`);
    if (!reread) throw new Error(`"${target.name}" (${ids[kind]}) was saved but is not readable in this project.`);
    attached[kind] = { savedSectionId: ids[kind], section: reread.section || section };
    masterChanged[kind] = sha256(reread.section || null) !== before;
  }
  if (!attached.top && !attached.footer) return ids;

  const pageIds = [...new Set(Object.values(job.checkpoints?.map?.pageIds || {}).map(String))];
  let changedPages = 0;
  let deletedPages = 0;
  for (const pageId of pageIds) {
    const page = await readImportedPage(pageId, scope);
    if (!page) { deletedPages += 1; continue; }
    const next = attachMenuInstances(page.layoutSections || [], pageId, attached);
    if (!next.changed) continue;
    // Spread the page and pass the ARRAY (landmine 13), then read it back.
    must(await pagesStore.updatePage(pageId, { ...page, layoutSections: next.sections }, scope), `attach menus to ${pageId}`);
    const after = must(await pagesStore.getPage(pageId, scope), `re-read page ${pageId}`);
    const sections = after.layoutSections || [];
    if (attached.top && !sections.some((s) => s.savedSectionId === attached.top.savedSectionId)) {
      throw new Error(`page ${pageId}: the Top Menu did not stick (${sections.length} section(s) read back).`);
    }
    if (attached.footer && !sections.some((s) => s.savedSectionId === attached.footer.savedSectionId)) {
      throw new Error(`page ${pageId}: the Footer Menu did not stick (${sections.length} section(s) read back).`);
    }
    changedPages += 1;
  }
  for (const kind of ['top', 'footer']) {
    if (!attached[kind]) continue;
    // An unchanged master on pages that already carried it has nothing to
    // propagate; running it anyway rewrote every imported page per re-run.
    if (!masterChanged[kind] && !changedPages) {
      log(`Menus: ${kind === 'top' ? 'Top' : 'Footer'} Menu unchanged — no propagation needed.`);
      continue;
    }
    const prop = await pagesStore.propagateCanonicalSection(attached[kind].savedSectionId, attached[kind].section, scope);
    log(`Menus: ${kind === 'top' ? 'Top' : 'Footer'} Menu propagation updated ${prop?.updated ?? '?'}/${prop?.total ?? '?'}.`);
  }
  log(`Menus: attached to ${changedPages} of ${pageIds.length - deletedPages} imported page(s) (the rest already carried them)${deletedPages ? `; ${deletedPages} deleted since, skipped` : ''}.`);
  return ids;
}

/** --nav: write the imported header tree into the Header saved-section
 *  MASTER, with its own backup (site snapshots do not cover masters). */
async function runNav(job, scope, out) {
  if (!out.navItems.length) {
    log('--nav: the IR carries no header nav items — nothing to write.');
    return;
  }
  const savedSections = must(await savedSectionsStore.listSavedSections(1000, scope), 'list saved sections');
  // Which master is the SITE actually using? Saved sections list
  // newest-updated first, so "first one with a nav module" silently picks
  // a half-built spare over the header every page carries — the write
  // succeeds, the site does not change, and nothing reports a problem.
  // Delray had exactly that pair on 2026-08-09. Page references are the
  // ground truth; the name/order heuristics are only a fresh-import
  // fallback, when no page references anything yet.
  const allPages = must(await pagesStore.listPages(5000, scope), 'list pages for nav master');
  const refCount = new Map();
  for (const p of allPages) {
    for (const s of p.layoutSections || []) {
      if (!s.savedSectionId) continue;
      refCount.set(s.savedSectionId, (refCount.get(s.savedSectionId) || 0) + 1);
    }
  }
  const navMasters = savedSections.filter((s) =>
    (s.section?.modules || []).some((m) => m.type === 'navigation')
  );
  const byUsage = [...navMasters].sort(
    (a, b) => (refCount.get(b.id) || 0) - (refCount.get(a.id) || 0)
  );
  let master;
  if (NAV_MASTER_ID) {
    master = savedSections.find((s) => s.id === NAV_MASTER_ID);
    if (!master) throw new Error(`--nav-master ${NAV_MASTER_ID}: no such saved section in this project.`);
  } else {
    master = (refCount.get(byUsage[0]?.id) ? byUsage[0] : null)
      || navMasters[0]
      || savedSections.find((s) => /header/i.test(s.name || ''));
  }
  if (navMasters.length > 1) {
    log(`--nav: ${navMasters.length} masters carry a nav module; chose "${master?.name}" (${master?.id}, ${refCount.get(master?.id) || 0} page reference(s)).`);
    log(`--nav: override with --nav-master <id>. Others: ${navMasters.filter((s) => s.id !== master?.id).map((s) => `${s.name} (${s.id}, ${refCount.get(s.id) || 0} ref)`).join('; ')}`);
  }

  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (master) {
    const backupPath = path.join(BACKUP_DIR, `site_import_nav_master_${job.id}_${stamp}.json`);
    writeFileSync(backupPath, JSON.stringify({ jobId: job.id, master }, null, 2));
    log(`--nav: master backup → ${path.relative(ROOT, backupPath)}`);
    const navModule = (master.section?.modules || []).find((m) => m.type === 'navigation');
    let existingItems = [];
    try { existingItems = JSON.parse(navModule?.settings?.navItems || '[]'); } catch { existingItems = []; }
    if (existingItems.length && !NAV_REPLACE) {
      throw new Error(
        `--nav: the Header master already carries ${existingItems.length} nav item(s). ` +
        'Replacing a live nav propagates to every linked page. Re-run with --nav-replace if that is intended.'
      );
    }
  }

  if (!APPLY) {
    log(`--nav dry run: would write ${out.navItems.length} nav item(s) to the ${master ? `existing master "${master.name}"` : 'NEW Header master'}.`);
    return;
  }

  const navItemsJson = JSON.stringify(out.navItems);
  let masterSection;
  if (master) {
    masterSection = {
      ...master.section,
      modules: (master.section.modules || []).some((m) => m.type === 'navigation')
        ? master.section.modules.map((m) =>
            m.type === 'navigation' ? { ...m, settings: { ...m.settings, navItems: navItemsJson } } : m
          )
        : [...(master.section.modules || []), {
            id: `impnavmod_${job.id}`, type: 'navigation', column: 'main',
            name: 'Imported navigation', text: '', settings: { navItems: navItemsJson },
          }],
    };
    must(await savedSectionsStore.updateSavedSection(master.id, { name: master.name, section: masterSection }, scope, { unread: true }), 'update master');
  } else {
    masterSection = {
      id: `impnavsec_${job.id}`, title: 'Header', layout: 'single', widthMode: 'contained',
      background: { mode: 'none', color: '', color2: '', imageUrl: '', styleKey: '' },
      modules: [{
        id: `impnavmod_${job.id}`, type: 'navigation', column: 'main',
        name: 'Imported navigation', text: '', settings: { navItems: navItemsJson },
      }],
    };
    master = must(await savedSectionsStore.createSavedSection({ name: 'Header', section: masterSection }, scope), 'create master');
    masterSection = master.section || masterSection;
  }
  log(`--nav: master "${master.name}" (${master.id}) updated with ${out.navItems.length} item(s).`);

  // Attach the master instance to every imported page missing it, then
  // propagate so instances match the master exactly.
  const pageIds = [...new Set(Object.values(job.checkpoints?.map?.pageIds || {}).map(String))];
  let deletedPages = 0;
  for (const pageId of pageIds) {
    const page = await readImportedPage(pageId, scope);
    if (!page) { deletedPages += 1; continue; }
    if ((page.layoutSections || []).some((s) => s.savedSectionId === master.id)) continue;
    const instance = { ...masterSection, id: `impnavinst_${pageId}`, savedSectionId: master.id, canonical: true };
    must(await pagesStore.updatePage(pageId, { ...page, layoutSections: [instance, ...(page.layoutSections || [])] }, scope), `attach nav to ${pageId}`);
  }
  const prop = await pagesStore.propagateCanonicalSection(master.id, masterSection, scope);
  log(`--nav: attached to ${pageIds.length - deletedPages} page(s)${deletedPages ? ` (${deletedPages} deleted since, skipped)` : ''}; propagation updated ${prop.updated}/${prop.total}.`);
}

main().then(() => {
  writeResult({ ok: !process.exitCode });
}).catch((err) => {
  console.error('\nMAPPER FAILED:', err.message || err);
  writeResult({ ok: false, error: String(err.message || err) });
  process.exit(1);
});
