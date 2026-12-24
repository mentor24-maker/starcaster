'use strict';

const { sendOk, sendErr, sendJson, parseJsonBody } = require('./http');
const { restorePagesFromSnapshot } = require('../lib/pageSnapshotRestore');
const { BUILT_IN_PAGE_TEMPLATES, resolveBulkCreateTemplate } = require('../lib/builtInPageTemplates');

/**
 * Builder records created from the React editor have no explicit templateId;
 * derive a slug-style id from the record's slug or name. Creates get a time
 * suffix for uniqueness; updates stay stable for an unchanged name.
 */
function deriveTemplateId(body, name, { unique = false } = {}) {
  const explicit = String(body.templateId || '').trim();
  if (explicit) return explicit;
  const source = String(body.slug || body.emailSlug || name || '').trim();
  const base = source.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'builder';
  return unique ? `${base}-${Date.now().toString(36)}` : base;
}

/**
 * Build the updatePageTemplate input for PATCH /api/builder/page-templates/:id.
 *
 * Exported for scripts/builder/pageTemplateLayoutColumnCarry.test.js. The
 * store's carry cannot do this job alone, and that is the whole point of
 * having this as its own function: the store asks whether a field was NAMED,
 * and an object literal names every key it lists whether the caller sent one
 * or not. So a route that builds a fixed 32-field literal defeats the carry
 * from above -- the theme key is present with value undefined, the carry
 * stands aside, and the serializer writes its default (task 86bc0kq2u).
 */
function buildPageTemplatePatch(body, name) {
  // This used to build a full object literal -- `theme: body.theme`,
  // `formId: String(body.formId || '').trim()`, and so on for 32 fields --
  // which names every key whether the caller sent it or not. An object
  // literal's key is PRESENT even when its value is undefined, so the store
  // could not tell "reset this" from "the caller said nothing", and a patch
  // naming three fields arrived as a patch naming all 32.
  //
  // The Builder's module save (`saveCreatedModule` / `deleteCreatedModule`,
  // components/admin-builder-editor.tsx) sends exactly
  // `{name, pageBackground, layoutSections}`. Through the old literal that
  // reset the template's theme, blanked its summary and template_id, and
  // flipped template_kind from `starcaster_landing` to `modular` -- measured
  // 2026-09-14 against 44 production templates, of which 31 carry a summary,
  // 44 a template_id, 31 a non-modular kind, and 4 a theme of their own.
  //
  // The template settings dialog DOES send `theme`, and still wins: this
  // asks whether the BODY named the field, so an explicit value -- including
  // `{}` or `null`, which is how a template is deliberately reset -- is
  // passed straight through.
  const input = {};
  const named = (...keys) => keys.some((key) => Object.prototype.hasOwnProperty.call(body, key));
  const pass = (field, value, ...keys) => {
    if (named(field, ...keys)) input[field] = value;
  };
  const text = (field, ...keys) => pass(field, String(body[field] || '').trim(), ...keys);

  input.name = name;
  pass('templateKind', body.templateKind || body.template_kind, 'template_kind');
  // Only when the caller is actually setting identity. This used to be
  // re-derived from the name on EVERY patch, so a module save rewrote
  // template_id -- harmless on the 38 of 44 production templates whose id is
  // already the slugified name, a silent change of a reference key on the
  // other 6 (measured 2026-09-14).
  if (named('templateId', 'template_id', 'slug', 'emailSlug', 'email_slug')) {
    input.templateId = deriveTemplateId(body, name);
  }
  pass('emailFunction', body.emailFunction || body.email_function, 'email_function');
  text('primaryColor');
  text('backgroundColor');
  text('accentColor');
  text('formId');
  text('leadMagnetId');
  text('headlineId');
  text('pitchId');
  text('ctaId');
  text('websiteBannerImageId');
  text('backgroundImageId');
  text('featureImageId');
  text('highlightImageId');
  text('featureHeadlineId');
  text('featureSubheadingId');
  text('featureTitle');
  text('featureCopy');
  text('highlightHeadlineId');
  text('highlightPitchId');
  text('highlightTitle');
  text('highlightCopy');
  text('bodyHeadlineId');
  text('bodySubheadingId');
  text('bodyPitchId');
  text('logoWideId');
  text('logoSquareId');
  pass('theme', body.theme);
  pass('pageBackground', body.pageBackground || body.page_background, 'page_background');
  if (named('layoutSections', 'layout_sections')) {
    const sections = body.layoutSections || body.layout_sections;
    input.layoutSections = Array.isArray(sections) ? sections : [];
  }
  pass(
    'contentOverrides',
    body && typeof body.contentOverrides === 'object' ? body.contentOverrides : {},
    'content_overrides',
  );
  return input;
}

/**
 * Build the createPage input for POST /api/builder/landing-pages.
 *
 * This is a WHITELIST, exactly like buildLandingPagePatch, and it fails the
 * same silent way: a field the editor sends and this does not name is dropped
 * here, the route still answers 201, and the setting reads back empty on the
 * page that was just created. `pageTemplateId` was missing from this list from
 * the day the field shipped -- the editor posted it on every create, the
 * server never wrote it, and setting the template a SECOND time (a PATCH,
 * which does name it) worked, so the bug looked like "the first save doesn't
 * take".
 *
 * Split out of the handler so a test can hold it. A create input assembled
 * inline inside a route is a list nothing can check.
 */
function buildLandingPageCreateInput(body, name) {
  // Unconditional derivation is correct HERE, unlike the patch above. A new
  // row needs some legacy template_id, and deriveTemplateId already returns
  // body.templateId untouched when the caller states one -- so nothing the
  // caller said is overwritten. The patch path has to refuse because it would
  // rewrite an EXISTING template_id from the page's title on every save.
  const templateId = deriveTemplateId(body, name, { unique: true });

  return {
    name,
    templateKind: body.templateKind || body.template_kind,
    templateId,
    slug: body.slug,
    isPublished: body.isPublished ?? body.is_published,
    isPrivate: body.isPrivate ?? body.is_private,
    searchPriority: body.searchPriority ?? body.search_priority,
    primaryColor: String(body.primaryColor || '').trim(),
    backgroundColor: String(body.backgroundColor || '').trim(),
    accentColor: String(body.accentColor || '').trim(),
    formId: String(body.formId || '').trim(),
    leadMagnetId: String(body.leadMagnetId || '').trim(),
    headlineId: String(body.headlineId || '').trim(),
    pitchId: String(body.pitchId || '').trim(),
    ctaId: String(body.ctaId || '').trim(),
    websiteBannerImageId: String(body.websiteBannerImageId || '').trim(),
    backgroundImageId: String(body.backgroundImageId || '').trim(),
    featureImageId: String(body.featureImageId || '').trim(),
    highlightImageId: String(body.highlightImageId || '').trim(),
    featureHeadlineId: String(body.featureHeadlineId || '').trim(),
    featureSubheadingId: String(body.featureSubheadingId || '').trim(),
    featureTitle: String(body.featureTitle || '').trim(),
    featureCopy: String(body.featureCopy || '').trim(),
    highlightHeadlineId: String(body.highlightHeadlineId || '').trim(),
    highlightPitchId: String(body.highlightPitchId || '').trim(),
    highlightTitle: String(body.highlightTitle || '').trim(),
    highlightCopy: String(body.highlightCopy || '').trim(),
    bodyHeadlineId: String(body.bodyHeadlineId || '').trim(),
    bodySubheadingId: String(body.bodySubheadingId || '').trim(),
    bodyPitchId: String(body.bodyPitchId || '').trim(),
    logoWideId: String(body.logoWideId || '').trim(),
    logoSquareId: String(body.logoSquareId || '').trim(),
    themeId: String(body.themeId || '').trim(),
    // Which page template this page was created FROM -- distinct from
    // templateId above, which is a legacy layout name. Empty is a real value
    // ("no template"), and the store writes it as NULL, which is the state 93
    // production pages were already in when the column was added.
    pageTemplateId: String(body.pageTemplateId ?? body.page_template_id ?? '').trim(),
    pageBackground: body.pageBackground || body.page_background,
    theme: body.theme,
    // Page-level switches (Back to top, SC-864); the store keeps only those ON.
    pageOptions: body.pageOptions ?? body.page_options,
    layoutSections: Array.isArray(body.layoutSections || body.layout_sections)
      ? (body.layoutSections || body.layout_sections)
      : [],
    contentOverrides: body && typeof body.contentOverrides === 'object' ? body.contentOverrides : {},
  };
}

/**
 * Build the createPage input for POST /api/builder/landing-pages/bulk-create-with-model.
 *
 * Bulk Create is the OTHER caller of createPage, and it had the identical
 * defect the single-page route had: a third hand-written field list that did
 * not name `pageTemplateId`, so every page a batch produced read "No template"
 * in Page Details. The fix for the single create (#614, task 86bbujvq8) was
 * correct and did not reach here (task 86bbve4kp).
 *
 * Two ids, one value. The bulk route resolves its template BY ROW ID
 * (`listPageTemplates(...).find((t) => t.id === templateId)`), so the id it is
 * handed IS the page-template id -- it belongs in `pageTemplateId`. It is also
 * passed through as the legacy `templateId`, which is what the column has held
 * for every page bulk create has ever made; changing that would alter what
 * existing readers of `template_id` see, which is out of scope here.
 *
 * A named function rather than an object literal inside the handler, because a
 * field list assembled inside a route is a list nothing can check -- which is
 * how this same field went missing twice.
 */
function buildBulkCreatePageInput({
  name,
  slug,
  templateId,
  themeId,
  isPublished,
  pageBackground,
  theme,
  layoutSections,
}) {
  return buildLandingPageCreateInput(
    {
      slug,
      templateId,
      pageTemplateId: templateId,
      themeId,
      templateKind: 'modular',
      isPublished,
      pageBackground,
      theme,
      layoutSections,
    },
    name
  );
}

/**
 * Who is making this request, for the page-revision audit trail.
 *
 * The dispatcher puts a platform session on req.authUser, and a tenant
 * project-admin session in the same place (routes/index.js) -- the latter
 * carries no display name, so the store falls back to the email. Returns null
 * for anything unauthenticated, which records a revision with no author rather
 * than inventing one.
 */
function actorFrom(req) {
  const user = req && req.authUser;
  if (!user || !user.id) return null;
  return { id: String(user.id), name: String(user.name || ''), email: String(user.email || '') };
}

function hasBodyField(body, ...keys) {
  if (!body || typeof body !== 'object') return false;
  return keys.some((key) => Object.prototype.hasOwnProperty.call(body, key));
}

/** Build a partial landing-page patch from the request body (omit unset fields). */
function buildLandingPagePatch(body) {
  const patch = {};
  if (!body || typeof body !== 'object') return patch;

  if (hasBodyField(body, 'name')) {
    const name = String(body.name || '').trim();
    if (!name) return { error: 'name is required' };
    patch.name = name;
    // Derive the legacy layout name from the title only when the caller has
    // said nothing about template identity at all. A caller that sends
    // pageTemplateId is managing it explicitly, and deriving here would
    // silently rewrite template_id from the page's TITLE on every save —
    // which is what happened the moment the editor switched to sending
    // pageTemplateId instead (caught locally: an empty template_id became
    // "button-panel-check" just because the page was saved).
    const saysNothingAboutTemplate =
      !hasBodyField(body, 'templateId', 'template_id') &&
      !hasBodyField(body, 'pageTemplateId', 'page_template_id');
    if (saysNothingAboutTemplate) {
      patch.templateId = deriveTemplateId(body, name);
    }
  }

  if (hasBodyField(body, 'templateKind', 'template_kind')) {
    patch.templateKind = body.templateKind || body.template_kind;
  }
  if (hasBodyField(body, 'templateId', 'template_id')) {
    patch.templateId = body.templateId ?? body.template_id;
  }
  // Which page template this page came from — distinct from templateId, which
  // is a legacy layout name. This patch is a WHITELIST (see below), so without
  // this line the editor's choice is dropped and the save reports success.
  if (hasBodyField(body, 'pageTemplateId', 'page_template_id')) {
    patch.pageTemplateId = body.pageTemplateId ?? body.page_template_id;
  }
  if (hasBodyField(body, 'slug')) patch.slug = body.slug;
  if (hasBodyField(body, 'isPublished', 'is_published')) {
    patch.isPublished = body.isPublished ?? body.is_published;
  }
  if (hasBodyField(body, 'isPrivate', 'is_private')) {
    patch.isPrivate = body.isPrivate ?? body.is_private;
  }
  if (hasBodyField(body, 'themeId', 'theme_id')) {
    patch.themeId = body.themeId ?? body.theme_id;
  }
  // This patch is a WHITELIST — a field the editor sends and this does not
  // name is dropped here, the save reports success, and the setting silently
  // does nothing.
  if (hasBodyField(body, 'searchPriority', 'search_priority')) {
    patch.searchPriority = body.searchPriority ?? body.search_priority;
  }
  if (hasBodyField(body, 'layoutSections', 'layout_sections')) {
    patch.layoutSections = body.layoutSections ?? body.layout_sections;
  }
  if (hasBodyField(body, 'pageBackground', 'page_background')) {
    patch.pageBackground = body.pageBackground ?? body.page_background;
  }
  // Back to top and any later page switch (SC-864). Same whitelist hazard as
  // searchPriority above: leave this out and the checkbox saves nothing.
  if (hasBodyField(body, 'pageOptions', 'page_options')) {
    patch.pageOptions = body.pageOptions ?? body.page_options;
  }
  if (hasBodyField(body, 'theme')) patch.theme = body.theme;
  if (hasBodyField(body, 'contentOverrides')) patch.contentOverrides = body.contentOverrides;

  const trimFields = [
    'primaryColor', 'backgroundColor', 'accentColor', 'formId', 'leadMagnetId',
    'headlineId', 'pitchId', 'ctaId', 'websiteBannerImageId', 'backgroundImageId',
    'featureImageId', 'highlightImageId', 'featureHeadlineId', 'featureSubheadingId',
    'featureTitle', 'featureCopy', 'highlightHeadlineId', 'highlightPitchId',
    'highlightTitle', 'highlightCopy', 'bodyHeadlineId', 'bodySubheadingId',
    'bodyPitchId', 'logoWideId', 'logoSquareId',
  ];
  trimFields.forEach((key) => {
    if (hasBodyField(body, key)) patch[key] = String(body[key] || '').trim();
  });

  return { patch };
}

const { exec } = require('child_process');
const { isPlatformAdmin } = require('../lib/platformRole');
const { checkPublicUrl, resolvePublicRedirects, guardBrowserContext } = require('../lib/safeFetchUrl');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { listDirectAcquireRuns, getDirectAcquireRun, deleteDirectAcquireRun, purgeOldAcquireRuns } = require('../lib/directAcquire');
const { getModel: getContentDisplayModel, listModels: listContentDisplayModels, applyBlocksToSectionsWithHandlers } = require('../lib/contentDisplayModels');
const { listHandlers: listContentHandlers } = require('../lib/contentHandlersStore');
const { requestProjectScope } = require('../lib/requestProjectScope');
const { listForms, createForm, updateForm, deleteForm } = require('../lib/builderFormsStore');
const {
  listPages,
  getPage,
  createPage,
  updatePage,
  deletePage,
  propagateCanonicalSection,
  bulkSetPublished,
  bulkSetPageTemplate,
  checkBulkSetPageTemplate,
  NOTHING_WRITTEN,
} = require('../lib/builderPagesStore');
// Sections and modules share ONE propagation engine since Sync 7/7. The
// section entry point is re-exported by the pages store above for the callers
// that already reached for it there; the module one lives with the engine.
const { propagateCanonicalModule } = require('../lib/canonicalPropagation');
const { populateTitlesInSections } = require('../lib/populateModuleTitles');
const {
  listPageSnapshots,
  getPageSnapshot,
  pageSnapshotExists,
  createPageSnapshot,
  deletePageSnapshot,
} = require('../lib/builderPageSnapshotsStore');
const {
  listPageRevisions,
  listRunRevisions,
  undoRunIdFor,
  getPageRevision,
} = require('../lib/builderPageRevisionsStore');
const {
  listPageTemplates,
  createPageTemplate,
  updatePageTemplate,
  deletePageTemplate,
} = require('../lib/builderPageTemplatesStore');
const {
  listEmailTemplates,
  createEmailTemplate,
  updateEmailTemplate,
  deleteEmailTemplate,
} = require('../lib/builderEmailTemplatesStore');
const {
  listThemes,
  createTheme,
  updateTheme,
  deleteTheme,
} = require('../lib/builderThemesStore');
const {
  listModules,
  createModule,
  updateModule,
  deleteModule,
} = require('../lib/builderModulesStore');
const {
  listBuilderModuleClasses,
  createBuilderModuleClass,
  updateBuilderModuleClass,
  deleteBuilderModuleClass,
} = require('../lib/builderModuleClassesStore');
const { createIcon } = require('../lib/builderIconStore');
const { createAsset, rowToAsset } = require('../lib/assetsStore');
const { isConfigured: isAssetStorageConfigured, uploadAssetFile } = require('../lib/assetStorage');
const {
  listAssetCategories,
  createAssetCategory,
  rowToAssetCategory,
} = require('../lib/assetCategoriesStore');
const {
  listExtensions,
  createExtension,
  updateExtension,
  deleteExtension,
  trackExtensionUse,
} = require('../lib/builderExtensionsStore');
const {
  getManagerConfig,
  saveManagerConfig,
} = require('../lib/builderExtensionsManagerStore');
const { listContacts, createContact, updateContact, rowToContact } = require('../lib/ContactsStore');
const { savePollSubmission, getPollResults } = require('../lib/pollSubmissionsStore');
const {
  listSavedSections,
  getSavedSection,
  createSavedSection,
  updateSavedSection,
  deleteSavedSection,
} = require('../lib/builderSavedSectionsStore');
const {
  listProducts,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('../lib/builderProductsStore');
const {
  listLevelEvents,
  createLevelEvent,
  updateLevelEvent,
  deleteLevelEvent,
} = require('../lib/gameLevelEventsStore');
const { normalizeBuilderDocument, serializeBuilderDocument } = require('../lib/builder');
// Generated from lib/builder-client/builder-template-frame.ts by
// `npm run build:builder-template`, so Bulk Create and the interactive editor
// resolve shared sections by the same rules.
const { resolveTemplateSections } = require('../lib/builder/template-frame');

let trainingAcquireRunning = false;
let playwrightChromium = null;
function getChromium() {
  if (playwrightChromium) return playwrightChromium;
  // Lazy-load Playwright so missing optional dependency does not crash unrelated APIs.
  playwrightChromium = require('playwright').chromium;
  return playwrightChromium;
}

function nextId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

// Propagate typography from a saved theme to all landing pages and templates so
// the change takes effect site-wide without requiring each page to be re-saved.
// SAVING A THEME WRITES TO NO PAGE. Removed 2026-08-15; here is what it did.
//
// `propagateTypographyToAllPages` used to rewrite EVERY page in the project on
// every theme create and update, stamping the saved theme's typography into
// each page's own document. Three things were wrong with it:
//
//   1. It ignored which theme a page uses. Saving theme A restyled the pages
//      following theme B — the operator's "you can change a theme without
//      affecting anything else on the site", failed exactly.
//   2. It was a full page write (layoutSections + pageBackground + theme) per
//      page, awaited inline in the request — 101 page writes on one theme save
//      for the Delray project. The same shape as the canonical propagation
//      that a serverless freeze truncated on 2026-07-22, leaving 30 of 50
//      pages updated and the rest stale, with the failure swallowed by a bare
//      `.catch(() => {})` exactly like this one had.
//   3. It made the page the source of truth for something the theme owns, so a
//      page that missed a push was silently wrong forever.
//
// `resolveRenderTheme` (lib/builder-client/builder-template.ts) replaces all of
// it by reading the live theme record at render, the same way the page template
// frame resolves against the current masters. A theme edit is now one row
// written and nothing else touched.

// Normalize a string for fuzzy page matching: lowercase, strip site-name suffix after pipe/dash,
// replace hyphens/underscores with spaces, collapse whitespace.
function normForMatch(s) {
  return String(s || '').trim().toLowerCase()
    .replace(/\s*[|–—]\s*.*$/, '')    // strip " | Site Name" suffix
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractUrlSlug(url) {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    return segments[segments.length - 1] || '';
  } catch (_) {
    return '';
  }
}

// Returns { exact: acquiredPageWithMeta|null, partials: acquiredPageWithMeta[] }
function findAcquiredPageMatch(builderName, acquiredPages) {
  const bn = normForMatch(builderName);
  if (!bn) return { exact: null, partials: [] };
  const partials = [];
  for (const ap of acquiredPages) {
    const slug = extractUrlSlug(ap.url);
    const titleNorm = normForMatch(ap.title);
    const slugNorm = normForMatch(slug);
    if (titleNorm === bn || slugNorm === bn) {
      return { exact: { ...ap, slug, matchedBy: titleNorm === bn ? 'title' : 'slug' }, partials: [] };
    }
    const titleContainsName = titleNorm && titleNorm.includes(bn);
    const nameContainsTitle = titleNorm && titleNorm.length > 2 && bn.includes(titleNorm);
    const slugContainsName  = slugNorm  && slugNorm.includes(bn);
    const nameContainsSlug  = slugNorm  && slugNorm.length > 2 && bn.includes(slugNorm);
    if (titleContainsName || nameContainsTitle || slugContainsName || nameContainsSlug) {
      const matchedBy = titleContainsName ? 'title-contains-name'
        : nameContainsTitle ? 'name-contains-title'
        : slugContainsName  ? 'slug-contains-name'
        : 'name-contains-slug';
      partials.push({ ...ap, slug, matchedBy });
    }
  }
  return { exact: null, partials };
}

/**
 * Read and check a bulk template-change request.
 *
 * Pulled out of the route so the archive-first rule is testable without
 * standing up a request: it is the only undo this operation has. The action
 * re-pours every selected page — the operator chose that on 2026-09-01 having
 * been shown the 2026-08-14 incident where the same operation emptied 35
 * sections off the live Delray home page — so a missing archive must refuse
 * the whole call rather than change pages and hope.
 *
 * `snapshotId` is required HERE, on the server, and not only in the browser
 * that is supposed to take the archive first. A guard that lives only in the
 * client is not a guard: a stale bundle, a retried request or a direct API
 * call all arrive with no archive behind them.
 */
function readBulkSetTemplateRequest(body) {
  const source = body && typeof body === 'object' ? body : {};
  const pageIds = Array.isArray(source.pageIds) ? source.pageIds : [];
  const pageTemplateId = String(source.pageTemplateId ?? source.page_template_id ?? '').trim();
  const snapshotId = String(source.snapshotId ?? source.snapshot_id ?? '').trim();

  // Every refusal here is raised before the route touches a page, and the CODE
  // is how the browser gets to know that. Without it the report is guessing
  // from an HTTP status, which cannot tell a decision from a crash.
  if (!pageIds.length) return { ok: false, status: 400, error: 'pageIds is required', code: NOTHING_WRITTEN };
  if (!pageTemplateId) {
    return { ok: false, status: 400, error: 'pageTemplateId is required', code: NOTHING_WRITTEN };
  }
  if (!snapshotId) {
    return {
      ok: false,
      status: 400,
      error: 'snapshotId is required — take an archive before changing templates in bulk',
      code: NOTHING_WRITTEN,
    };
  }
  return { ok: true, pageIds, pageTemplateId, snapshotId };
}

/**
 * The archive lookup failed. WHICH failure was it?
 *
 * "There is no such archive" and "I could not find out whether there is such
 * an archive" are different answers, and only the first one means the operator
 * did something wrong. The first version of this route rendered both — plus a
 * 500 from the snapshots table, a timeout and an RLS refusal — as the single
 * string `No archive with id "X" — take an archive first`, which sends the
 * operator off to create an archive that already exists and hides the real
 * cause. That is a "could not tell" rendered as a definite answer, which is
 * the one thing this repo's diagnostics are not allowed to do.
 *
 * Nothing was written in any of these cases; only the sentence differs.
 */
function describeArchiveCheckFailure(snapshotId, lookup) {
  const id = String(snapshotId ?? '').trim();
  const result = lookup && typeof lookup === 'object' ? lookup : {};
  const status = Number(result.status) || 0;
  const detail = String(result.error || '').trim();

  // Every branch below is raised before a page is touched, so all three carry
  // the code that says so. The three differ in what they claim about the
  // ARCHIVE; they agree completely about the pages.
  //
  // Definite: the archive is not there.
  if (status === 404) {
    return {
      status: 400,
      error: `No archive with id "${id}" — nothing was changed. Take an archive first.`,
      code: NOTHING_WRITTEN,
    };
  }

  // Definite: what was sent is not an archive id at all — and the CODE is what
  // says so, not the status. getPageSnapshot tags its own refusal
  // `INVALID_SNAPSHOT_ID`; every other 400 reaching here came back raw from
  // PostgREST, which answers 400 for a malformed scope filter or a column that
  // moved. Reading the bare status turned all of those into this definite,
  // actionable, wrong sentence — the exact defect this function documents
  // itself as fixing, one layer down.
  if (status === 400 && String(result.code || '') === 'INVALID_SNAPSHOT_ID') {
    return {
      status: 400,
      error: `"${id}" is not an archive id — nothing was changed. Take an archive first.`,
      code: NOTHING_WRITTEN,
    };
  }

  // Everything else is a failure to LOOK, not a finding. Name what came back,
  // and say plainly that this is not the same as having no archive.
  return {
    status: status || 500,
    error: `Could not check whether archive "${id}" exists, so nothing was changed. The archive lookup answered ${status || 'no status'}${detail ? `: ${detail}` : ''}. This is not the same as having no archive — try again.`,
    code: NOTHING_WRITTEN,
  };
}

async function handle(req, res, pathname, method) {
  const requestMethod = String(method || '').toUpperCase();
  const scope = requestProjectScope(req);

  // Legacy /api/develop/* paths (pre-migration) — alias to /api/builder/*.
  // The devAgent exclusion that used to sit here went with the Dev Agent
  // (retired 2026-08-17); no route module claims that prefix any more.
  if (pathname.startsWith('/api/develop/')) {
    pathname = pathname.replace('/api/develop/', '/api/builder/');
  }

  // Word cloud: "Suggest weights with AI" (SC-1148). Signed-in only; the call is
  // metered through the AI door under the project's scope. Nothing is saved here.
  if (pathname === '/api/builder/word-cloud-weights' && requestMethod === 'POST') {
    if (!req.authUser || !req.authUser.id) return sendErr(res, 401, 'Sign in to use AI suggestions.', { code: 'UNAUTHENTICATED' }), true;
    const cloud = require('../lib/wordCloudWeights');
    const read = cloud.readWords(await parseJsonBody(req));
    if (read.problem) return sendErr(res, 400, read.problem, { code: 'VALIDATION_ERROR' }), true;
    const q = cloud.weightPrompt(read.words);
    const aiRes = await require('../lib/aiClient').generate({
      feature: cloud.FEATURE,
      tier: 'fast',
      system: q.system,
      messages: q.user,
      schema: cloud.WEIGHTS_SCHEMA,
      maxTokens: 1024,
      timeoutMs: 30000,
      scope: {
        projectId: String(req.projectContext?.project?.id || '').trim(),
        userId: String(req.authUser.id || '').trim(),
        projectIds: Array.isArray(req.projectContext?.projects)
          ? req.projectContext.projects.map((p) => String(p?.id || '').trim()).filter(Boolean)
          : [],
      },
    });
    if (!aiRes.ok) {
      return sendErr(res, require('../lib/aiDoorStatus').doorFailureStatus(aiRes), `The AI could not suggest weights, so they were left as they were. ${aiRes.error || ''}`.trim()), true;
    }
    const weights = cloud.readWeights(aiRes.json, read.words.length);
    if (weights.problem) return sendErr(res, 502, weights.problem, { code: 'BAD_ANSWER' }), true;
    return sendOk(res, 200, { weights: weights.weights }, { weights: weights.weights }), true;
  }

  if (pathname === '/api/builder/forms' && requestMethod === 'GET') {
    const formsRes = await listForms(scope);
    if (!formsRes.ok) return sendErr(res, formsRes.status || 500, `Could not load forms: the database refused the read (${formsRes.error})`), true;
    const forms = formsRes.data;
    return sendOk(res, 200, forms, { forms }, { total: forms.length }), true;
  }

  if (pathname === '/api/builder/forms' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    const formType = String(body.formType || '').trim();
    const contactType = String(body.contactType || body.contact_type || '').trim();
    const leadMagnetType = String(body.leadMagnetType || body.lead_magnet_type || '').trim();
    const leadMagnetId = String(body.leadMagnetId || body.lead_magnet_id || '').trim();
    const ctaId = String(body.ctaId || body.cta_id || '').trim();
    const heading = String(body.heading || '').trim();
    const submitLabel = String(body.submitLabel || '').trim();
    const successMessage = String(body.successMessage || body.success_message || '').trim();
    const errorMessage = String(body.errorMessage || body.error_message || '').trim();
    const fields = Array.isArray(body.fields) ? body.fields : [];

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    if (!formType) return sendErr(res, 400, 'formType is required', { code: 'VALIDATION_ERROR' }), true;
    if (!contactType) return sendErr(res, 400, 'contactType is required', { code: 'VALIDATION_ERROR' }), true;
    if (!heading) return sendErr(res, 400, 'heading is required', { code: 'VALIDATION_ERROR' }), true;
    if (!submitLabel) return sendErr(res, 400, 'submitLabel is required', { code: 'VALIDATION_ERROR' }), true;
    if (!fields.length) return sendErr(res, 400, 'fields are required', { code: 'VALIDATION_ERROR' }), true;

    const created = await createForm({
      name,
      formType,
      contactType,
      leadMagnetType,
      leadMagnetId,
      ctaId,
      heading,
      submitLabel,
      successMessage,
      errorMessage,
      accentColor: String(body.accentColor || '').trim(),
      matchLandingColor: Boolean(body.matchLandingColor),
      landingColorMode: String(body.landingColorMode || '').trim(),
      useLandingBackground: Boolean(body.useLandingBackground),
      fields,
    }, scope);

    if (!created.ok) return sendErr(res, created.status || 500, `Could not create form: ${created.error}`), true;
    const form = created.data;
    return sendOk(res, 201, form, { form }), true;
  }

  if (pathname === '/api/builder/extensions' && requestMethod === 'GET') {
    const result = await listExtensions(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load extensions'), true;
    const extensions = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, extensions, { extensions }, { total: extensions.length }), true;
  }

  if (pathname === '/api/builder/extensions' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    const extensionType = String(body.extensionType || body.extension_type || '').trim();
    const status = String(body.status || '').trim();

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    if (!extensionType) return sendErr(res, 400, 'extensionType is required', { code: 'VALIDATION_ERROR' }), true;
    if (!status) return sendErr(res, 400, 'status is required', { code: 'VALIDATION_ERROR' }), true;

    const extensionRes = await createExtension({
      name,
      extensionType,
      slug: String(body.slug || '').trim(),
      parentId: String(body.parentId || body.parent_id || '').trim(),
      status,
      tags: String(body.tags || '').trim(),
      summary: String(body.summary || '').trim(),
      definition: String(body.definition || '').trim(),
      launchPageId: String(body.launchPageId || body.launch_page_id || '').trim(),
      isFeatured: body.isFeatured === true || body.is_featured === true,
    }, scope);
    if (!extensionRes.ok) return sendErr(res, extensionRes.status || 500, extensionRes.error || 'Could not create extension'), true;
    return sendOk(res, 201, extensionRes.data, { extension: extensionRes.data }), true;
  }

  if (pathname === '/api/builder/extensions-manager' && requestMethod === 'GET') {
    const result = await getManagerConfig(scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load extension manager config'), true;
    return sendOk(res, 200, result.data, { manager: result.data }), true;
  }

  if (pathname === '/api/builder/extensions-manager' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const result = await saveManagerConfig({
      defaultFilters: body && typeof body.defaultFilters === 'object' ? body.defaultFilters : {},
      defaultSortKey: String(body.defaultSortKey || '').trim(),
      defaultSortDir: String(body.defaultSortDir || '').trim(),
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not save extension manager config'), true;
    return sendOk(res, 200, result.data, { manager: result.data }), true;
  }

  if (pathname === '/api/builder/landing-pages' && requestMethod === 'GET') {
    const result = await listPages(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load pages'), true;
    const pages = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, pages, { pages }, { total: pages.length }), true;
  }

  if (pathname === '/api/builder/landing-pages/bulk-publish' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const pageIds = Array.isArray(body.pageIds) ? body.pageIds : [];
    const isPublished = body.isPublished ?? body.is_published;
    if (!pageIds.length) return sendErr(res, 400, 'pageIds is required'), true;
    const result = await bulkSetPublished(pageIds, isPublished !== false, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not update pages'), true;
    return sendOk(res, 200, result.data, { results: result.data }), true;
  }

  // Move a whole selection of pages onto one page template: the template's
  // shared header/footer frame replaces each page's, and each page's own
  // content is kept (2026-09-14, ticket 86bc09db9 — before that it replaced the
  // sections wholesale, which emptied 57 Delray pages and left 51 of them live
  // to visitors reading "Replace this section with real content." for about
  // eighteen hours).
  //
  // `snapshotId` is still REQUIRED and is still checked before a single page is
  // touched. Keeping the body removes the way this operation lost work; it does
  // not make the operation reversible — the frame really is replaced, and the
  // archive is the only undo for that. A guard that lives only in the browser
  // is not a guard: a stale bundle, a retried request or a direct API call all
  // reach this route with no archive behind them.
  // WOULD this change be refused? Asked before the browser takes an archive.
  //
  // A separate path rather than a flag on the route below, deliberately: a
  // `validateOnly` flag on the write endpoint is one misread boolean away from
  // skipping the archive-first guard, which is the only undo this operation
  // has. This path cannot write no matter what it is sent, and the path below
  // still demands a snapshotId from everybody.
  if (pathname === '/api/builder/landing-pages/bulk-set-template/check' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const pageIds = Array.isArray(body?.pageIds) ? body.pageIds : [];
    const pageTemplateId = String(body?.pageTemplateId ?? body?.page_template_id ?? '').trim();
    const check = await checkBulkSetPageTemplate(pageIds, pageTemplateId, scope);
    if (!check.ok) {
      return sendErr(res, check.status || 500, check.error || 'Could not check the template change', { code: check.code }), true;
    }
    return sendOk(res, 200, check.data, check.data), true;
  }

  if (pathname === '/api/builder/landing-pages/bulk-set-template' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const request = readBulkSetTemplateRequest(body);
    if (!request.ok) return sendErr(res, request.status, request.error, { code: request.code }), true;
    const { pageIds, pageTemplateId, snapshotId } = request;
    // EXISTS, not "fetch it": the snapshot's `pages` blob holds every page
    // layout in the project, and this guard only needs to know the row is
    // there. Loading it cost a full read and deserialize immediately before
    // the write loop, in the invocation least able to afford one.
    const snapshot = await pageSnapshotExists(snapshotId, scope);
    if (!snapshot.ok) {
      const refusal = describeArchiveCheckFailure(snapshotId, snapshot);
      return sendErr(res, refusal.status, refusal.error, { code: refusal.code }), true;
    }
    // WHO asked for it. Without the actor every revision this banks records no
    // author, so Page History cannot tell a 43-page bulk re-pour from him
    // hand-editing each page.
    const result = await bulkSetPageTemplate(pageIds, pageTemplateId, scope, { actor: actorFrom(req) });
    // result.code is NOTHING_WRITTEN only when the store refused before writing.
    // The "every page failed" answer deliberately carries no code, because that
    // is not the same as knowing the database is untouched — so the browser
    // reports it as a could-not-tell rather than as a definite no-op.
    if (!result.ok) {
      return sendErr(res, result.status || 500, result.error || 'Could not change the template', { code: result.code }), true;
    }
    return sendOk(
      res,
      200,
      result.data,
      { results: result.data, templateName: result.templateName, verifiedCount: result.verifiedCount },
    ), true;
  }

  if (pathname === '/api/builder/landing-pages' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;

    const result = await createPage(buildLandingPageCreateInput(body, name), scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create page'), true;
    return sendOk(res, 201, result.data, { page: result.data }), true;
  }

  if (pathname === '/api/builder/page-templates' && requestMethod === 'GET') {
    const result = await listPageTemplates(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load page templates'), true;
    const dbTemplates = Array.isArray(result.data) ? result.data : [];
    // Inject built-in stub templates that aren't already saved as custom records.
    const pageTemplates = [...BUILT_IN_PAGE_TEMPLATES.filter((b) => !dbTemplates.some((t) => t.id === b.id)), ...dbTemplates];
    return sendOk(res, 200, pageTemplates, { pageTemplates }, { total: pageTemplates.length }), true;
  }

  if (pathname === '/api/builder/page-templates' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const templateId = deriveTemplateId(body, name, { unique: true });

    const result = await createPageTemplate({
      name,
      templateKind: body.templateKind || body.template_kind,
      templateId,
      primaryColor: String(body.primaryColor || '').trim(),
      backgroundColor: String(body.backgroundColor || '').trim(),
      accentColor: String(body.accentColor || '').trim(),
      formId: String(body.formId || '').trim(),
      leadMagnetId: String(body.leadMagnetId || '').trim(),
      headlineId: String(body.headlineId || '').trim(),
      pitchId: String(body.pitchId || '').trim(),
      ctaId: String(body.ctaId || '').trim(),
      websiteBannerImageId: String(body.websiteBannerImageId || '').trim(),
      backgroundImageId: String(body.backgroundImageId || '').trim(),
      featureImageId: String(body.featureImageId || '').trim(),
      highlightImageId: String(body.highlightImageId || '').trim(),
      featureHeadlineId: String(body.featureHeadlineId || '').trim(),
      featureSubheadingId: String(body.featureSubheadingId || '').trim(),
      featureTitle: String(body.featureTitle || '').trim(),
      featureCopy: String(body.featureCopy || '').trim(),
      highlightHeadlineId: String(body.highlightHeadlineId || '').trim(),
      highlightPitchId: String(body.highlightPitchId || '').trim(),
      highlightTitle: String(body.highlightTitle || '').trim(),
      highlightCopy: String(body.highlightCopy || '').trim(),
      bodyHeadlineId: String(body.bodyHeadlineId || '').trim(),
      bodySubheadingId: String(body.bodySubheadingId || '').trim(),
      bodyPitchId: String(body.bodyPitchId || '').trim(),
      logoWideId: String(body.logoWideId || '').trim(),
      logoSquareId: String(body.logoSquareId || '').trim(),
      pageBackground: body.pageBackground || body.page_background,
      theme: body.theme,
      layoutSections: Array.isArray(body.layoutSections || body.layout_sections)
        ? (body.layoutSections || body.layout_sections)
        : [],
      contentOverrides: body && typeof body.contentOverrides === 'object' ? body.contentOverrides : {},
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create page template'), true;
    return sendOk(res, 201, result.data, { pageTemplate: result.data }), true;
  }

  if (pathname === '/api/builder/email-templates' && requestMethod === 'GET') {
    const result = await listEmailTemplates(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load email templates'), true;
    const emailTemplates = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, emailTemplates, { emailTemplates }, { total: emailTemplates.length }), true;
  }

  if (pathname === '/api/builder/themes' && requestMethod === 'GET') {
    const result = await listThemes(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load themes'), true;
    const themes = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, themes, { themes }, { total: themes.length }), true;
  }

  if (pathname === '/api/builder/themes' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const typography = body.typography && typeof body.typography === 'object' ? body.typography : null;
    const stylesPageBackground =
      (body.stylesPageBackground && typeof body.stylesPageBackground === 'object'
        ? body.stylesPageBackground
        : null)
      || (body.pageBackground && typeof body.pageBackground === 'object' ? body.pageBackground : null);
    const result = await createTheme({
      name,
      primaryColor: String(body.primaryColor || '').trim(),
      secondaryColor: String(body.secondaryColor || '').trim(),
      backgroundColor: String(body.backgroundColor || '').trim(),
      accentColor: String(body.accentColor || '').trim(),
      borderThickness: body.borderThickness,
      borderRadius: body.borderRadius,
      containerBlur: body.containerBlur,
      contrastLevel: body.contrastLevel,
      topMargin: body.topMargin,
      bottomMargin: body.bottomMargin,
      sideMargins: body.sideMargins,
      logoWideId: String(body.logoWideId || '').trim(),
      logoSquareId: String(body.logoSquareId || '').trim(),
      featureImageId: String(body.featureImageId || '').trim(),
      backgroundImageId: String(body.backgroundImageId || '').trim(),
      stylesPageBackground,
      pageBackground: stylesPageBackground,
      typography,
      palette: body.palette && typeof body.palette === 'object' ? body.palette : null,
      treatments: body.treatments && typeof body.treatments === 'object' ? body.treatments : null,
      heroBanner: body.heroBanner && typeof body.heroBanner === 'object' ? body.heroBanner : null,
      heroBanners: Array.isArray(body.heroBanners) ? body.heroBanners : null,
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create theme'), true;
    return sendOk(res, 201, result.data, { theme: result.data }), true;
  }

  if (pathname === '/api/builder/modules' && requestMethod === 'GET') {
    const modules = await listModules(scope);
    return sendOk(res, 200, modules, { modules }, { total: modules.length }), true;
  }

  if (pathname === '/api/builder/modules' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    // The React builder saves cell-module groups without an explicit type;
    // derive it from the first contained module.
    const moduleType = String(body.moduleType || body.module_type || '').trim()
      || String((Array.isArray(body.modules) && body.modules[0]?.type) || '').trim()
      || 'cell';
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const module = await createModule({
      name,
      moduleType,
      moduleClass: body.moduleClass || body.module_class,
      modules: Array.isArray(body.modules) ? body.modules : [],
      classId: body.classId || body.class_id,
      settings: body && typeof body.settings === 'object' ? body.settings : {},
      isPrivate: body.isPrivate ?? body.is_private,
    }, scope);
    if (!module) return sendErr(res, 500, 'Could not create module'), true;
    return sendOk(res, 201, module, { module }), true;
  }

  if (pathname === '/api/builder/module-classes' && requestMethod === 'GET') {
    const result = await listBuilderModuleClasses(5000, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load module classes'), true;
    const classes = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, classes, { classes }, { total: classes.length }), true;
  }

  if (pathname === '/api/builder/module-classes' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createBuilderModuleClass({ name, isPrivate: body.isPrivate ?? body.is_private }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create module class'), true;
    return sendOk(res, 201, result.data, { class: result.data }), true;
  }

  if (pathname === '/api/builder/email-templates' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createEmailTemplate({
      templateKind: body.templateKind || body.template_kind,
      slug: body.slug,
      name,
      summary: body.summary,
      subject: body.subject,
      heading: body.heading,
      body: body.body,
      cta: body.cta,
      blocks: Array.isArray(body.blocks) ? body.blocks : [],
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create email template'), true;
    return sendOk(res, 201, result.data, { emailTemplate: result.data }), true;
  }

  const themeMatch = pathname.match(/^\/api\/builder\/themes\/([^/]+)$/);
  if (themeMatch && requestMethod === 'PATCH') {
    const body = await parseJsonBody(req);
    const typography = body.typography && typeof body.typography === 'object' ? body.typography : null;
    const stylesPageBackground =
      (body.stylesPageBackground && typeof body.stylesPageBackground === 'object'
        ? body.stylesPageBackground
        : null)
      || (body.pageBackground && typeof body.pageBackground === 'object' ? body.pageBackground : null);
    const result = await updateTheme(themeMatch[1], {
      name: String(body.name || '').trim(),
      primaryColor: String(body.primaryColor || '').trim(),
      secondaryColor: String(body.secondaryColor || '').trim(),
      backgroundColor: String(body.backgroundColor || '').trim(),
      accentColor: String(body.accentColor || '').trim(),
      borderThickness: body.borderThickness,
      borderRadius: body.borderRadius,
      containerBlur: body.containerBlur,
      contrastLevel: body.contrastLevel,
      topMargin: body.topMargin,
      bottomMargin: body.bottomMargin,
      sideMargins: body.sideMargins,
      logoWideId: String(body.logoWideId || '').trim(),
      logoSquareId: String(body.logoSquareId || '').trim(),
      featureImageId: String(body.featureImageId || '').trim(),
      backgroundImageId: String(body.backgroundImageId || '').trim(),
      stylesPageBackground,
      pageBackground: stylesPageBackground,
      typography,
      palette: body.palette && typeof body.palette === 'object' ? body.palette : null,
      treatments: body.treatments && typeof body.treatments === 'object' ? body.treatments : null,
      heroBanner: body.heroBanner && typeof body.heroBanner === 'object' ? body.heroBanner : null,
      heroBanners: Array.isArray(body.heroBanners) ? body.heroBanners : null,
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not update theme'), true;
    return sendOk(res, 200, result.data, { theme: result.data }), true;
  }

  if (themeMatch && requestMethod === 'DELETE') {
    const result = await deleteTheme(themeMatch[1], scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete theme'), true;
    return sendOk(res, 200, result.data, { theme: result.data }), true;
  }

  const moduleMatch = pathname.match(/^\/api\/builder\/modules\/([^/]+)$/);
  if (moduleMatch && requestMethod === 'PATCH') {
    const body = await parseJsonBody(req);
    // Only forward provided fields; updateModule merges over the existing record.
    const input = {};
    if (body.name !== undefined) input.name = String(body.name || '').trim();
    if (body.moduleType !== undefined || body.module_type !== undefined) {
      input.moduleType = String(body.moduleType || body.module_type || '').trim();
    }
    if (body.moduleClass !== undefined || body.module_class !== undefined) {
      input.moduleClass = String(body.moduleClass || body.module_class || '').trim();
    }
    if (Array.isArray(body.modules)) input.modules = body.modules;
    if (body.classId !== undefined || body.class_id !== undefined) {
      input.classId = body.classId !== undefined ? body.classId : body.class_id;
    }
    if (body.settings && typeof body.settings === 'object') input.settings = body.settings;
    if (body.isPrivate !== undefined || body.is_private !== undefined) {
      input.isPrivate = body.isPrivate !== undefined ? body.isPrivate : body.is_private;
    }
    const module = await updateModule(moduleMatch[1], input, scope);
    if (!module) return sendErr(res, 500, 'Could not update module'), true;
    const canonicalModules = Array.isArray(module.modules) ? module.modules : [];
    // AWAITED. This was `.catch(() => {})` on a promise nobody held, which is
    // the exact serverless-freeze failure that left 20 of 50 pages stale in
    // July (PR #21) -- the response goes out, the function freezes, and the
    // fan-out stops wherever it had got to. The saved-section path was fixed
    // then; this one is fixed now. The tally rides `meta.propagation`, the same
    // place the saved-section save route puts it.
    const propagation = canonicalModules.length > 0
      ? await propagateCanonicalModule(moduleMatch[1], canonicalModules, scope, { actor: actorFrom(req) })
      : null;
    return sendOk(res, 200, module, { module }, propagation ? { propagation } : undefined), true;
  }

  if (moduleMatch && requestMethod === 'DELETE') {
    const del = await deleteModule(moduleMatch[1], scope);
    if (!del.ok) return sendErr(res, 500, del.error || 'Could not delete module'), true;
    return sendOk(res, 200, { id: moduleMatch[1] }, { module: { id: moduleMatch[1] } }), true;
  }

  const classMatch = pathname.match(/^\/api\/builder\/module-classes\/([^/]+)$/);
  if (classMatch && requestMethod === 'PATCH') {
    const body = await parseJsonBody(req);
    const result = await updateBuilderModuleClass(classMatch[1], {
      name: String(body.name || '').trim(),
      isPrivate: body.isPrivate ?? body.is_private,
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not update module class'), true;
    return sendOk(res, 200, result.data, { class: result.data }), true;
  }

  if (classMatch && requestMethod === 'DELETE') {
    const result = await deleteBuilderModuleClass(classMatch[1], scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete module class'), true;
    return sendOk(res, 200, result.data, { class: result.data }), true;
  }

  if (pathname === '/api/builder/icon-builder' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const objectType = String(body.object_type || body.objectType || '').trim();
    const objectName = String(body.object_name || body.objectName || '').trim();
    const manualConfirmed = body.manual_confirmed === true || body.manualConfirmed === true;
    const iconSpec = body && typeof body.icon_spec === 'object' ? body.icon_spec : (body.iconSpec || {});

    if (!manualConfirmed) {
      return sendErr(res, 400, 'manual_confirmed=true is required', { code: 'VALIDATION_ERROR' }), true;
    }
    if (!objectName) {
      return sendErr(res, 400, 'object_name is required', { code: 'VALIDATION_ERROR' }), true;
    }

    const icon = await createIcon({
      workspaceId: String(body.workspace_id || body.workspaceId || '').trim(),
      objectType,
      objectName,
      category: String(body.category || '').trim(),
      summary: String(body.summary || body.object_summary || '').trim(),
      visualStyle: String(iconSpec.visual_style || iconSpec.visualStyle || '').trim(),
      palette: String(iconSpec.palette || '').trim(),
      size: String(iconSpec.size || '').trim(),
    }, scope);

    return sendOk(res, 201, icon, { icon }), true;
  }

  if (pathname === '/api/builder/extensions/screenshot-capture' && requestMethod === 'POST') {
    // Opens a browser on this server at a caller-named address: platform owners and admins only.
    if (!isPlatformAdmin(req)) {
      return sendErr(res, 403, 'Only a StarCaster owner or admin can capture screenshots', { code: 'FORBIDDEN' }), true;
    }
    if (!isAssetStorageConfigured()) {
      return sendErr(
        res,
        400,
        'No asset storage backend is configured. Configure Vercel Blob token or Google Drive credentials.',
        { code: 'ASSET_STORAGE_NOT_CONFIGURED' }
      ), true;
    }

    const body = await parseJsonBody(req);
    const targetUrl = String(body.url || '').trim();
    const assetName = String(body.assetName || body.asset_name || '').trim();
    const tags = Array.isArray(body.tags)
      ? body.tags
      : String(body.tags || '')
          .split(',')
          .map((item) => String(item || '').trim())
          .filter(Boolean);

    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (_) {
      return sendErr(res, 400, 'A valid URL is required', { code: 'VALIDATION_ERROR' }), true;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return sendErr(res, 400, 'URL must use http or https', { code: 'VALIDATION_ERROR' }), true;
    }
    // Cheap check first (no outbound request), then count the allowance, and only
    // then follow redirects (each hop checked) to open the final public address.
    const screenshotTargetCheck = await checkPublicUrl(parsed.toString());
    if (!screenshotTargetCheck.ok) {
      return sendErr(res, 400, screenshotTargetCheck.error, { code: 'VALIDATION_ERROR' }), true;
    }
    if (checkEndpointLimit(req, res, 'builder.capture')) return true;
    const screenshotTarget = await resolvePublicRedirects(parsed.toString());
    if (!screenshotTarget.ok) {
      return sendErr(res, 400, screenshotTarget.error, { code: 'VALIDATION_ERROR' }), true;
    }

    let screenshotBuffer;
    try {
      const chromium = getChromium();
      const browser = await chromium.launch({ headless: true });
      try {
        const context = await browser.newContext({
          serviceWorkers: 'block',
          viewport: { width: 1920, height: 1080 },
          deviceScaleFactor: 1 / 3,
        });
        await guardBrowserContext(context);
        const page = await context.newPage();
        await page.goto(screenshotTarget.url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(1200);
        screenshotBuffer = await page.screenshot({
          type: 'jpeg',
          quality: 82,
          fullPage: false,
        });
        await context.close();
      } finally {
        await browser.close();
      }
    } catch (err) {
      return sendErr(res, 502, `Could not capture screenshot: ${err.message}`), true;
    }
    const upload = await uploadAssetFile({
      assetType: 'Image',
      category: 'Screenshot',
      fileName: `${(assetName || `Screenshot ${parsed.hostname}`).replace(/[^a-zA-Z0-9._-]+/g, '_')}.jpg`,
      mimeType: 'image/jpeg',
      fileBase64: Buffer.from(screenshotBuffer).toString('base64'),
      makePublic: true,
    });
    if (!upload.ok) return sendErr(res, upload.status || 500, upload.error || 'Could not upload screenshot to Google Drive'), true;

    const categoriesRes = await listAssetCategories(scope);
    if (categoriesRes.ok) {
      const categories = (Array.isArray(categoriesRes.data) ? categoriesRes.data : []).map(rowToAssetCategory);
      const hasCategory = categories.some((item) =>
        String(item?.assetType || '').trim() === 'Image'
        && String(item?.category || '').trim() === 'Screenshot'
      );
      if (!hasCategory) {
        await createAssetCategory({ assetType: 'Image', category: 'Screenshot' }, scope);
      }
    }

    const save = await createAsset({
      assetName: assetName || `Screenshot: ${parsed.hostname}`,
      assetType: 'Image',
      category: 'Screenshot',
      location: upload.data.location,
      tags: Array.from(new Set(['screenshot', parsed.hostname, ...tags].filter(Boolean))),
      size: Math.max(0, Number(upload.data.sizeBytes || Buffer.byteLength(screenshotBuffer) || 0) || 0),
      imageWidth: Math.max(0, Number(upload.data.imageWidth || 640) || 640),
      imageHeight: Math.max(0, Number(upload.data.imageHeight || 360) || 360),
    }, scope);
    if (!save.ok) return sendErr(res, save.status || 500, save.error || 'Could not save screenshot asset'), true;
    const created = Array.isArray(save.data) ? save.data[0] : save.data;
    return sendOk(res, 201, rowToAsset(created), { asset: rowToAsset(created) }), true;
  }

  if (pathname === '/api/builder/extensions/thumbnail-capture' && requestMethod === 'POST') {
    if (!isPlatformAdmin(req)) {
      return sendErr(res, 403, 'Only a StarCaster owner or admin can generate thumbnails from a web address', { code: 'FORBIDDEN' }), true;
    }
    if (!isAssetStorageConfigured()) {
      return sendErr(
        res,
        400,
        'No asset storage backend is configured. Configure Vercel Blob token or Google Drive credentials.',
        { code: 'ASSET_STORAGE_NOT_CONFIGURED' }
      ), true;
    }

    const body = await parseJsonBody(req);
    const fileLocation = String(body.fileLocation || body.file_location || '').trim();
    const sourceAssetId = String(body.sourceAssetId || body.source_asset_id || '').trim();
    const assetName = String(body.assetName || body.asset_name || '').trim();
    const tags = Array.isArray(body.tags)
      ? body.tags
      : String(body.tags || '')
          .split(',')
          .map((item) => String(item || '').trim())
          .filter(Boolean);

    let parsed;
    try {
      parsed = new URL(fileLocation);
    } catch (_) {
      return sendErr(res, 400, 'A valid PDF file location URL is required', { code: 'VALIDATION_ERROR' }), true;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return sendErr(res, 400, 'URL must use http or https', { code: 'VALIDATION_ERROR' }), true;
    }
    // Cheap check first (no outbound request), then count the allowance, and only
    // then follow redirects (each hop checked) to open the final public address.
    const thumbnailTargetCheck = await checkPublicUrl(parsed.toString());
    if (!thumbnailTargetCheck.ok) {
      return sendErr(res, 400, thumbnailTargetCheck.error, { code: 'VALIDATION_ERROR' }), true;
    }
    if (checkEndpointLimit(req, res, 'builder.capture')) return true;
    const thumbnailTarget = await resolvePublicRedirects(parsed.toString());
    if (!thumbnailTarget.ok) {
      return sendErr(res, 400, thumbnailTarget.error, { code: 'VALIDATION_ERROR' }), true;
    }

    let thumbnailBuffer;
    try {
      const chromium = getChromium();
      const browser = await chromium.launch({ headless: true });
      try {
        const context = await browser.newContext({
          serviceWorkers: 'block',
          viewport: { width: 1280, height: 720 },
          deviceScaleFactor: 1,
        });
        await guardBrowserContext(context);
        const page = await context.newPage();
        await page.goto(`${thumbnailTarget.url.split('#')[0]}#page=1&view=FitH`, { waitUntil: 'load', timeout: 25000 });
        await page.waitForTimeout(1200);
        thumbnailBuffer = await page.screenshot({
          type: 'jpeg',
          quality: 86,
          fullPage: false,
        });
        await context.close();
      } finally {
        await browser.close();
      }
    } catch (err) {
      return sendErr(res, 502, `Could not generate PDF thumbnail: ${err.message}`), true;
    }

    const categoriesRes = await listAssetCategories(scope);
    if (categoriesRes.ok) {
      const categories = (Array.isArray(categoriesRes.data) ? categoriesRes.data : []).map(rowToAssetCategory);
      const hasCategory = categories.some((item) =>
        String(item?.assetType || '').trim() === 'Image'
        && String(item?.category || '').trim() === 'Thumbnail'
      );
      if (!hasCategory) {
        await createAssetCategory({ assetType: 'Image', category: 'Thumbnail' }, scope);
      }
    }

    const cleanFile = (assetName || `Thumbnail ${parsed.hostname}`)
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .slice(0, 120);
    const upload = await uploadAssetFile({
      assetType: 'Image',
      category: 'Thumbnail',
      fileName: `${cleanFile}.jpg`,
      mimeType: 'image/jpeg',
      fileBase64: Buffer.from(thumbnailBuffer).toString('base64'),
      makePublic: true,
    });
    if (!upload.ok) return sendErr(res, upload.status || 500, upload.error || 'Could not upload thumbnail to Google Drive'), true;

    const normalizedSourceLocation = parsed.toString();
    const save = await createAsset({
      assetName: assetName || `Thumbnail: ${parsed.hostname}`,
      assetType: 'Image',
      category: 'Thumbnail',
      location: upload.data.location,
      tags: Array.from(new Set([
        'thumbnail',
        'pdf-thumbnail',
        parsed.hostname,
        sourceAssetId ? `source_asset_id:${sourceAssetId}` : '',
        normalizedSourceLocation ? `source_location:${normalizedSourceLocation}` : '',
        ...tags,
      ].filter(Boolean))),
      size: Math.max(0, Number(upload.data.sizeBytes || Buffer.byteLength(thumbnailBuffer) || 0) || 0),
      imageWidth: Math.max(0, Number(upload.data.imageWidth || 1280) || 1280),
      imageHeight: Math.max(0, Number(upload.data.imageHeight || 720) || 720),
    }, scope);
    if (!save.ok) return sendErr(res, save.status || 500, save.error || 'Could not save thumbnail asset'), true;
    const created = Array.isArray(save.data) ? save.data[0] : save.data;
    return sendOk(res, 201, rowToAsset(created), { asset: rowToAsset(created) }), true;
  }

  const formIdMatch = String(pathname || '').match(/^\/api\/builder\/forms\/([^/]+)\/?$/);
  const emailTemplateIdMatch = String(pathname || '').match(/^\/api\/builder\/email-templates\/([^/]+)\/?$/);
  const emailTemplateRenderMatch = String(pathname || '').match(/^\/api\/builder\/email-templates\/([^/]+)\/render\/?$/);

  if (emailTemplateRenderMatch && requestMethod === 'POST') {
    const templateId = decodeURIComponent(emailTemplateRenderMatch[1] || '').trim();
    if (!templateId) return sendErr(res, 400, 'email template id is required', { code: 'VALIDATION_ERROR' }), true;

    const listResult = await listEmailTemplates(undefined, scope);
    if (!listResult.ok) return sendErr(res, listResult.status || 500, listResult.error || 'Could not load email templates'), true;
    const template = (Array.isArray(listResult.data) ? listResult.data : [])
      .find((row) => String(row.id) === templateId);
    if (!template) return sendErr(res, 404, 'Email template not found', { code: 'NOT_FOUND' }), true;

    const body = await parseJsonBody(req);
    const { renderBuilderEmailHtmlWithFallback } = require('../lib/builder/email-render');
    const requested = body && typeof body.mergeContext === 'object' ? body.mergeContext : {};
    const siteUrl = String(requested.siteUrl || process.env.SITE_URL || '').trim();
    const mergeContext = {
      confirmationUrl: String(requested.confirmationUrl || ''),
      email: String(requested.email || ''),
      siteUrl,
    };
    const html = renderBuilderEmailHtmlWithFallback(
      template,
      mergeContext,
      template.emailFunction || 'signup_confirmation'
    );
    return sendOk(res, 200, { html }, { html }), true;
  }
  const extensionIdMatch = String(pathname || '').match(/^\/api\/builder\/extensions\/([^/]+)\/?$/);
  const extensionUseMatch = String(pathname || '').match(/^\/api\/builder\/extensions\/([^/]+)\/use\/?$/);
  if (formIdMatch && requestMethod === 'PATCH') {
    const formId = decodeURIComponent(formIdMatch[1] || '').trim();
    if (!formId) return sendErr(res, 400, 'form id is required', { code: 'VALIDATION_ERROR' }), true;

    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    const formType = String(body.formType || '').trim();
    const contactType = String(body.contactType || body.contact_type || '').trim();
    const leadMagnetType = String(body.leadMagnetType || body.lead_magnet_type || '').trim();
    const leadMagnetId = String(body.leadMagnetId || body.lead_magnet_id || '').trim();
    const ctaId = String(body.ctaId || body.cta_id || '').trim();
    const heading = String(body.heading || '').trim();
    const submitLabel = String(body.submitLabel || '').trim();
    const successMessage = String(body.successMessage || body.success_message || '').trim();
    const errorMessage = String(body.errorMessage || body.error_message || '').trim();
    const fields = Array.isArray(body.fields) ? body.fields : [];

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    if (!formType) return sendErr(res, 400, 'formType is required', { code: 'VALIDATION_ERROR' }), true;
    if (!contactType) return sendErr(res, 400, 'contactType is required', { code: 'VALIDATION_ERROR' }), true;
    if (!heading) return sendErr(res, 400, 'heading is required', { code: 'VALIDATION_ERROR' }), true;
    if (!submitLabel) return sendErr(res, 400, 'submitLabel is required', { code: 'VALIDATION_ERROR' }), true;
    if (!fields.length) return sendErr(res, 400, 'fields are required', { code: 'VALIDATION_ERROR' }), true;

    const updatedRes = await updateForm(formId, {
      name,
      formType,
      contactType,
      leadMagnetType,
      leadMagnetId,
      ctaId,
      heading,
      submitLabel,
      successMessage,
      errorMessage,
      accentColor: String(body.accentColor || '').trim(),
      matchLandingColor: Boolean(body.matchLandingColor),
      landingColorMode: String(body.landingColorMode || '').trim(),
      useLandingBackground: Boolean(body.useLandingBackground),
      fields,
    }, scope);

    if (!updatedRes.ok) {
      if (updatedRes.status === 404) return sendErr(res, 404, 'Form not found', { code: 'NOT_FOUND' }), true;
      return sendErr(res, updatedRes.status || 500, `Could not save form: ${updatedRes.error}`), true;
    }
    const updated = updatedRes.data;
    return sendOk(res, 200, updated, { form: updated }), true;
  }

  if (formIdMatch && requestMethod === 'DELETE') {
    const formId = decodeURIComponent(formIdMatch[1] || '').trim();
    if (!formId) return sendErr(res, 400, 'form id is required', { code: 'VALIDATION_ERROR' }), true;

    const removedRes = await deleteForm(formId, scope);
    if (!removedRes.ok) {
      if (removedRes.status === 404) return sendErr(res, 404, 'Form not found', { code: 'NOT_FOUND' }), true;
      return sendErr(res, removedRes.status || 500, `Could not delete form: ${removedRes.error}`), true;
    }
    const removed = removedRes.data;
    return sendOk(res, 200, removed, { form: removed }), true;
  }

  if (emailTemplateIdMatch && requestMethod === 'PATCH') {
    const templateId = decodeURIComponent(emailTemplateIdMatch[1] || '').trim();
    if (!templateId) return sendErr(res, 400, 'email template id is required', { code: 'VALIDATION_ERROR' }), true;
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await updateEmailTemplate(templateId, {
      templateKind: body.templateKind || body.template_kind,
      slug: body.slug,
      name,
      summary: body.summary,
      subject: body.subject,
      heading: body.heading,
      body: body.body,
      cta: body.cta,
      blocks: Array.isArray(body.blocks) ? body.blocks : [],
    }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not update email template'), true;
    return sendOk(res, 200, result.data, { emailTemplate: result.data }), true;
  }

  if (emailTemplateIdMatch && requestMethod === 'DELETE') {
    const templateId = decodeURIComponent(emailTemplateIdMatch[1] || '').trim();
    if (!templateId) return sendErr(res, 400, 'email template id is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await deleteEmailTemplate(templateId, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete email template'), true;
    return sendOk(res, 200, result.data, { emailTemplate: result.data }), true;
  }

  if (extensionUseMatch && requestMethod === 'POST') {
    const extensionId = decodeURIComponent(extensionUseMatch[1] || '').trim();
    if (!extensionId) return sendErr(res, 400, 'extension id is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await trackExtensionUse(extensionId, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not track extension use'), true;
    return sendOk(res, 200, result.data, { extension: result.data }), true;
  }

  if (extensionIdMatch && requestMethod === 'PATCH') {
    const extensionId = decodeURIComponent(extensionIdMatch[1] || '').trim();
    if (!extensionId) return sendErr(res, 400, 'extension id is required', { code: 'VALIDATION_ERROR' }), true;

    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    const extensionType = String(body.extensionType || body.extension_type || '').trim();
    const status = String(body.status || '').trim();

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    if (!extensionType) return sendErr(res, 400, 'extensionType is required', { code: 'VALIDATION_ERROR' }), true;
    if (!status) return sendErr(res, 400, 'status is required', { code: 'VALIDATION_ERROR' }), true;

    const updated = await updateExtension(extensionId, {
      name,
      extensionType,
      slug: String(body.slug || '').trim(),
      parentId: String(body.parentId || body.parent_id || '').trim(),
      status,
      tags: String(body.tags || '').trim(),
      summary: String(body.summary || '').trim(),
      definition: String(body.definition || '').trim(),
      launchPageId: String(body.launchPageId || body.launch_page_id || '').trim(),
      isFeatured: body.isFeatured === true || body.is_featured === true,
      usageCount: Number(body.usageCount || body.usage_count || 0) || 0,
      lastUsedAt: body.lastUsedAt || body.last_used_at || null,
    }, scope);
    if (!updated) return sendErr(res, 404, 'Extension not found', { code: 'NOT_FOUND' }), true;
    if (!updated.ok) return sendErr(res, updated.status || 500, updated.error || 'Could not update extension'), true;
    return sendOk(res, 200, updated.data, { extension: updated.data }), true;
  }

  if (extensionIdMatch && requestMethod === 'DELETE') {
    const extensionId = decodeURIComponent(extensionIdMatch[1] || '').trim();
    if (!extensionId) return sendErr(res, 400, 'extension id is required', { code: 'VALIDATION_ERROR' }), true;

    const removed = await deleteExtension(extensionId, scope);
    if (!removed.ok) return sendErr(res, removed.status || 500, removed.error || 'Could not delete extension'), true;
    return sendOk(res, 200, removed.data, { extension: removed.data }), true;
  }

  // GET /api/builder/acquire-runs  — list crawl runs (summaries, no page content)
  if (pathname === '/api/builder/acquire-runs' && requestMethod === 'GET') {
    const runs = await listDirectAcquireRuns(50, scope);
    // Deduplicate by source URL — keep only the first (most recent) per site.
    const seenUrls = new Set();
    const summaries = runs
      .filter((r) => {
        const key = String(r.source_url || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
        if (seenUrls.has(key)) return false;
        seenUrls.add(key);
        return true;
      })
      .map((r) => ({
        runId: r.run_id,
        sourceUrl: r.source_url,
        pageCount: Number(r.pages_succeeded || 0),
        createdAt: r.created_at || '',
        detectedModelId: r.detected_model_id || '',
      }));
    return sendOk(res, 200, summaries, { runs: summaries }), true;
  }

  // GET /api/builder/content-display-models  — list available content extraction models
  if (pathname === '/api/builder/content-display-models' && requestMethod === 'GET') {
    return sendOk(res, 200, listContentDisplayModels(), { models: listContentDisplayModels() }), true;
  }

  // DELETE /api/builder/acquire-runs/purge  — delete all but the most recent run
  if (pathname === '/api/builder/acquire-runs/purge' && requestMethod === 'DELETE') {
    const deleted = await purgeOldAcquireRuns(scope).catch(() => 0);
    return sendOk(res, 200, { deleted }), true;
  }

  // POST /api/builder/acquire-runs/:runId/extraction-preview
  // Dry-runs a content model against a crawl run for a set of items.
  // Returns per-item detection results without creating any pages.
  const extractionPreviewMatch = pathname.match(/^\/api\/builder\/acquire-runs\/([^/]+)\/extraction-preview$/);
  if (extractionPreviewMatch && requestMethod === 'POST') {
    const runId = decodeURIComponent(extractionPreviewMatch[1]);
    const body = await parseJsonBody(req).catch(() => ({}));
    const contentModelId = String(body.contentModelId || '').trim();
    const items = Array.isArray(body.items) ? body.items : [];

    if (!contentModelId) return sendErr(res, 400, 'contentModelId is required'), true;
    if (!items.length) return sendErr(res, 400, 'items array is required'), true;

    const model = getContentDisplayModel(contentModelId);
    if (!model) return sendErr(res, 400, `Unknown content model: ${contentModelId}`), true;

    const run = await getDirectAcquireRun(runId, scope).catch(() => null);
    if (!run) return sendErr(res, 404, `Crawl run not found: ${runId}`), true;
    const crawlPages = Array.isArray(run.pages) ? run.pages : [];

    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const findCrawledPage = (name) => {
      if (!crawlPages.length) return null;
      const target = norm(name);
      let best = null;
      let bestScore = 0;
      for (const cp of crawlPages) {
        const t = norm(cp.title || '');
        const u = norm(cp.url   || '');
        if (t === target || u.endsWith(target)) { best = cp; break; }
        if (t.includes(target) || target.includes(t)) {
          const score = Math.min(t.length, target.length) / Math.max(t.length, target.length) || 0;
          if (score > bestScore) { bestScore = score; best = cp; }
        }
      }
      return best;
    };

    const preview = items.map((item) => {
      const name = String(item.name || '').trim();
      const slug = String(item.slug || '').trim();
      const crawled = findCrawledPage(name);
      if (!crawled) return { name, slug, detected: false, blockCount: 0, reason: 'No matching crawled page found' };
      const rawHtml = String(crawled.body_raw || '');
      if (!rawHtml) return { name, slug, detected: false, blockCount: 0, reason: 'No raw HTML — re-crawl to enable extraction' };
      if (!model.detect(rawHtml)) return { name, slug, detected: false, blockCount: 0, reason: 'Content model pattern not detected' };
      const blocks = model.extract(rawHtml);
      if (!blocks.length) return { name, slug, detected: false, blockCount: 0, reason: 'Detected but 0 blocks extracted' };
      return {
        name, slug, detected: true, blockCount: blocks.length,
        blocks: blocks.map((b) => ({
          imageUrl: b.imageUrl || '',
          imageAlt: b.imageAlt || '',
          htmlPreview: (b.html || '').slice(0, 300),
          layout: b.layout || 'image-left',
        })),
      };
    });

    return sendOk(res, 200, { preview }, { preview }), true;
  }

  // DELETE /api/builder/acquire-runs/:runId  — delete a specific run
  const acquireRunMatch = pathname.match(/^\/api\/builder\/acquire-runs\/([^/]+)$/);
  if (acquireRunMatch && requestMethod === 'DELETE') {
    await deleteDirectAcquireRun(decodeURIComponent(acquireRunMatch[1]), scope).catch(() => {});
    return sendOk(res, 200, { ok: true }), true;
  }

  // GET /api/builder/landing-pages/populate-diagnostics
  if (pathname === '/api/builder/landing-pages/populate-diagnostics' && requestMethod === 'GET') {
    const qs = Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
    const runs = await listDirectAcquireRuns(50, scope);

    let run = null;
    if (qs.runId) {
      run = await getDirectAcquireRun(String(qs.runId), scope);
    } else if (runs.length) {
      run = await getDirectAcquireRun(runs[0].run_id, scope);
    }

    const pagesResult = await listPages(undefined, scope);
    const builderPages = (pagesResult.ok ? pagesResult.data || [] : []).map((p) => ({
      id: String(p.id), name: String(p.name || ''), slug: String(p.slug || ''),
    }));

    const noRunResult = { runs, selectedRunId: null, sourceUrl: null, acquiredPages: [], builderPages, exactMatches: [], partialMatches: [], unmatchedBuilderPages: builderPages, unmatchedAcquiredPages: [] };
    if (!run) return sendOk(res, 200, noRunResult, noRunResult), true;

    const acquiredPages = (Array.isArray(run.pages) ? run.pages : []).map((p) => ({
      title: String(p.title || ''),
      url: String(p.url || ''),
      slug: extractUrlSlug(String(p.url || '')),
      chars: (p.body_html || p.body_snippet) ? String(p.body_html || p.body_snippet).length : 0,
      hasContent: !!(p.title && (p.body_html || p.body_snippet)),
      content: String(p.body_html || p.body_snippet || '').slice(0, 15000),
    }));

    const exactMatches = [];
    const partialMatches = [];
    const exactMatchedBuilderIds = new Set();
    const exactMatchedAcquiredUrls = new Set();

    for (const bp of builderPages) {
      const { exact, partials } = findAcquiredPageMatch(bp.name, acquiredPages);
      if (exact) {
        exactMatches.push({ builderPageId: bp.id, builderName: bp.name, builderSlug: bp.slug, acquiredTitle: exact.title, acquiredUrl: exact.url, acquiredSlug: exact.slug, matchedBy: exact.matchedBy, chars: exact.chars, hasContent: exact.hasContent, content: exact.content });
        exactMatchedBuilderIds.add(bp.id);
        exactMatchedAcquiredUrls.add(exact.url);
      } else if (partials.length) {
        partialMatches.push({ builderPageId: bp.id, builderName: bp.name, builderSlug: bp.slug, candidates: partials.map((p) => ({ acquiredTitle: p.title, acquiredUrl: p.url, acquiredSlug: p.slug, matchedBy: p.matchedBy, chars: p.chars, hasContent: p.hasContent, content: p.content })) });
        exactMatchedBuilderIds.add(bp.id);
      }
    }

    const result = {
      runs,
      selectedRunId: run.run_id,
      sourceUrl: run.source_url,
      acquiredPages,
      builderPages,
      exactMatches,
      partialMatches,
      unmatchedBuilderPages: builderPages.filter((p) => !exactMatchedBuilderIds.has(p.id)),
      unmatchedAcquiredPages: acquiredPages.filter((p) => !exactMatchedAcquiredUrls.has(p.url)),
    };
    return sendOk(res, 200, result, result), true;
  }

  // POST /api/builder/landing-pages/populate-from-acquire
  if (pathname === '/api/builder/landing-pages/populate-from-acquire' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));

    let run = null;
    if (body.runId) {
      run = await getDirectAcquireRun(String(body.runId), scope);
    } else {
      const runs = await listDirectAcquireRuns(50, scope);
      if (body.sourceUrl) {
        const normUrl = (s) => String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
        const hit = runs.find((r) => normUrl(r.source_url) === normUrl(body.sourceUrl));
        if (hit) run = await getDirectAcquireRun(hit.run_id, scope);
      }
      if (!run && runs.length) run = await getDirectAcquireRun(runs[0].run_id, scope);
    }

    if (!run) return sendErr(res, 404, 'No acquire run found. Run a web crawl first.'), true;

    const acquiredPages = Array.isArray(run.pages)
      ? run.pages.filter((p) => p.title && (p.body_html || p.body_snippet))
      : [];
    if (!acquiredPages.length) return sendErr(res, 400, 'The selected acquire run has no pages with content.'), true;

    const runDomain = (() => { try { return new URL(run.source_url).hostname.replace(/^www\./, ''); } catch (_) { return ''; } })();

    const pagesResult = await listPages(undefined, scope);
    if (!pagesResult.ok) return sendErr(res, 500, 'Could not load Builder pages.'), true;
    const builderPages = pagesResult.data || [];

    const populated = [];
    const skipped = [];

    for (const builderPage of builderPages) {
      const { exact, partials } = findAcquiredPageMatch(String(builderPage.name || ''), acquiredPages);
      // Use exact match, or the sole partial match candidate (unambiguous).
      const match = exact || (partials.length === 1 ? partials[0] : null);

      if (!match) {
        const reason = partials.length > 1 ? 'multiple_partial_matches' : 'no_match';
        skipped.push({ name: builderPage.name, reason }); continue;
      }

      const content = String(match.body_html || match.body_snippet || '');
      const sectionId = `web-content-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const moduleId  = `web-html-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const newSection = {
        id: sectionId, title: runDomain, layout: 'col1',
        modules: [{ id: moduleId, type: 'text', column: 'col1', name: '', text: content, settings: { variant: 'paragraph' } }],
      };

      const existingSections = Array.isArray(builderPage.layoutSections) ? builderPage.layoutSections : [];
      const updateResult = await updatePage(
        String(builderPage.id),
        { layoutSections: [...existingSections, newSection], pageBackground: builderPage.pageBackground, theme: builderPage.theme },
        scope
      );

      if (updateResult.ok) {
        populated.push({ name: builderPage.name, slug: builderPage.slug, chars: content.length, matchedBy: match.matchedBy || 'exact' });
      } else {
        skipped.push({ name: builderPage.name, reason: updateResult.error || 'update_failed' });
      }
    }

    const result = { populated, skipped, sourceUrl: run.source_url };
    return sendOk(res, 200, result, result), true;
  }

  // POST /api/builder/landing-pages/populate-titles
  // "Populate Module Titles" extension: fill the optional section.title and
  // module.name fields on saved pages from their own content, using a
  // configurable source priority. Fills blanks only unless overwrite is set.
  if (pathname === '/api/builder/landing-pages/populate-titles' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const requestedIds = Array.isArray(body.pageIds)
      ? body.pageIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [];
    const priority = Array.isArray(body.priority) ? body.priority : undefined;
    const overwrite = body.overwrite === true;
    const dryRun = body.dryRun === true;

    const pagesResult = await listPages(undefined, scope);
    if (!pagesResult.ok) return sendErr(res, pagesResult.status || 500, 'Could not load Builder pages.'), true;
    const allPages = Array.isArray(pagesResult.data) ? pagesResult.data : [];
    const idSet = new Set(requestedIds);
    const targetPages = idSet.size
      ? allPages.filter((p) => idSet.has(String(p.id)))
      : allPages;

    const updated = [];
    const skipped = [];

    for (const page of targetPages) {
      const sections = Array.isArray(page.layoutSections) ? page.layoutSections : [];
      const { sections: nextSections, changes, changed } = populateTitlesInSections(sections, { priority, overwrite });

      if (!changed) {
        skipped.push({ id: page.id, name: page.name, reason: 'no_blank_titles' });
        continue;
      }

      const summary = {
        id: page.id,
        name: page.name,
        slug: page.slug,
        sectionsTitled: changes.filter((c) => c.level === 'section').length,
        modulesTitled: changes.filter((c) => c.level === 'module').length,
        changes,
      };

      if (dryRun) {
        updated.push({ ...summary, applied: false });
        continue;
      }

      const updateResult = await updatePage(
        String(page.id),
        { layoutSections: nextSections, pageBackground: page.pageBackground, theme: page.theme },
        scope
      );
      if (updateResult.ok) {
        updated.push({ ...summary, applied: true });
      } else {
        skipped.push({ id: page.id, name: page.name, reason: updateResult.error || 'update_failed' });
      }
    }

    const result = { updated, skipped, dryRun, overwrite, totalPages: targetPages.length };
    return sendOk(res, 200, result, result), true;
  }

  // POST /api/builder/landing-pages/bulk-create-with-model
  // Creates pages from a template + nav items, then optionally applies a content
  // display model to fill each page's sections from a matched crawled URL.
  if (pathname === '/api/builder/landing-pages/bulk-create-with-model' && requestMethod === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    const templateId    = String(body.templateId    || '').trim();
    const contentModelId= String(body.contentModelId|| '').trim();
    const runId         = String(body.runId         || '').trim();
    const themeId       = String(body.themeId       || '').trim();
    const items         = Array.isArray(body.items) ? body.items : [];

    if (!templateId) return sendErr(res, 400, 'templateId is required'), true;
    if (!items.length) return sendErr(res, 400, 'items array is required'), true;

    // Load the template and the shared sections, and REFUSE the batch if either
    // read failed or the id is unknown (SC-1037). A failed read used to become
    // `null`, indistinguishable from "no such template", and every page was
    // created blank and published with a 200.
    const asResult = (p) => p.catch((err) => ({ ok: false, threw: true, status: 0, error: err && err.message }));
    const [templatesResult, savedSectionsResult] = await Promise.all([
      asResult(listPageTemplates(undefined, scope)),
      asResult(listSavedSections(undefined, scope)),
    ]);
    const resolved = resolveBulkCreateTemplate({ templateId, templatesResult, savedSectionsResult });
    if (!resolved.ok) return sendErr(res, resolved.status, resolved.message, { code: resolved.code }), true;
    const tplResult = resolved.template;

    // Resolve the template's shared sections (header, menu, footer) against
    // their LIVE masters before cloning. A template keeps its own copy of those
    // sections and never receives canonical propagation, so cloning it raw
    // seeds every generated page with whatever the header looked like the day
    // the template was saved — on 2026-08-15 that shipped 34 pages with a menu
    // 41 minutes out of date. Newer templates store the shared sections as bare
    // references with no modules at all, which cloned raw would have produced
    // empty header and footer bands.
    const savedSectionRecords = resolved.savedSections;
    let frameCounter = 0;
    const templateLayoutSections = resolveTemplateSections(
      Array.isArray(tplResult?.layoutSections) ? tplResult.layoutSections : [],
      savedSectionRecords,
      () => `frame-${Date.now()}-${frameCounter++}`
    );
    const templateBackground     = tplResult?.pageBackground || {};
    const templateTheme          = tplResult?.theme || {};

    // If a saved theme was selected, load it and use its typography instead of the template default.
    let effectiveTheme = templateTheme;
    if (themeId) {
      const themeListRes = await listThemes(undefined, scope).catch(() => null);
      const themeList = Array.isArray(themeListRes?.data) ? themeListRes.data : [];
      const savedTheme = themeList.find((t) => t.id === themeId) || null;
      if (savedTheme?.typography) {
        effectiveTheme = { ...templateTheme, typography: savedTheme.typography };
      }
    }

    // Load crawl run (optional)
    let crawlPages = [];
    if (contentModelId && runId) {
      const run = await getDirectAcquireRun(runId, scope).catch(() => null);
      crawlPages = Array.isArray(run?.pages) ? run.pages : [];
    }

    // Grab the content model (may be null — pages will be created without extraction)
    const model = contentModelId ? getContentDisplayModel(contentModelId) : null;

    // Load this project's content transform rules (its own + shared ones only)
    const userHandlers = model ? await listContentHandlers(scope).catch(() => []) : [];

    // Helper: find best-matching crawled page for a builder page name
    const findCrawledPage = (name) => {
      if (!crawlPages.length) return null;
      const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const target = norm(name);
      let best = null;
      let bestScore = 0;
      for (const cp of crawlPages) {
        const t = norm(cp.title || '');
        const u = norm(cp.url  || '');
        if (t === target || u.endsWith(target)) { best = cp; break; }
        if (t.includes(target) || target.includes(t)) {
          const score = Math.min(t.length, target.length) / Math.max(t.length, target.length) || 0;
          if (score > bestScore) { bestScore = score; best = cp; }
        }
      }
      return best;
    };

    const results = await Promise.all(
      items.map(async (item) => {
        const name = String(item.name || '').trim();
        const slug = String(item.slug || '').trim();
        if (!name) return { name, slug, error: 'name is required' };

        // Resolve layout sections: start from template, then apply model extraction
        let layoutSections = JSON.parse(JSON.stringify(templateLayoutSections));
        let contentExtracted = false;
        let contentNote = '';

        if (model) {
          const crawled = findCrawledPage(name);
          if (!crawled) {
            contentNote = 'No matching crawled page found';
          } else {
            const rawHtml = String(crawled?.body_raw || '');
            if (!rawHtml) {
              contentNote = 'Crawled page has no body_raw — re-crawl the site to enable extraction';
            } else if (!model.detect(rawHtml)) {
              contentNote = 'Content model pattern not detected in crawled page';
            } else {
              const blocks = model.extract(rawHtml);
              if (!blocks.length) {
                contentNote = 'Content model detected but extracted 0 blocks';
              } else {
                layoutSections = applyBlocksToSectionsWithHandlers(layoutSections, blocks, userHandlers);
                contentExtracted = true;
                contentNote = `Extracted ${blocks.length} block(s)`;
              }
            }
          }
        }

        // Stamped unconditionally, on purpose (decided 2026-09-06, task
        // 86bbve4kp). `tplResult` above being null does NOT mean the template
        // is missing: the built-in stubs (`standard-right-form`) have no
        // database row and are injected only by GET /api/builder/page-templates,
        // so `listPageTemplates(...).find(...)` returns null for a perfectly
        // valid id. Gating the stamp on `tplResult` would therefore stop
        // recording built-in templates, which is the same bug in a new place.
        // A template deleted between opening the dialog and pressing Generate
        // (or a read that failed) is refused before this point by
        // resolveBulkCreateTemplate (SC-1037), so no blank page is created.
        const pageResult = await createPage(buildBulkCreatePageInput({
          name,
          slug,
          templateId,
          themeId,
          isPublished: body.isPublished ?? body.is_published ?? true,
          pageBackground: templateBackground,
          theme: effectiveTheme,
          layoutSections,
        }), scope);

        if (!pageResult.ok) {
          return { name, slug, error: pageResult.error || 'Could not create page', contentExtracted, contentNote };
        }
        return { name, slug, page: pageResult.data, contentExtracted, contentNote };
      })
    );

    return sendOk(res, 200, results, { results }), true;
  }

  const landingPageIdMatch = String(pathname || '').match(/^\/api\/builder\/landing-pages\/([^/]+)\/?$/);
  const landingPageSubmitMatch = String(pathname || '').match(/^\/api\/builder\/landing-pages\/([^/]+)\/submit\/?$/);
  const pageTemplateIdMatch = String(pathname || '').match(/^\/api\/builder\/page-templates\/([^/]+)\/?$/);
  const pageRevisionsMatch = String(pathname || '').match(/^\/api\/builder\/landing-pages\/([^/]+)\/revisions\/?$/);
  const pageRevisionRestoreMatch = String(pathname || '')
    .match(/^\/api\/builder\/landing-pages\/([^/]+)\/revisions\/([^/]+)\/restore\/?$/);
  const propagationUndoMatch = String(pathname || '')
    .match(/^\/api\/builder\/propagation-runs\/([^/]+)\/undo\/?$/);
  const propagationRunMatch = String(pathname || '')
    .match(/^\/api\/builder\/propagation-runs\/([^/]+)\/?$/);

  // GET /api/builder/propagation-runs/:runId — what an undo would touch NOW.
  //
  // The undo confirm is built from this rather than from remembered counts:
  // retention pruning deletes old restore points, so months after a push the
  // honest statement is "N pages still have restore points", never the
  // original run size (unrecoverable once pruned). A confirm that promises
  // more than the data can deliver is the PR #21 failure with a dialog on it.
  //
  // Also answers "was this run already undone?" — the undo stamps its revert
  // revisions with a derived run id (undoRunIdFor), so one row under that id
  // means yes, and the button can say so instead of silently replaying old
  // snapshots over newer work.
  if (propagationRunMatch && requestMethod === 'GET') {
    const runId = decodeURIComponent(propagationRunMatch[1] || '').trim();
    if (!runId) return sendErr(res, 400, 'propagation run id is required', { code: 'VALIDATION_ERROR' }), true;

    const runResult = await listRunRevisions(runId, scope);
    if (!runResult.ok) {
      return sendErr(res, runResult.status || 500, runResult.error || 'Could not load that update', {
        code: runResult.code || null,
      }), true;
    }
    const pages = (Array.isArray(runResult.data) ? runResult.data : []).map((entry) => ({
      pageId: entry.pageId,
      name: entry.name,
      createdAt: entry.createdAt,
    }));

    const undoneResult = await listRunRevisions(undoRunIdFor(runId), scope);
    if (!undoneResult.ok) {
      return sendErr(res, undoneResult.status || 500, undoneResult.error || 'Could not load that update', {
        code: undoneResult.code || null,
      }), true;
    }
    const undone = (Array.isArray(undoneResult.data) ? undoneResult.data : []).length > 0;

    return sendOk(res, 200, { pages, undone }, { pages, undone }, { total: pages.length }), true;
  }

  // POST /api/builder/propagation-runs/:runId/undo
  //
  // Saving a shared section rewrites it on every page that uses it. Each of
  // those rewrites already banks a restore point; this puts them all back in
  // one action, because doing it by hand meant finding and restoring 46 pages
  // one at a time (2026-07-21, Marinoff) or 35 (2026-08-15, Delray).
  //
  // Restoring a run is just the single-page restore repeated, deliberately:
  // one code path, so "undo a push" and "undo a page" can never drift apart.
  // Each page banks its CURRENT state first, so the undo is itself undoable.
  if (propagationUndoMatch && requestMethod === 'POST') {
    const runId = decodeURIComponent(propagationUndoMatch[1] || '').trim();
    if (!runId) return sendErr(res, 400, 'propagation run id is required', { code: 'VALIDATION_ERROR' }), true;

    const runResult = await listRunRevisions(runId, scope);
    if (!runResult.ok) {
      return sendErr(res, runResult.status || 500, runResult.error || 'Could not load that update', {
        code: runResult.code || null,
      }), true;
    }
    const entries = Array.isArray(runResult.data) ? runResult.data : [];
    if (!entries.length) {
      return sendErr(res, 404, 'That update has no restore points left to undo.', { code: 'NOT_FOUND' }), true;
    }

    // Sequential, not Promise.all. A run can span 46 pages and each restore is
    // a full layout write; firing them all at once is how the 2026-07-22
    // propagation got itself killed partway down the list.
    const restored = [];
    const failed = [];
    for (const entry of entries) {
      const revisionResult = await getPageRevision(entry.id, scope);
      if (!revisionResult.ok) {
        failed.push({ pageId: entry.pageId, name: entry.name, error: 'restore point could not be read' });
        continue;
      }
      const revision = revisionResult.data;
      const result = await updatePage(
        entry.pageId,
        {
          layoutSections: revision.layoutSections,
          ...(revision.pageBackground ? { pageBackground: revision.pageBackground } : {}),
          ...(revision.theme ? { theme: revision.theme } : {}),
        },
        scope,
        // The revert revisions carry their OWN (derived) run id, so an undo
        // that dies partway is itself a grouped, resumable event — and its
        // existence is how the GET above reports "already undone".
        { reason: 'revert', actor: actorFrom(req), propagationRunId: undoRunIdFor(runId) }
      );
      if (result.ok) restored.push({ pageId: entry.pageId, name: entry.name });
      else failed.push({ pageId: entry.pageId, name: entry.name, error: result.error || 'save failed' });
    }

    // NAMES the pages that did not make it. A partial run that reports success
    // is the exact failure of PR #21, where a propagation died at 30 of 50
    // pages and said nothing at all -- and the operator spent a day on
    // "the Footer will not save".
    return sendOk(
      res,
      200,
      { restored, failed },
      { restored, failed },
      { total: entries.length, restoredCount: restored.length, failedCount: failed.length }
    ), true;
  }

  // GET /api/builder/landing-pages/:id/revisions — history for one page
  if (pageRevisionsMatch && requestMethod === 'GET') {
    const pageId = decodeURIComponent(pageRevisionsMatch[1] || '').trim();
    if (!pageId) return sendErr(res, 400, 'page id is required', { code: 'VALIDATION_ERROR' }), true;

    const result = await listPageRevisions(pageId, scope);
    if (!result.ok) {
      return sendErr(res, result.status || 500, result.error || 'Could not load page history', {
        code: result.code || null,
      }), true;
    }
    const revisions = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, revisions, { revisions }, { total: revisions.length }), true;
  }

  // POST /api/builder/landing-pages/:id/revisions/:revisionId/restore
  //
  // Restoring is itself a layout-changing save, so updatePage banks the
  // pre-restore state as a new revision first. Undoing an undo is therefore
  // just another restore -- there is no dead end.
  if (pageRevisionRestoreMatch && requestMethod === 'POST') {
    const pageId = decodeURIComponent(pageRevisionRestoreMatch[1] || '').trim();
    const revisionId = decodeURIComponent(pageRevisionRestoreMatch[2] || '').trim();
    if (!pageId || !revisionId) {
      return sendErr(res, 400, 'page id and revision id are required', { code: 'VALIDATION_ERROR' }), true;
    }

    const revisionResult = await getPageRevision(revisionId, scope);
    if (!revisionResult.ok) {
      return sendErr(res, revisionResult.status || 404, revisionResult.error || 'Revision not found', {
        code: revisionResult.status === 404 ? 'NOT_FOUND' : null,
      }), true;
    }
    const revision = revisionResult.data;
    if (String(revision.pageId) !== String(Number(pageId) || 0)) {
      return sendErr(res, 400, 'That revision belongs to a different page', { code: 'VALIDATION_ERROR' }), true;
    }

    // Layout only. Slug, title and visibility are deliberately left alone: the
    // operator is undoing a layout mistake, not rewinding the page's identity
    // and unpublishing it as a side effect.
    const restored = await updatePage(
      pageId,
      {
        layoutSections: revision.layoutSections,
        ...(revision.pageBackground ? { pageBackground: revision.pageBackground } : {}),
        ...(revision.theme ? { theme: revision.theme } : {}),
      },
      scope,
      { reason: 'revert' }
    );
    if (!restored.ok) {
      return sendErr(res, restored.status || 500, restored.error || 'Could not restore that version'), true;
    }
    return sendOk(res, 200, restored.data, { page: restored.data, restoredFrom: revision.createdAt }), true;
  }

  if (landingPageSubmitMatch && requestMethod === 'POST') {
    const landingPageId = decodeURIComponent(landingPageSubmitMatch[1] || '').trim();
    if (!landingPageId) return sendErr(res, 400, 'landing page id is required', { code: 'VALIDATION_ERROR' }), true;

    const landingPageRes = await getPage(landingPageId, scope);
    if (!landingPageRes.ok) return sendErr(res, landingPageRes.status || 404, landingPageRes.error || 'Landing page not found'), true;
    const landingPage = landingPageRes.data;

    const formsRes = await listForms(scope);
    if (!formsRes.ok) return sendErr(res, formsRes.status || 500, `Could not read this landing page's form: the database refused the read (${formsRes.error})`), true;
    const forms = formsRes.data;
    const form = forms.find((item) => String(item?.id || '').trim() === String(landingPage?.formId || '').trim());
    if (!form) return sendErr(res, 400, 'Landing page form is not configured', { code: 'VALIDATION_ERROR' }), true;
    const contactType = String(form.contactType || '').trim();
    if (!contactType) return sendErr(res, 400, 'Saved form contactType is required', { code: 'VALIDATION_ERROR' }), true;

    const body = await parseJsonBody(req);
    const rawFields = body && typeof body.fields === 'object' && body.fields ? body.fields : {};
    const fieldMap = {};
    Object.keys(rawFields).forEach((key) => {
      fieldMap[String(key || '').trim()] = String(rawFields[key] || '').trim();
    });

    const contactPayload = {
      contactType,
      firstName: fieldMap.first_name || '',
      lastName: fieldMap.last_name || '',
      email: fieldMap.email || '',
      phone: fieldMap.phone || '',
      city: fieldMap.city || '',
      company: fieldMap.company || '',
      country: fieldMap.country || '',
      source: `landing_page:${landingPageId}`,
      customFields: {},
    };

    Object.entries(fieldMap).forEach(([key, value]) => {
      if (!value) return;
      if (['first_name', 'last_name', 'email', 'phone', 'city', 'company', 'country'].includes(key)) return;
      contactPayload.customFields[key] = value;
    });

    let result;
    if (contactPayload.email) {
      const existingRes = await listContacts({ contactType, limit: 5000 }, scope);
      if (!existingRes.ok) return sendErr(res, existingRes.status || 500, existingRes.error || 'Could not load contacts'), true;
      const existing = (Array.isArray(existingRes.data) ? existingRes.data : [])
        .find((row) => String(row?.email || '').trim().toLowerCase() === contactPayload.email.toLowerCase());
      if (existing) {
        result = await updateContact(existing.id, contactPayload, scope);
      } else {
        result = await createContact({
          id: nextId('contact'),
          ...contactPayload,
        }, scope);
      }
    } else {
      result = await createContact({
        id: nextId('contact'),
        ...contactPayload,
      }, scope);
    }

    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not save contact'), true;
    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    return sendOk(res, 200, rowToContact(row), { contact: rowToContact(row) }), true;
  }

  if (landingPageIdMatch && requestMethod === 'PATCH') {
    const landingPageId = decodeURIComponent(landingPageIdMatch[1] || '').trim();
    if (!landingPageId) return sendErr(res, 400, 'landing page id is required', { code: 'VALIDATION_ERROR' }), true;

    const body = await parseJsonBody(req);
    const built = buildLandingPagePatch(body);
    if (built.error) return sendErr(res, 400, built.error, { code: 'VALIDATION_ERROR' }), true;
    if (!Object.keys(built.patch).length) {
      return sendErr(res, 400, 'No fields to update', { code: 'VALIDATION_ERROR' }), true;
    }

    // The editor sends the updated_at it last saw. Absent (scripts, older
    // clients, the propagation path) means no opinion and the save proceeds.
    const expectedUpdatedAt = String(body?.expectedUpdatedAt || body?.expected_updated_at || '').trim();

    const result = await updatePage(landingPageId, built.patch, scope, {
      expectedUpdatedAt,
      actor: actorFrom(req),
    });
    if (!result.ok) {
      // A stale-editor refusal carries the live updated_at back, so the UI can
      // say how long ago the other save landed and offer to overwrite THAT
      // version rather than blindly re-sending. sendErr cannot carry a payload
      // beyond the message, so this one writes the envelope itself.
      if (result.status === 409 && result.code === 'STALE_EDITOR') {
        return sendJson(res, 409, {
          ok: false,
          error: { message: result.error, code: 'STALE_EDITOR' },
          conflict: result.conflict || {},
        }), true;
      }
      return sendErr(
        res,
        result.status || 500,
        result.error || 'Could not update page',
        { code: result.status === 404 ? 'NOT_FOUND' : null }
      ), true;
    }
    return sendOk(res, 200, result.data, { page: result.data }), true;
  }

  if (landingPageIdMatch && requestMethod === 'DELETE') {
    const landingPageId = decodeURIComponent(landingPageIdMatch[1] || '').trim();
    if (!landingPageId) return sendErr(res, 400, 'landing page id is required', { code: 'VALIDATION_ERROR' }), true;

    const result = await deletePage(landingPageId, scope);
    if (!result.ok) {
      return sendErr(
        res,
        result.status || 500,
        result.error || 'Could not delete page',
        { code: result.status === 404 ? 'NOT_FOUND' : null }
      ), true;
    }
    return sendOk(res, 200, result.data, { page: result.data }), true;
  }

  // GET /api/builder/page-snapshots — list snapshots (summary, no page data)
  if (pathname === '/api/builder/page-snapshots' && requestMethod === 'GET') {
    const result = await listPageSnapshots(scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load snapshots'), true;
    const snapshots = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, snapshots, { snapshots }, { total: snapshots.length }), true;
  }

  // POST /api/builder/page-snapshots — snapshot all current pages
  if (pathname === '/api/builder/page-snapshots' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const label = String(body.label || '').trim();

    const pagesResult = await listPages(5000, scope);
    if (!pagesResult.ok) return sendErr(res, pagesResult.status || 500, pagesResult.error || 'Could not load pages'), true;
    const pages = Array.isArray(pagesResult.data) ? pagesResult.data : [];

    const result = await createPageSnapshot({ label, pages }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create snapshot'), true;
    return sendOk(res, 201, result.data, { snapshot: result.data }), true;
  }

  const pageSnapshotIdMatch = pathname.match(/^\/api\/builder\/page-snapshots\/([^/]+)$/);
  const pageSnapshotRestoreMatch = pathname.match(/^\/api\/builder\/page-snapshots\/([^/]+)\/restore$/);

  // POST /api/builder/page-snapshots/:id/restore — restore all pages from a snapshot
  if (pageSnapshotRestoreMatch && requestMethod === 'POST') {
    const snapId = decodeURIComponent(pageSnapshotRestoreMatch[1] || '').trim();
    if (!snapId) return sendErr(res, 400, 'snapshot id is required', { code: 'VALIDATION_ERROR' }), true;

    const snapResult = await getPageSnapshot(snapId, scope);
    if (!snapResult.ok) return sendErr(res, snapResult.status || 404, snapResult.error || 'Snapshot not found'), true;
    const snapshotPages = Array.isArray(snapResult.data.pages) ? snapResult.data.pages : [];

    const outcome = await restorePagesFromSnapshot(snapshotPages, (pageId, snapPage) => updatePage(pageId, snapPage, scope));
    const { restored, failed, results, message } = outcome;
    if (!outcome.ok) {
      // sendErr cannot carry the per-page list the editor shows, so the
      // envelope is written here.
      return sendJson(res, outcome.status, {
        ok: false,
        error: { message, code: 'RESTORE_FAILED' },
        restored, failed, results,
      }), true;
    }
    return sendOk(res, 200, { restored, failed, results, message }, { restored, failed, results, message }), true;
  }

  // GET /api/builder/page-snapshots/:id — get full snapshot including pages data
  if (pageSnapshotIdMatch && requestMethod === 'GET') {
    const snapId = decodeURIComponent(pageSnapshotIdMatch[1] || '').trim();
    if (!snapId) return sendErr(res, 400, 'snapshot id is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await getPageSnapshot(snapId, scope);
    if (!result.ok) return sendErr(res, result.status || 404, result.error || 'Snapshot not found'), true;
    return sendOk(res, 200, result.data, { snapshot: result.data }), true;
  }

  // DELETE /api/builder/page-snapshots/:id — delete a snapshot
  if (pageSnapshotIdMatch && requestMethod === 'DELETE') {
    const snapId = decodeURIComponent(pageSnapshotIdMatch[1] || '').trim();
    if (!snapId) return sendErr(res, 400, 'snapshot id is required', { code: 'VALIDATION_ERROR' }), true;

    const result = await deletePageSnapshot(snapId, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete snapshot'), true;
    return sendOk(res, 200, result.data, { snapshot: result.data }), true;
  }

  if (pageTemplateIdMatch && requestMethod === 'PATCH') {
    const pageTemplateId = decodeURIComponent(pageTemplateIdMatch[1] || '').trim();
    if (!pageTemplateId) return sendErr(res, 400, 'page template id is required', { code: 'VALIDATION_ERROR' }), true;

    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();

    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;

    const input = buildPageTemplatePatch(body, name);
    const result = await updatePageTemplate(pageTemplateId, input, scope);
    if (!result.ok) {
      return sendErr(
        res,
        result.status || 500,
        result.error || 'Could not update page template',
        { code: result.status === 404 ? 'NOT_FOUND' : null }
      ), true;
    }
    return sendOk(res, 200, result.data, { pageTemplate: result.data }), true;
  }

  if (pageTemplateIdMatch && requestMethod === 'DELETE') {
    const pageTemplateId = decodeURIComponent(pageTemplateIdMatch[1] || '').trim();
    if (!pageTemplateId) return sendErr(res, 400, 'page template id is required', { code: 'VALIDATION_ERROR' }), true;

    const result = await deletePageTemplate(pageTemplateId, scope);
    if (!result.ok) {
      return sendErr(
        res,
        result.status || 500,
        result.error || 'Could not delete page template',
        { code: result.status === 404 ? 'NOT_FOUND' : null }
      ), true;
    }
    return sendOk(res, 200, result.data, { pageTemplate: result.data }), true;
  }

  if (pathname === '/api/builder/training/acquire' && requestMethod === 'POST') {
    // Starts maintenance scripts on this server: platform owners and admins only, one run at a time.
    if (!isPlatformAdmin(req)) {
      return sendErr(res, 403, 'Only a StarCaster owner or admin can start training acquire', { code: 'FORBIDDEN' }), true;
    }
    if (trainingAcquireRunning) {
      return sendErr(res, 409, 'Training acquire is already running', { code: 'ALREADY_RUNNING' }), true;
    }
    if (checkEndpointLimit(req, res, 'builder.trainingAcquire')) return true;
    trainingAcquireRunning = true;
    // Run the extraction and acquire scripts in the background
    exec('npm run sync:dev-logs && npm run import:training-context:apply', { timeout: 15 * 60 * 1000 }, (error, stdout, stderr) => {
      trainingAcquireRunning = false;
      if (error) {
        console.error(`[Training Acquire] Error: ${error.message}`);
        return;
      }
      if (stderr) {
        console.error(`[Training Acquire] Stderr: ${stderr}`);
      }
      console.log(`[Training Acquire] Completed:\n${stdout}`);
    });
    
    // Return 202 Accepted immediately so the UI doesn't hang
    return sendOk(res, 202, { message: 'Training acquire initiated in background.' }), true;
  }

  const pollSubmitMatch = String(pathname || '').match(/^\/api\/builder\/modules\/([^/]+)\/poll-submit\/?$/);
  if (pollSubmitMatch && requestMethod === 'POST') {
    const pollId = decodeURIComponent(pollSubmitMatch[1] || '').trim();
    if (!pollId) return sendErr(res, 400, 'poll id is required', { code: 'VALIDATION_ERROR' }), true;

    const body = await parseJsonBody(req);
    const vote = String(body.vote || '').trim();
    if (!vote) return sendErr(res, 400, 'vote is required', { code: 'VALIDATION_ERROR' }), true;

    try {
      const submission = await savePollSubmission(pollId, vote);
      return sendOk(res, 201, submission, { submission }), true;
    } catch (err) {
      return sendErr(res, 500, err.message || 'Could not save poll submission'), true;
    }
  }

  const pollResultsMatch = String(pathname || '').match(/^\/api\/builder\/modules\/([^/]+)\/poll-results\/?$/);
  if (pollResultsMatch && requestMethod === 'GET') {
    const pollId = decodeURIComponent(pollResultsMatch[1] || '').trim();
    if (!pollId) return sendErr(res, 400, 'poll id is required', { code: 'VALIDATION_ERROR' }), true;

    try {
      const results = await getPollResults(pollId);
      
      // Calculate aggregate results
      const aggregates = {};
      let totalVotes = 0;
      for (const row of results) {
        const vote = row.vote;
        aggregates[vote] = (aggregates[vote] || 0) + 1;
        totalVotes++;
      }
      
      const summary = Object.keys(aggregates).map(option => ({
        option,
        count: aggregates[option],
        percentage: totalVotes > 0 ? Math.round((aggregates[option] / totalVotes) * 100) : 0
      })).sort((a, b) => b.count - a.count);

      return sendOk(res, 200, summary, { total: totalVotes, results: summary }), true;
    } catch (err) {
      return sendErr(res, 500, err.message || 'Could not fetch poll results'), true;
    }
  }

  if (pathname === '/api/builder/layout/normalize' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const document = normalizeBuilderDocument({
      pageBackground: body?.pageBackground || body?.page_background,
      theme: body?.theme,
      sections: body?.layoutSections || body?.layout_sections || body?.sections,
    });
    return sendOk(res, 200, document, {
      document: serializeBuilderDocument(document),
    }), true;
  }

  if (pathname === '/api/builder/saved-sections' && requestMethod === 'GET') {
    const result = await listSavedSections(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load saved sections'), true;
    const savedSections = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, savedSections, { savedSections }, { total: savedSections.length }), true;
  }

  if (pathname === '/api/builder/saved-sections' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createSavedSection({ name, section: body.section, isPrivate: body.isPrivate ?? body.is_private }, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create saved section'), true;
    return sendOk(res, 201, result.data, { savedSection: result.data }), true;
  }

  const savedSectionMatch = pathname.match(/^\/api\/builder\/saved-sections\/([^/]+)$/);
  if (savedSectionMatch && requestMethod === 'PATCH') {
    const body = await parseJsonBody(req);
    // Read BEFORE the patch overwrites it — this is the "before" a following
    // page's drift is measured against, not the new content about to land.
    // Best-effort: a missing/unreadable previous row just disables the drift
    // check for this push (propagateCanonicalSection fails open on it), it
    // must never block the save itself.
    const beforeResult = await getSavedSection(savedSectionMatch[1], scope).catch(() => null);
    const previousSection = beforeResult && beforeResult.ok ? beforeResult.data.section : null;

    const result = await updateSavedSection(savedSectionMatch[1], {
      name: body.name,
      section: body.section,
      isPrivate: body.isPrivate ?? body.is_private,
    }, scope, {
      // The date the editor loaded. Checked BEFORE anything is written or
      // propagated; the editor's "overwrite" re-sends the live date instead.
      expectedUpdatedAt: String(body.expectedUpdatedAt || body.expected_updated_at || '').trim(),
    });
    if (!result.ok) {
      if (result.status === 409 && result.code === 'STALE_EDITOR') {
        return sendJson(res, 409, {
          ok: false,
          error: { message: result.error, code: 'STALE_EDITOR' },
          conflict: result.conflict || {},
        }), true;
      }
      return sendErr(res, result.status || 500, result.error || 'Could not update saved section'), true;
    }
    // Awaited, not fire-and-forget: serverless freezes the function once the
    // response is sent, which would cut propagation off partway down the pages.
    const propagation = await propagateCanonicalSection(
      savedSectionMatch[1],
      result.data.section,
      scope,
      { actor: actorFrom(req), previousSection, overwriteDrifted: body.overwriteDrifted === true },
    );
    return sendOk(res, 200, result.data, { savedSection: result.data }, { propagation }), true;
  }
  if (savedSectionMatch && requestMethod === 'DELETE') {
    const result = await deleteSavedSection(savedSectionMatch[1], scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete saved section'), true;
    return sendOk(res, 200, result.data, { savedSection: result.data }), true;
  }

  // POST /api/builder/saved-sections/:id/force-propagate — the explicit
  // opt-in to overwrite pages a normal push skipped for having local changes.
  // Re-reads the section's CURRENT (already-saved) content and re-runs the
  // push with the drift check off, rather than asking the client to resend
  // the whole section body a second time.
  //
  // The body names the pages: `{ pageIds: [...] }` — exactly the ones the
  // push reported as skipped. Required, not optional: without it this route
  // rewrote EVERY follower to overwrite two drifted copies (review finding,
  // 2026-08-20), and drift cannot be recomputed here because the master has
  // already been saved. The tally rides `meta.propagation`, same as the
  // ordinary save route — clients read it from there.
  const forcePropagateMatch = pathname.match(/^\/api\/builder\/saved-sections\/([^/]+)\/force-propagate$/);
  if (forcePropagateMatch && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const pageIds = Array.isArray(body.pageIds) ? body.pageIds.map((id) => String(id || '').trim()).filter(Boolean) : [];
    if (!pageIds.length) {
      return sendErr(res, 400, 'pageIds is required — name the pages to overwrite (the ones the push skipped).', { code: 'VALIDATION_ERROR' }), true;
    }
    const currentResult = await getSavedSection(forcePropagateMatch[1], scope);
    if (!currentResult.ok) {
      return sendErr(res, currentResult.status || 404, currentResult.error || 'Saved section not found'), true;
    }
    const propagation = await propagateCanonicalSection(
      forcePropagateMatch[1],
      currentResult.data.section,
      scope,
      { actor: actorFrom(req), overwriteDrifted: true, onlyPageIds: pageIds },
    );
    return sendOk(res, 200, {}, {}, { propagation }), true;
  }

  if (pathname === '/api/builder/products' && requestMethod === 'GET') {
    const result = await listProducts(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load products'), true;
    const products = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, products, { products }, { total: products.length }), true;
  }

  if (pathname === '/api/builder/products' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const result = await createProduct(body, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create product'), true;
    return sendOk(res, 201, result.data, { product: result.data }), true;
  }

  const productMatch = pathname.match(/^\/api\/builder\/products\/([^/]+)$/);
  if (productMatch && requestMethod === 'PATCH') {
    const body = await parseJsonBody(req);
    const result = await updateProduct(productMatch[1], body, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not update product'), true;
    return sendOk(res, 200, result.data, { product: result.data }), true;
  }
  if (productMatch && requestMethod === 'DELETE') {
    const result = await deleteProduct(productMatch[1], scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete product'), true;
    return sendOk(res, 200, result.data, { product: result.data }), true;
  }

  if (pathname === '/api/builder/game/events' && requestMethod === 'GET') {
    const result = await listLevelEvents(undefined, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not load game events'), true;
    const levelEvents = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, levelEvents, { levelEvents }, { total: levelEvents.length }), true;
  }

  if (pathname === '/api/builder/game/events' && requestMethod === 'POST') {
    const body = await parseJsonBody(req);
    const result = await createLevelEvent(body, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not create game event'), true;
    return sendOk(res, 201, result.data, { levelEvent: result.data }), true;
  }

  const gameEventMatch = pathname.match(/^\/api\/builder\/game\/events\/([^/]+)$/);
  if (gameEventMatch && requestMethod === 'PATCH') {
    const body = await parseJsonBody(req);
    const result = await updateLevelEvent(gameEventMatch[1], body, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not update game event'), true;
    return sendOk(res, 200, result.data, { levelEvent: result.data }), true;
  }
  if (gameEventMatch && requestMethod === 'DELETE') {
    const result = await deleteLevelEvent(gameEventMatch[1], scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error || 'Could not delete game event'), true;
    return sendOk(res, 200, result.data, { levelEvent: result.data }), true;
  }

  return false;
}

const manifest = {
  id: 'builder',
  label: 'Builder',
  prefixes: ['/api/builder', '/api/develop'],
};

// Both whitelists are exported for the same reason they are dangerous: a field
// missing from either one is dropped and the route still answers OK. The patch
// list loses it on an update; the create list loses it on the page's very
// first save, which reads as "the setting didn't take the first time".
module.exports = {
  handle,
  manifest,
  buildLandingPagePatch,
  buildPageTemplatePatch,
  buildLandingPageCreateInput,
  buildBulkCreatePageInput,
  // Exported for scripts/builder/bulkSetPageTemplate.test.js: the archive-first
  // rule is the only undo a bulk re-pour has, so it is tested directly rather
  // than inferred from a request that has to be stood up first.
  readBulkSetTemplateRequest,
  describeArchiveCheckFailure,
};
