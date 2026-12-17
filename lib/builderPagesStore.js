'use strict';

const { sbQuery, tableConfig } = require('./supabase');
const { scopedListQuery, scopedIdQuery, scopedInsertRow, scopedPatchRow } = require('./projectScope');
const { normalizePageSearchPriority } = require('./builder-client/page-search-priority');
const { sortPagesForAddressing, pickPageForAddress } = require('./publicSitePageAddress');
const { recordPageRevision, findSaveAuthor } = require('./builderPageRevisionsStore');
const {
  normalizeStarCasterTemplateKind,
  readLayoutSectionsFromRow,
  writeLayoutSectionsToRow,
} = require('./builder');
// Generated from lib/builder-client/builder-template-frame.ts by
// `npm run build:builder-template` (landmine 1). Required here so a BULK
// template change swaps exactly what the page editor swaps — the shared
// header/footer frame — by the same rules and against the same live masters.
// Two controls both called "change template" that did opposite things is the
// defect this import closes; see bulkSetPageTemplate below.
const { applyTemplateFrame, bodySectionsOf, frameSectionsOf } = require('./builder/template-frame');

function table() {
  return tableConfig().builderPages;
}

function safeText(value, max = 5000) {
  return String(value || '').trim().slice(0, max);
}

function normalizeContentOverrides(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try {
      return normalizeContentOverrides(JSON.parse(value));
    } catch (_) {
      return {};
    }
  }
  if (typeof value !== 'object' || Array.isArray(value)) return {};
  const next = {};
  Object.entries(value).forEach(([key, raw]) => {
    const cleanKey = safeText(key, 120);
    if (!cleanKey) return;
    next[cleanKey] = safeText(raw, 10000);
  });
  return next;
}

function normalizeTemplateKind(value) {
  return normalizeStarCasterTemplateKind(value);
}

function rowToPage(row) {
  if (!row) return null;
  const document = readLayoutSectionsFromRow(row);
  return {
    id: String(row.id ?? ''),
    name: safeText(row.name, 255),
    templateKind: normalizeTemplateKind(row.template_kind || row.templateKind),
    // Two different things that used to share one column: templateId is a
    // legacy layout NAME, pageTemplateId is which builder_page_templates row
    // this page came from. Absent column reads as empty, which means "no page
    // template" — a valid state, and what 93 of 156 pages are in.
    templateId: safeText(row.template_id, 120),
    pageTemplateId: safeText(row.page_template_id, 120),
    slug: safeText(row.slug, 160),
    isPublished: row.is_published == null ? true : row.is_published === true,
    isPrivate: row.is_private == null ? null : row.is_private === true,
    primaryColor: safeText(row.primary_color, 20),
    backgroundColor: safeText(row.background_color, 20),
    accentColor: safeText(row.accent_color, 20),
    formId: safeText(row.form_id, 120),
    leadMagnetId: safeText(row.lead_magnet_id, 120),
    headlineId: safeText(row.headline_id, 120),
    pitchId: safeText(row.pitch_id, 120),
    ctaId: safeText(row.cta_id, 120),
    websiteBannerImageId: safeText(row.website_banner_image_id, 120),
    backgroundImageId: safeText(row.background_image_id, 120),
    featureImageId: safeText(row.feature_image_id, 120),
    highlightImageId: safeText(row.highlight_image_id, 120),
    featureHeadlineId: safeText(row.feature_headline_id, 120),
    featureSubheadingId: safeText(row.feature_subheading_id, 120),
    featureTitle: safeText(row.feature_title, 500),
    featureCopy: safeText(row.feature_copy, 5000),
    highlightHeadlineId: safeText(row.highlight_headline_id, 120),
    highlightPitchId: safeText(row.highlight_pitch_id, 120),
    highlightTitle: safeText(row.highlight_title, 500),
    highlightCopy: safeText(row.highlight_copy, 5000),
    bodyHeadlineId: safeText(row.body_headline_id, 120),
    bodySubheadingId: safeText(row.body_subheading_id, 120),
    bodyPitchId: safeText(row.body_pitch_id, 120),
    logoWideId: safeText(row.logo_wide_id, 120),
    logoSquareId: safeText(row.logo_square_id, 120),
    themeId: safeText(row.theme_id, 120),
    // Absent column, NULL, '' and anything unrecognised all read as "normal",
    // which is what lets this ship without a backfill.
    searchPriority: normalizePageSearchPriority(row.search_priority),
    pageBackground: document.pageBackground,
    theme: document.theme,
    layoutSections: document.layoutSections,
    // Absent when every switch is off (SC-864), so existing pages read as before.
    ...(document.pageOptions ? { pageOptions: document.pageOptions } : {}),
    contentOverrides: normalizeContentOverrides(row.content_overrides),
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

function hasInputField(input, ...keys) {
  if (!input || typeof input !== 'object') return false;
  return keys.some((key) => Object.prototype.hasOwnProperty.call(input, key));
}

function inputToRow(input, { partial = false } = {}) {
  if (!input || typeof input !== 'object') return {};
  const row = {};

  const set = (condition, key, value) => {
    if (!partial || condition) row[key] = value;
  };

  const hasTemplateKind = hasInputField(input, 'templateKind', 'template_kind');
  const hasTemplateId = hasInputField(input, 'templateId', 'template_id');
  const hasPageTemplateId = hasInputField(input, 'pageTemplateId', 'page_template_id');
  const hasThemeId = hasInputField(input, 'themeId', 'theme_id');
  const hasSearchPriority = hasInputField(input, 'searchPriority', 'search_priority');
  const hasLayout = hasInputField(
    input,
    'layoutSections',
    'layout_sections',
    'pageBackground',
    'page_background',
    'theme',
    'pageOptions',
    'page_options',
  );
  const hasContentOverrides = hasInputField(input, 'contentOverrides', 'content_overrides');

  set(hasTemplateKind, 'template_kind', normalizeTemplateKind(input?.templateKind || input?.template_kind));
  set(hasTemplateId, 'template_id', safeText(input?.templateId, 120));
  // Empty is a real value here — "this page has no page template" — so it is
  // written as NULL rather than being skipped, which is how a template gets
  // unset deliberately.
  set(
    hasPageTemplateId,
    'page_template_id',
    safeText(input?.pageTemplateId ?? input?.page_template_id, 120) || null,
  );
  set(hasInputField(input, 'primaryColor', 'primary_color'), 'primary_color', safeText(input?.primaryColor, 20));
  set(hasInputField(input, 'backgroundColor', 'background_color'), 'background_color', safeText(input?.backgroundColor, 20));
  set(hasInputField(input, 'accentColor', 'accent_color'), 'accent_color', safeText(input?.accentColor, 20));
  set(hasInputField(input, 'formId', 'form_id'), 'form_id', safeText(input?.formId, 120));
  set(hasInputField(input, 'leadMagnetId', 'lead_magnet_id'), 'lead_magnet_id', safeText(input?.leadMagnetId, 120));
  set(hasInputField(input, 'headlineId', 'headline_id'), 'headline_id', safeText(input?.headlineId, 120));
  set(hasInputField(input, 'pitchId', 'pitch_id'), 'pitch_id', safeText(input?.pitchId, 120));
  set(hasInputField(input, 'ctaId', 'cta_id'), 'cta_id', safeText(input?.ctaId, 120));
  set(
    hasInputField(input, 'websiteBannerImageId', 'website_banner_image_id'),
    'website_banner_image_id',
    safeText(input?.websiteBannerImageId, 120),
  );
  set(
    hasInputField(input, 'backgroundImageId', 'background_image_id'),
    'background_image_id',
    safeText(input?.backgroundImageId, 120),
  );
  set(
    hasInputField(input, 'featureImageId', 'feature_image_id'),
    'feature_image_id',
    safeText(input?.featureImageId, 120),
  );
  set(
    hasInputField(input, 'highlightImageId', 'highlight_image_id'),
    'highlight_image_id',
    safeText(input?.highlightImageId, 120),
  );
  set(
    hasInputField(input, 'featureHeadlineId', 'feature_headline_id'),
    'feature_headline_id',
    safeText(input?.featureHeadlineId, 120),
  );
  set(
    hasInputField(input, 'featureSubheadingId', 'feature_subheading_id'),
    'feature_subheading_id',
    safeText(input?.featureSubheadingId, 120),
  );
  set(hasInputField(input, 'featureTitle', 'feature_title'), 'feature_title', safeText(input?.featureTitle, 500));
  set(hasInputField(input, 'featureCopy', 'feature_copy'), 'feature_copy', safeText(input?.featureCopy, 5000));
  set(
    hasInputField(input, 'highlightHeadlineId', 'highlight_headline_id'),
    'highlight_headline_id',
    safeText(input?.highlightHeadlineId, 120),
  );
  set(
    hasInputField(input, 'highlightPitchId', 'highlight_pitch_id'),
    'highlight_pitch_id',
    safeText(input?.highlightPitchId, 120),
  );
  set(hasInputField(input, 'highlightTitle', 'highlight_title'), 'highlight_title', safeText(input?.highlightTitle, 500));
  set(hasInputField(input, 'highlightCopy', 'highlight_copy'), 'highlight_copy', safeText(input?.highlightCopy, 5000));
  set(
    hasInputField(input, 'bodyHeadlineId', 'body_headline_id'),
    'body_headline_id',
    safeText(input?.bodyHeadlineId, 120),
  );
  set(
    hasInputField(input, 'bodySubheadingId', 'body_subheading_id'),
    'body_subheading_id',
    safeText(input?.bodySubheadingId, 120),
  );
  set(hasInputField(input, 'bodyPitchId', 'body_pitch_id'), 'body_pitch_id', safeText(input?.bodyPitchId, 120));
  set(hasInputField(input, 'logoWideId', 'logo_wide_id'), 'logo_wide_id', safeText(input?.logoWideId, 120));
  set(hasInputField(input, 'logoSquareId', 'logo_square_id'), 'logo_square_id', safeText(input?.logoSquareId, 120));
  set(hasThemeId, 'theme_id', safeText(input?.themeId, 120) || null);
  set(
    hasSearchPriority,
    'search_priority',
    normalizePageSearchPriority(input?.searchPriority ?? input?.search_priority)
  );

  if (!partial || hasLayout) {
    row.layout_sections = writeLayoutSectionsToRow({
      pageBackground: input?.pageBackground || input?.page_background,
      theme: input?.theme,
      layoutSections: input?.layoutSections || input?.layout_sections,
      pageOptions: input?.pageOptions ?? input?.page_options,
    });
  }

  if (!partial || hasContentOverrides) {
    row.content_overrides = normalizeContentOverrides(input?.contentOverrides);
  }

  if (input?.name !== undefined) row.name = safeText(input.name, 255);
  if (input?.slug !== undefined) row.slug = safeText(input.slug, 160);
  if (input?.isPublished !== undefined || input?.is_published !== undefined) {
    row.is_published = (input?.isPublished ?? input?.is_published) === true;
  }
  if (input?.isPrivate !== undefined || input?.is_private !== undefined) {
    row.is_private = (input?.isPrivate ?? input?.is_private) === true;
  }

  return row;
}

// A duplicate slug names the slug column too, so it used to satisfy the
// missing-column test below and get "retried" without the slug — writing a NULL
// slug instead of failing. A NULL slug reads as the empty slug, which outranks
// `home` when the public site picks the root page, so on 2026-08-15 a bulk run
// whose "Home" item collided with the real home page silently took over
// delraytennis.starcaster.pro. A constraint violation is never a schema gap.
function isConstraintViolation(message) {
  return message.includes('duplicate key')
    || message.includes('unique constraint')
    || message.includes('already exists')
    || message.includes('23505');
}

function shouldRetryWithoutPublishColumns(result) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  if (isConstraintViolation(message)) return false;
  return message.includes('slug') || message.includes('is_published');
}

function stripPublishColumns(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.slug;
  delete next.is_published;
  return next;
}

// Page addresses are unique per project. Say which one clashed, so a bulk run
// reports "court-fees is already taken" rather than a raw Postgres string.
function describeSlugConflict(result, row) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  if (!isConstraintViolation(message) || !message.includes('slug')) return result;
  const slug = safeText(row?.slug, 160);
  return {
    ok: false,
    status: 409,
    error: slug
      ? `A page with the address "${slug}" already exists in this project.`
      : 'A page with that address already exists in this project.',
    code: 'slug_taken',
  };
}

function shouldRetryWithoutPrivateColumn(result) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  return message.includes('is_private');
}

function stripPrivateColumn(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.is_private;
  return next;
}

function shouldRetryWithoutModularColumns(result) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  return message.includes('layout_sections') || message.includes('template_kind');
}

function stripModularColumns(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.template_kind;
  delete next.layout_sections;
  return next;
}

function shouldRetryWithoutThemeIdColumn(result) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  return message.includes('theme_id');
}

function stripThemeIdColumn(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.theme_id;
  return next;
}

// docs/SQL/builder_landing_page_page_template_id.sql not applied yet: drop the
// column and save everything else rather than failing the whole page save over
// which template it was built from. Same shape as theme_id above.
function shouldRetryWithoutPageTemplateIdColumn(result) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  return message.includes('page_template_id');
}

function stripPageTemplateIdColumn(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.page_template_id;
  return next;
}

// This fallback drops the operator's chosen template and then reports SUCCESS,
// which is indistinguishable from the save working. It is the right trade --
// better to keep the rest of the page than to fail the whole write over one
// column -- but it must never be silent, or a deployment missing the migration
// looks exactly like the create-path whitelist bug it was mistaken for on
// 2026-09-03 (task 86bbujvq8). Says so once per write that actually retries.
function warnPageTemplateIdColumnMissing(where, result) {
  console.warn(
    `[builderPagesStore] ${where}: page_template_id column rejected by the database, ` +
    'so this page was saved WITHOUT its page template. Apply ' +
    'docs/SQL/builder_landing_page_page_template_id.sql. Database said: ' +
    safeText(result?.error || result?.message || '(no message)', 300)
  );
}

function shouldRetryWithoutSearchPriorityColumn(result) {
  const message = safeText(result?.error || result?.message || '', 1000).toLowerCase();
  return message.includes('search_priority');
}

function stripSearchPriorityColumn(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.search_priority;
  return next;
}

function requiresModularColumns(input) {
  const kind = normalizeTemplateKind(input?.templateKind || input?.template_kind);
  const hasSections = input?.layoutSections !== undefined
    || input?.layout_sections !== undefined
    || input?.pageBackground !== undefined;
  return kind === 'modular' || hasSections;
}

async function listPages(limit = 1000, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 1000, 5000));
  const query = await scopedListQuery(
    table(),
    `select=*&order=updated_at.desc,created_at.desc&limit=${safeLimit}`,
    scope
  );
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  return {
    ok: true,
    status: 200,
    data: Array.isArray(res.data) ? res.data.map(rowToPage) : [],
  };
}

async function getPage(id, scope = null) {
  const pageId = Number(id || 0) || 0;
  if (!pageId) return { ok: false, status: 400, error: 'id is required' };
  const query = await scopedIdQuery(table(), `select=*&id=eq.${pageId}&limit=1`, scope);

  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query,
  });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return { ok: false, status: 404, error: 'Page not found' };
  return {
    ok: true,
    status: 200,
    data: rowToPage(row),
  };
}

async function createPage(input, scope = null) {
  const row = await scopedInsertRow(table(), inputToRow(input), scope);
  let res = await sbQuery({
    method: 'POST',
    table: table(),
    query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [row],
  });
  if (!res.ok && shouldRetryWithoutPublishColumns(res)) {
    res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [stripPublishColumns(row)],
    });
  }
  if (!res.ok && shouldRetryWithoutModularColumns(res)) {
    if (requiresModularColumns(input)) {
      return {
        ok: false,
        status: 500,
        error: 'Modular pages require the template_kind and layout_sections columns. Run docs/builder_landing_page_modular_migration.sql in Supabase.',
      };
    }
    res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [stripModularColumns(stripPublishColumns(row))],
    });
  }
  if (!res.ok && shouldRetryWithoutThemeIdColumn(res)) {
    res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [stripThemeIdColumn(row)],
    });
  }
  if (!res.ok && shouldRetryWithoutPageTemplateIdColumn(res)) {
    warnPageTemplateIdColumnMissing('createPage', res);
    res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [stripPageTemplateIdColumn(row)],
    });
  }
  // See updatePage: the ranking hint never blocks creating a page.
  if (!res.ok && shouldRetryWithoutSearchPriorityColumn(res)) {
    res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [stripSearchPriorityColumn(row)],
    });
  }
  if (!res.ok && shouldRetryWithoutPrivateColumn(res)) {
    res = await sbQuery({
      method: 'POST',
      table: table(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [stripPrivateColumn(row)],
    });
  }
  if (!res.ok) return describeSlugConflict(res, row);
  const created = Array.isArray(res.data) ? res.data[0] : res.data;
  const page = rowToPage(created);
  await syncContentItemForPage(page, scope);
  return {
    ok: true,
    status: 201,
    data: page,
  };
}

/**
 * Does this save touch the layout? Metadata-only saves (rename, visibility,
 * search priority) are not worth a revision and must not pay for the extra
 * read below.
 */
function touchesLayout(input) {
  // pageOptions (Back to top, SC-864) is stored inside the layout column, so a
  // save naming only it must still rewrite that column — merged with the
  // previous sections by mergeLayoutColumnFromPrevious. Without this, PATCH
  // { pageOptions } wrote nothing and still answered 200.
  return hasInputField(input, 'layoutSections', 'layout_sections', 'pageOptions', 'page_options');
}

/**
 * Has the live page moved on since the editor last saw it?
 *
 * `expected` is the updated_at the caller believes it is editing; `live` is
 * what the row actually holds now. Newer live value means somebody else saved
 * in between, and writing would destroy their work unseen -- which is exactly
 * what happened to the Delray home page on 2026-08-15 (an entire section lost,
 * no warning shown, recoverable only through the revision history).
 *
 * This FAILS OPEN on purpose. A missing, blank, or unparseable timestamp on
 * either side means "cannot tell", and the save proceeds. The guard exists to
 * catch a specific, provable collision; it must never become a way for the
 * Builder to stop accepting saves. Every caller that does not send an expected
 * value -- propagation, scripts, older clients -- is unaffected.
 */
function isStaleEdit(expected, live) {
  const claimed = String(expected || '').trim();
  const current = String(live || '').trim();
  if (!claimed || !current) return false;
  // Postgres keeps microseconds and Date.parse truncates to milliseconds, so
  // compare the raw strings first: an untouched page round-trips byte for byte.
  if (claimed === current) return false;
  const claimedAt = Date.parse(claimed);
  const currentAt = Date.parse(current);
  if (!Number.isFinite(claimedAt) || !Number.isFinite(currentAt)) return false;
  return currentAt > claimedAt;
}

/**
 * `layout_sections` is ONE column holding THREE things: the sections, the page
 * background, and the page theme. inputToRow rebuilds that whole column from
 * the patch whenever the patch names any one of them -- so a patch naming only
 * `layoutSections` writes `theme: undefined` and `pageBackground: undefined`,
 * and the serializer fills each with its default. The save reports success and
 * the other two are gone.
 *
 * That is exactly what the page editor's Save Page does. Measured 2026-09-14
 * (task 86bc0d1fg): its PATCH to /api/builder/landing-pages/<id> carries
 * `layoutSections` and 31 other fields, and NEITHER `theme` NOR
 * `pageBackground` -- so pressing Save Page with nothing changed reset the
 * page's heading sizes, line heights and heading weights to the defaults, with
 * no message. 183 stored pages carry a theme of their own.
 *
 * So: a patch that touches the layout column carries forward whatever it did
 * not name. A patch that DOES name theme or pageBackground -- including one
 * naming it as `{}`, which is how a page is deliberately reset to the
 * defaults -- is left alone, because hasInputField asks whether the key is
 * present, never whether the value is truthy.
 *
 * Without `previous` there is nothing to carry, and the old behaviour stands:
 * a caller that skipped the read (it passed none and none could be taken) is
 * no worse off than before.
 */
function mergeLayoutColumnFromPrevious(input, previous) {
  if (!touchesLayout(input) || !previous) return input;
  const merged = { ...input };
  if (!hasInputField(input, 'theme')) merged.theme = previous.theme;
  if (!hasInputField(input, 'pageBackground', 'page_background')) {
    merged.pageBackground = previous.pageBackground;
  }
  // The page-level switches live in the same column (SC-864): a save that
  // does not name them keeps the ones the page already has.
  if (!hasInputField(input, 'pageOptions', 'page_options') && previous.pageOptions) {
    merged.pageOptions = previous.pageOptions;
  }
  // A save naming only the switches keeps the page's sections. Without this
  // the column would be rewritten with no sections: an empty page reported as
  // a successful save (landmine 13).
  if (!hasInputField(input, 'layoutSections', 'layout_sections')) {
    merged.layoutSections = previous.layoutSections;
  }
  return merged;
}

/**
 * @param {object} [options]
 * @param {object} [options.previous]  The page as it stood before this save.
 *   Callers that already hold it -- canonical propagation maps over pages it
 *   just listed -- pass it so we skip the read.
 * @param {string} [options.reason]    'save' | 'propagate' | 'revert' | 'template'
 * @param {boolean} [options.skipRevision]  Set when the caller is itself
 *   writing history and would otherwise record its own restore twice.
 * @param {string} [options.propagationRunId]  Set only by a canonical-section
 *   fan-out: the shared id stamped on every revision that one push mints, so
 *   the whole run can be undone as a single action.
 * @param {object} [options.actor]     The signed-in user making this save
 *   ({ id, name, email }), credited on the revision it banks. Absent means the
 *   revision records no author -- a script, a cron, or a caller that has not
 *   been threaded through yet.
 * @param {string} [options.expectedUpdatedAt]  The page's updated_at as the
 *   caller last saw it. Present, and older than the live row, means the caller
 *   is working from a stale copy: refuse with 409 rather than overwrite.
 *   Absent means no opinion, and the save proceeds -- see isStaleEdit.
 */
async function updatePage(id, input, scope = null, options = {}) {
  const pageId = Number(id || 0) || 0;
  if (!pageId) return { ok: false, status: 400, error: 'id is required' };

  // Capture the CURRENT state before overwriting it. Reading first is what
  // protects a page whose history is empty because it predates the feature --
  // its first save banks the good layout rather than the damaged one.
  let previous = options.previous || null;
  const wantsRevision = !options.skipRevision && touchesLayout(input);
  const expectedUpdatedAt = String(options.expectedUpdatedAt || '').trim();
  // The staleness check needs the same row the revision does, so one read
  // serves both. A metadata-only save that carries an expected value pays for
  // the read it would otherwise have skipped -- worth it, since a rename can
  // collide too.
  //
  // A layout save needs that same read for a THIRD reason (task 86bc0d1fg):
  // carrying forward the parts of the layout column this patch did not name.
  // See mergeLayoutColumnFromPrevious below.
  if ((touchesLayout(input) || expectedUpdatedAt) && !previous) {
    const existing = await getPage(pageId, scope);
    if (existing.ok) previous = existing.data;
  }

  // A switch-only save (pageOptions without layoutSections) rewrites the layout
  // column from the page as it stands. With no readable copy of the page there
  // is nothing to rewrite it from, and writing anyway would empty the page --
  // so refuse, out loud, rather than report success over a lost layout.
  if (
    hasInputField(input, 'pageOptions', 'page_options') &&
    !hasInputField(input, 'layoutSections', 'layout_sections') &&
    !previous
  ) {
    return {
      ok: false,
      status: 503,
      code: 'PAGE_UNREADABLE',
      error: 'Could not read this page to change its settings, so nothing was saved. Try again.',
    };
  }

  if (expectedUpdatedAt && previous && isStaleEdit(expectedUpdatedAt, previous.updatedAt)) {
    // Best-effort name for the warning; '' whenever it cannot be established
    // beyond doubt, and the UI says "Somebody else" instead.
    const savedByName = await findSaveAuthor(pageId, previous.updatedAt, scope);
    return {
      ok: false,
      status: 409,
      code: 'STALE_EDITOR',
      error: savedByName
        ? `${savedByName} saved this page after you opened it. Reload to see their version, or overwrite it.`
        : 'This page was saved by someone else after you opened it. Reload to see their version, or overwrite it.',
      conflict: { updatedAt: String(previous.updatedAt || ''), savedByName },
    };
  }

  const row = await scopedPatchRow(
    table(),
    inputToRow(mergeLayoutColumnFromPrevious(input, previous), { partial: true }),
    scope
  );
  const query = await scopedIdQuery(table(), `id=eq.${pageId}&select=*`, scope);
  let res = await sbQuery({
    method: 'PATCH',
    table: table(),
    query,
    headers: { Prefer: 'return=representation' },
    body: row,
  });
  if (!res.ok && shouldRetryWithoutPublishColumns(res)) {
    res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: stripPublishColumns(row),
    });
  }
  if (!res.ok && shouldRetryWithoutModularColumns(res)) {
    if (requiresModularColumns(input)) {
      return {
        ok: false,
        status: 500,
        error: 'Modular pages require the template_kind and layout_sections columns. Run docs/builder_landing_page_modular_migration.sql in Supabase.',
      };
    }
    res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: stripModularColumns(stripPublishColumns(row)),
    });
  }
  if (!res.ok && shouldRetryWithoutThemeIdColumn(res)) {
    res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: stripThemeIdColumn(row),
    });
  }
  if (!res.ok && shouldRetryWithoutPageTemplateIdColumn(res)) {
    warnPageTemplateIdColumnMissing('updatePage', res);
    res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: stripPageTemplateIdColumn(row),
    });
  }
  if (!res.ok && shouldRetryWithoutPrivateColumn(res)) {
    res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: stripPrivateColumn(row),
    });
  }
  // docs/SQL/page_search_priority.sql not applied yet: drop the column and
  // save everything else rather than failing the whole page save over a
  // ranking hint. Same shape as theme_id above.
  if (!res.ok && shouldRetryWithoutSearchPriorityColumn(res)) {
    res = await sbQuery({
      method: 'PATCH',
      table: table(),
      query,
      headers: { Prefer: 'return=representation' },
      body: stripSearchPriorityColumn(row),
    });
  }
  if (!res.ok) return describeSlugConflict(res, row);
  const updated = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!updated) return { ok: false, status: 404, error: 'Page not found' };
  const page = rowToPage(updated);

  // Only after the save has actually landed, and never in a way that can fail
  // it: recordPageRevision swallows everything, including the table being
  // absent on a deployment that has not run the migration yet.
  if (wantsRevision && previous) {
    await recordPageRevision(pageId, previous, page.layoutSections, {
      scope,
      reason: options.reason || 'save',
      actor: options.actor || null,
      propagationRunId: options.propagationRunId || '',
    });
  }

  await syncContentItemForPage(page, scope);

  // AND DELIBERATELY NOT THE PUBLISHED SNAPSHOT. This is the one place it
  // would be natural to add one, so the decision is recorded here rather than
  // only in a document.
  //
  // Unpublishing a page, marking it private, or renaming its slug all leave
  // its row in builder_published_pages exactly where it is. `deletePage` below
  // removes one; a save never does. Asked as a question on 2026-09-14 and
  // answered by the operator: *keep the snapshot, and write down that
  // unpublishing hides a page without erasing it* -- clean up on delete only,
  // which is where PR #532 left it.
  //
  // WHY KEEPING IT IS SAFE. The snapshot is unreachable the moment the page
  // stops being public: `resolvePublicPageIdForSlug` will not resolve an
  // address to an unpublished or private page, and `getPublishedPageById` is
  // only ever reached with an id that resolver returned. A renamed page's
  // snapshot is fetched by page id and serves pre-rename content until the
  // next publish, which is what publishing promises. So what is left is
  // retention, not serving -- measured against production on 2026-09-14 as ONE
  // page and 26 kB, with zero private and zero renamed rows.
  //
  // WHY DROPPING IT IS NOT FREE. A build is what Publish photographs, and
  // `lib/publishedPageRead.js` serves "the build if there is one, the draft if
  // not". Delete the snapshot on unpublish and a page taken private and put
  // back serves its DRAFT -- so unpublished draft edits go live the moment it
  // is republished, before anybody presses Publish. That is a change to what
  // Publish means, on every future republish, and it is not worth buying 26 kB
  // with.
  //
  // Enforced by `scripts/builder/publishedPageIdentity.test.js`. Changing this
  // is a decision to take back to the operator, not a tidy-up.

  return {
    ok: true,
    status: 200,
    data: page,
  };
}

async function deletePage(id, scope = null) {
  const pageId = Number(id || 0) || 0;
  if (!pageId) return { ok: false, status: 400, error: 'id is required' };
  const query = await scopedIdQuery(table(), `id=eq.${pageId}&select=*`, scope);

  const res = await sbQuery({
    method: 'DELETE',
    table: table(),
    query,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return res;
  const removed = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!removed) return { ok: false, status: 404, error: 'Page not found' };
  await removeContentItemForPage(String(pageId), scope);

  // And the published snapshot, which nothing used to remove. Without this the
  // page's whole content stays in builder_published_pages forever, keyed on an
  // id that no longer exists — unreachable, unlistable, and impossible to
  // clean up afterwards from any surface the operator has. Best-effort on
  // purpose: the page IS deleted by the time we get here, and reporting that
  // as a failure because the snapshot cleanup stumbled would be a lie.
  const removedProjectId = String(removed.project_id || '')
    || String(scope?.projectId || scope?.project_id || '');
  if (removedProjectId) {
    try {
      const { removeBuildForPage } = require('./builderPublishStore');
      await removeBuildForPage(removedProjectId, pageId);
    } catch (_) { /* the page is gone; the snapshot is unreachable either way */ }
  }

  return {
    ok: true,
    status: 200,
    data: rowToPage(removed),
  };
}

async function syncContentItemForPage(page, scope) {
  try {
    const { syncWebPageContentItem } = require('./webPageContentSync');
    await syncWebPageContentItem(page, scope);
  } catch (_) {
    // Optional mirror into content_items
  }
}

async function removeContentItemForPage(pageId, scope) {
  try {
    const { BUILDER_PAGE_SOURCE, deleteContentItemBySource } = require('./contentItemsStore');
    await deleteContentItemBySource(BUILDER_PAGE_SOURCE, String(pageId || ''), scope);
  } catch (_) {
    // content_items sync is best-effort
  }
}

/**
 * After a saved section is updated, push the new content to every page that
 * follows it.
 *
 * THE ENGINE MOVED. Sections and modules used to have one of these each, and
 * they disagreed about awaiting, templates, opt-outs, undo and polarity -- so
 * there is now exactly one, `lib/canonicalPropagation.js`, and both levels are
 * thin wrappers on it. This name is kept because callers and tests reach for
 * it here.
 *
 * MUST be awaited before the response is sent. Serverless freezes the function
 * once the response goes out, so calling this fire-and-forget kills it partway
 * down the page list -- leaving some pages on the new content and the rest
 * silently stale, with a different split every save.
 */
function propagateCanonicalSection(savedSectionId, updatedSection, scope, options = {}) {
  // Required lazily: the engine requires this store back for its page writes.
  return require('./canonicalPropagation')
    .propagateCanonicalSection(savedSectionId, updatedSection, scope, options);
}

/**
 * Which theme does this page render with?
 *
 * The one rule, in one place: the theme the page names by `themeId`, or the
 * project's first listed theme when it names none or names one that no longer
 * exists. `enrichPagesWithThemeShell` uses it to build the public site's theme
 * shell and `listPagesFollowingTheme` uses it to answer "which pages does
 * saving this theme change?" — the Save & Publish dialog on the Themes page
 * lists the answer, and the dialog and the live site must not disagree.
 *
 * `themes` is the list as `listThemes` returns it, which puts the project's
 * default theme first (`orderDefaultThemeFirst`) — that is what makes `[0]`
 * the default. It was once plain updated_at order, so saving any theme
 * recoloured every page without one (task 86bbzybx6). Returns null when there
 * are no themes.
 */
function pickThemeForPage(page, themes) {
  const list = Array.isArray(themes) ? themes : [];
  if (!list.length) return null;
  const defaultTheme = list[0] || null;
  const themeId = String(page?.themeId || '').trim();
  if (!themeId) return defaultTheme;
  return list.find((theme) => String(theme?.id || '').trim() === themeId) || defaultTheme;
}

/**
 * The pages a theme save reaches — the public pages whose render picks this
 * theme (`pickThemeForPage`). Cheap on purpose: id, name, slug and theme_id,
 * no frame resolution, no renditions. Same filters as the public list, so a
 * page that list would hide is not named here either.
 *
 * Returns `{ ok, status, data: [{ id, name, slug }] }` — the shape the Themes
 * page hands to `POST /api/builder/publish` as `pageIds` after Save & Publish.
 */
async function listPagesFollowingTheme(projectIdInput, themeIdInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };
  const themeId = String(themeIdInput || '').trim();
  if (!themeId) return { ok: false, status: 400, error: 'themeId is required' };

  const { listThemes } = require('./builderThemesStore');
  const themesResult = await listThemes(500, { projectId, userId: '' });
  if (!themesResult.ok) return themesResult;

  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query:
      `select=id,name,slug,theme_id,updated_at,created_at,is_private,is_published`
      + `&project_id=eq.${encodeURIComponent(projectId)}`
      + `&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false`
      + `&order=updated_at.desc,created_at.desc&limit=200`,
  });
  if (!res.ok) return res;

  const rows = (Array.isArray(res.data) ? res.data : []).map((row) => ({
    id: String(row?.id ?? ''),
    name: safeText(row?.name, 255),
    slug: String(row?.slug ?? ''),
    themeId: safeText(row?.theme_id, 120),
    updatedAt: row?.updated_at || '',
  }));
  const { filterPublicSitePages } = require('./publicSitePageFilter');
  const following = filterPublicSitePages(rows).filter((page) => {
    const theme = pickThemeForPage(page, themesResult.data);
    return Boolean(theme) && String(theme.id || '').trim() === themeId;
  });
  return {
    ok: true,
    status: 200,
    data: following.map((page) => ({ id: page.id, name: page.name, slug: page.slug })),
  };
}

/**
 * The public pages a NEW default theme would restyle — every page that names
 * no theme of its own (or names one that is gone), by the same shared rule:
 * put a stand-in for the new theme first, as `listThemes` would once it is
 * the default, and ask `pickThemeForPage` who picks it. A page that names the
 * current default by id keeps it, and is not counted.
 *
 * The Site Import screen states this count beside "Make it this project's
 * default theme" (task 86bctakkk), because ticking it changes the live site at
 * once with no page row touched. Same filters and envelope as above.
 */
async function listPagesFollowingNewDefault(projectIdInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };

  const { listThemes } = require('./builderThemesStore');
  const themesResult = await listThemes(500, { projectId, userId: '' });
  if (!themesResult.ok) return themesResult;
  const NEW_DEFAULT = '\u0000new-default';
  const themes = [{ id: NEW_DEFAULT }, ...(Array.isArray(themesResult.data) ? themesResult.data : [])];

  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query:
      `select=id,name,slug,theme_id,updated_at,created_at,is_private,is_published`
      + `&project_id=eq.${encodeURIComponent(projectId)}`
      + `&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false`
      + `&order=updated_at.desc,created_at.desc&limit=1000`,
  });
  if (!res.ok) return res;

  const rows = (Array.isArray(res.data) ? res.data : []).map((row) => ({
    id: String(row?.id ?? ''),
    name: safeText(row?.name, 255),
    slug: String(row?.slug ?? ''),
    themeId: safeText(row?.theme_id, 120),
  }));
  const { filterPublicSitePages } = require('./publicSitePageFilter');
  const following = filterPublicSitePages(rows).filter((page) => pickThemeForPage(page, themes)?.id === NEW_DEFAULT);
  return {
    ok: true,
    status: 200,
    data: following.map((page) => ({ id: page.id, name: page.name, slug: page.slug })),
  };
}

async function enrichPagesWithThemeShell(pages, projectId) {
  if (!Array.isArray(pages) || !pages.length) return pages;

  const { listThemes } = require('./builderThemesStore');
  const scope = projectId ? { projectId, userId: '' } : null;
  const themesResult = await listThemes(500, scope);
  if (!themesResult.ok || !Array.isArray(themesResult.data) || !themesResult.data.length) {
    return pages;
  }

  return pages.map((page) => {
    const theme = pickThemeForPage(page, themesResult.data);
    if (!theme) return page;
    return {
      ...page,
      themeShell: {
        // WHICH theme, and WHEN it last changed. The publish store reads
        // `updatedAt` to decide whether this page's build is stale — a theme
        // save touches no page row, so the page's own clock cannot say
        // (lib/builderPublishStore.js, publishSourceStamp). `id` is what
        // `listPagesFollowingTheme` matches on.
        id: String(theme.id || '').trim(),
        updatedAt: theme.updatedAt || '',
        stylesPageBackground: theme.stylesPageBackground ?? theme.pageBackground ?? null,
        pageBackground: theme.stylesPageBackground ?? theme.pageBackground ?? null,
        backgroundColor: theme.backgroundColor,
        primaryColor: theme.primaryColor,
        secondaryColor: theme.secondaryColor,
        accentColor: theme.accentColor,
        borderThickness: theme.borderThickness,
        borderRadius: theme.borderRadius,
        containerBlur: theme.containerBlur,
        contrastLevel: theme.contrastLevel,
        topMargin: theme.topMargin,
        bottomMargin: theme.bottomMargin,
        sideMargins: theme.sideMargins,
        typography: theme.typography ?? null,
        palette: theme.palette ?? null,
        treatments: theme.treatments ?? null,
        heroBanner: theme.heroBanner ?? null,
      },
    };
  });
}

/**
 * Rows from builder_landing_page -> the pages a visitor is served. The ONE
 * place the steps live, so the whole-site list and the one-page read cannot
 * answer differently for the same page: address ordering, the public-slug
 * filter, the frame from the LIVE saved section, and the theme shell.
 */
async function buildPublicPagesFromRows(rawRows, projectId) {
  const rows = sortPagesForAddressing(Array.isArray(rawRows) ? rawRows.map(rowToPage) : []);
  const { filterPublicSitePages } = require('./publicSitePageFilter');
  const filtered = filterPublicSitePages(rows);
  // Serve the frame from the LIVE saved section, not from each page's stored
  // copy. A visitor then sees what the master says right now, whether or not
  // propagateCanonicalSection ever finished — which on 2026-07-22 it did not,
  // leaving 30 pages updated and 20 stale.
  const { resolvePagesFrameSectionsForProject } = require('./publicPageFrameResolve');
  const resolved = await resolvePagesFrameSectionsForProject(filtered, projectId);
  return enrichPagesWithThemeShell(resolved, projectId);
}

const PUBLIC_PAGE_LIST_LIMIT = 200;
const PAGE_READ_MAX_ROWS = 20000;

/**
 * Read EVERY row a page query matches, a batch at a time (SC-1108).
 *
 * The page reads below used to stop at the 200 most recently changed pages, so
 * on a bigger site the oldest pages answered "not found", dropped out of the
 * sitemap and could not be published. `query` is the full query WITHOUT a
 * limit or offset; the order is made stable with an id tiebreak so a page can
 * neither repeat nor be skipped between batches. A failed batch fails the
 * whole read: a half list must never pass for the whole site.
 */
async function readAllPageRows(query) {
  const rows = [];
  for (let offset = 0; offset < PAGE_READ_MAX_ROWS; offset += PUBLIC_PAGE_LIST_LIMIT) {
    const res = await sbQuery({
      method: 'GET',
      table: table(),
      query: `${query}&order=updated_at.desc,created_at.desc,id.desc&limit=${PUBLIC_PAGE_LIST_LIMIT}&offset=${offset}`,
    });
    if (!res.ok || !Array.isArray(res.data)) {
      return res.ok ? { ok: false, status: 503, error: 'Could not read the pages right now' } : res;
    }
    rows.push(...res.data);
    if (res.data.length < PUBLIC_PAGE_LIST_LIMIT) return { ok: true, status: 200, data: rows };
  }
  return { ok: false, status: 503, error: 'This site has more pages than can be read in one pass' };
}

async function listPublishedPagesForProject(projectIdInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };

  const res = await readAllPageRows(`select=*&project_id=eq.${encodeURIComponent(projectId)}&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false`);
  if (!res.ok) return res;
  const data = await buildPublicPagesFromRows(res.data, projectId);
  return {
    ok: true,
    status: 200,
    data,
  };
}

/**
 * The pages sitemap.xml needs, and nothing more (SC-1044).
 *
 * The sitemap uses a page's address, its date, its published/private flags and
 * (to find the events page) whether `layout_sections` holds an `event-detail`
 * module. It never shows a header, a footer or a theme, so it does not need
 * `listPublishedPagesForProject`'s `select=*` read (about 6 MB a call) or the
 * frame and theme steps behind it.
 *
 * SAME filters, order and limit as the full list, and the same address rule
 * (`sortPagesForAddressing`, `filterPublicSitePages`), so both answer alike.
 * One difference: `layoutSections` is the page's stored copy, not the live
 * saved section. An `event-detail` module inside a shared header or footer
 * would be read from the stored copy here.
 */
async function listPublicPageAddressesForProject(projectIdInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };

  const res = await readAllPageRows(`select=id,slug,updated_at,created_at,is_published,is_private,layout_sections&project_id=eq.${encodeURIComponent(projectId)}&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false`);
  if (!res.ok) return res;

  const rows = sortPagesForAddressing(Array.isArray(res.data) ? res.data.map(rowToPage) : []);
  const { filterPublicSitePages } = require('./publicSitePageFilter');
  return { ok: true, status: 200, data: filterPublicSitePages(rows) };
}

/**
 * One published page, by slug — instead of the whole site.
 *
 * WHY THIS EXISTS
 * The public site fetched EVERY published page in one request and picked the
 * one it needed in the browser. Measured on Marinoff (51 pages): 1.36 MB
 * downloaded to display roughly 30 KB of page, including 51 copies of the
 * header. That was the single largest cost on the public site, and it grew
 * with every page the operator added.
 *
 * Deliberately built on the same steps as the list version
 * (`buildPublicPagesFromRows`) — same filters, same frame resolution, same
 * theme shell — so the two cannot answer differently for the same page. It
 * reads ONE row, though, not the site (SC-1043). The list endpoint stays: the site-search RESULTS module
 * genuinely needs every page to build its index, and that is the only thing
 * that still does.
 *
 * Slug matching mirrors the browser's findPageForPath: an empty slug and
 * "home" both answer the site root, and matching is case-insensitive.
 */
async function getPublishedPageForProject(projectIdInput, slugInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };

  // Ask which page the address means (a three-column read, the one shared
  // address rule), then load THAT ONE row. This used to read every page of
  // the site in full (about 6 MB per call) and pick one, which on production
  // was a third of all database time (SC-1043).
  const pageId = await resolvePublicPageIdForSlug(projectId, slugInput);
  // null = the lookup itself failed. A blip must never read as "no such page".
  if (pageId === null) {
    return { ok: false, status: 503, error: 'Could not look up this page right now', code: 'PAGE_LOOKUP_FAILED' };
  }
  if (!pageId) return { ok: false, status: 404, error: 'Page not found', code: 'PAGE_NOT_FOUND' };

  // Same published / not-private filters as the list, and the project scope.
  // A page unpublished between the two reads comes back empty -> 404.
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query:
      `select=*&id=eq.${encodeURIComponent(pageId)}`
      + `&project_id=eq.${encodeURIComponent(projectId)}`
      + `&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false&limit=1`,
  });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, status: res.status && res.status >= 400 ? res.status : 503, error: res.error || 'Could not read this page right now', code: 'PAGE_READ_FAILED' };
  }

  const pages = await buildPublicPagesFromRows(res.data, projectId);
  const page = pages.find((candidate) => String(candidate.id) === pageId);
  if (!page) return { ok: false, status: 404, error: 'Page not found', code: 'PAGE_NOT_FOUND' };
  return { ok: true, status: 200, data: page };
}

/**
 * Is this page public right now? A narrow read (one id column, same published /
 * not-private / project filters as the full read) for callers that only need
 * the yes/no and will read a snapshot next (News Headlines, SC-1113). The full
 * read builds the page and reads the project's whole saved-sections and themes
 * lists, which a visitor page view must not pay for just to ask this.
 * Returns { ok:true, data:boolean }; { ok:false } when the database could not be read.
 */
async function isPagePublic(projectIdInput, pageIdInput) {
  const projectId = String(projectIdInput || '').trim();
  const pageId = String(pageIdInput ?? '').trim();
  if (!projectId || !pageId) return { ok: true, status: 200, data: false };
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query:
      `select=id&id=eq.${encodeURIComponent(pageId)}`
      + `&project_id=eq.${encodeURIComponent(projectId)}`
      + `&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false&limit=1`,
  });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, status: res.status && res.status >= 400 ? res.status : 503, error: res.error || 'Could not read this page right now' };
  }
  return { ok: true, status: 200, data: res.data.length > 0 };
}

/**
 * One published page, by id, as a visitor is served it from the draft: the
 * same published / not-private filters as the list and the slug read, and the
 * LIVE saved header/footer swapped in. Used by callers that already know the id
 * (News Headlines, SC-1113). Returns { ok:true, data:page|null } where null
 * means "no such public page"; { ok:false } means the database could not be read.
 */
async function getPublishedPageById(projectIdInput, pageIdInput) {
  const projectId = String(projectIdInput || '').trim();
  const pageId = String(pageIdInput ?? '').trim();
  if (!projectId || !pageId) return { ok: true, status: 200, data: null };
  const res = await sbQuery({
    method: 'GET',
    table: table(),
    query:
      `select=*&id=eq.${encodeURIComponent(pageId)}`
      + `&project_id=eq.${encodeURIComponent(projectId)}`
      + `&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false&limit=1`,
  });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, status: res.status && res.status >= 400 ? res.status : 503, error: res.error || 'Could not read this page right now' };
  }
  const pages = await buildPublicPagesFromRows(res.data, projectId);
  const page = pages.find((candidate) => String(candidate.id) === pageId) || null;
  return { ok: true, status: 200, data: page };
}

/**
 * WHICH PAGE ID does this public address mean? The drafts table is the only
 * thing that knows, and it is the authority the published-snapshot read now
 * defers to.
 *
 * Deliberately cheap: five columns, no frame resolution, no theme shell, no
 * renditions. `getPublishedPageForProject` above builds whole pages because it
 * is going to SERVE one; this only has to name one. It costs the public page
 * endpoint one extra round trip on the fast path, which is the price of the
 * snapshot table no longer getting a vote on what an address means.
 *
 * Same filters as the list endpoint — published, not private, public slug — so
 * an address the list would hide cannot be resolved here either.
 *
 * Returns '' when the address resolves to no page, and null when the lookup
 * itself failed. Those are different: the caller may serve a 404 for the
 * first, but must not treat a database blip as "this page does not exist".
 */
async function resolvePublicPageIdForSlug(projectIdInput, slugInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return null;

  const res = await readAllPageRows(
    `select=id,slug,updated_at`
    + `&project_id=eq.${encodeURIComponent(projectId)}`
    + `&or=(is_published.eq.true,is_published.is.null)&is_private=eq.false`
  );
  if (!res.ok || !Array.isArray(res.data)) return null;

  const rows = res.data.map((row) => ({
    id: String(row?.id ?? ''),
    slug: String(row?.slug ?? ''),
    updatedAt: row?.updated_at || '',
  }));

  const { filterPublicSitePages } = require('./publicSitePageFilter');
  const page = pickPageForAddress(filterPublicSitePages(rows), slugInput);
  return page ? String(page.id) : '';
}

async function listRestrictedAdminSitePagesForProject(projectIdInput) {
  const projectId = String(projectIdInput || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };

  // Include private pages — admin slugs (dashboard, etc.) are often marked Private
  // so they stay out of GET /api/public/pages while still reachable after login.
  // Read every batch to the end, then filter: the admin-page test is on the
  // address, so it cannot run before the limit in the database, and a limit
  // here let ordinary pages push the admin ones out (SC-1108).
  const res = await readAllPageRows(`select=*&project_id=eq.${encodeURIComponent(projectId)}&or=(is_published.eq.true,is_published.is.null)`);
  if (!res.ok) return res;
  const rows = sortPagesForAddressing(Array.isArray(res.data) ? res.data.map(rowToPage) : []);
  const { filterRestrictedAdminSitePages } = require('./publicSitePageFilter');
  const filtered = filterRestrictedAdminSitePages(rows);
  // Same as the public list: the tenant's logged-in admin pages share the
  // canonical header, so they get the live master too.
  const { resolvePagesFrameSectionsForProject } = require('./publicPageFrameResolve');
  const resolved = await resolvePagesFrameSectionsForProject(filtered, projectId);
  const data = await enrichPagesWithThemeShell(resolved, projectId);
  return {
    ok: true,
    status: 200,
    data,
  };
}

async function bulkSetPublished(pageIds, isPublished, scope = null) {
  const ids = (Array.isArray(pageIds) ? pageIds : [])
    .map((id) => Number(id || 0) || 0)
    .filter((id) => id > 0);
  if (!ids.length) return { ok: false, status: 400, error: 'pageIds is required' };

  const published = isPublished === true;
  const results = await Promise.all(
    ids.map(async (pageId) => {
      const res = await updatePage(pageId, { isPublished: published }, scope);
      return {
        id: String(pageId),
        ok: res.ok,
        error: res.ok ? '' : safeText(res.error || 'Update failed', 500),
      };
    })
  );
  const failed = results.filter((row) => !row.ok);
  if (failed.length === results.length) {
    return { ok: false, status: 500, error: failed[0]?.error || 'Could not update pages' };
  }
  return {
    ok: true,
    status: 200,
    data: results,
  };
}

// Which page templates a bulk re-pour is allowed to target.
//
// Separated from the database work so it can be tested without one, because
// this predicate is the whole safety of the operation: a bulk template change
// REPLACES the sections on every selected page, which is exactly what emptied
// 35 sections off the Delray home page on 2026-08-14.
//
// Three refusals, each naming what it saw:
//
//   - No such template. The picker only offers real ones, so an id that
//     resolves to nothing came from somewhere else, and rewriting pages from a
//     guess is the failure being guarded against.
//   - An EMAIL template. builder_page_templates holds both kinds in one table
//     (20 of the 32 rows in the production copy are email), and an email
//     template has no page layout to apply.
//   - A template with NO FRAME. This is the one that matters, and counting
//     sections is not the same question: a template can be full of ordinary
//     sections and carry no frame at all, because a frame section is a live
//     LINK to a saved section and nothing else is. applyTemplateFrame then
//     returns [...lead, body, ...trail] with lead and trail both empty — the
//     page's own header and footer are dropped by design and nothing replaces
//     them — and every page comes back reporting ok and verified, because the
//     read-back's other questions all still hold. Measured on 2026-09-14 in a
//     copy of the production database: 36 of 43 page templates have sections
//     and no frame, five of which passed the old `sections.length` test. That
//     is the 2026-09-13 incident again with the header and footer taken off
//     instead of the body, on a project whose 51 pages reach visitors with no
//     publish step in between.
//     (Until 2026-09-14 it was worse still: the change re-poured, so an empty
//     template deleted the content of every selected page. The wording below
//     was written for that behaviour and is corrected with it.) The built-in
//     stub the page-templates route injects is declared with
//     layoutSections: [], and five production pages carry its id, so the
//     no-sections case is reachable too — it is simply the narrower one.
function describeBulkTemplateTarget(template, requestedId) {
  const id = safeText(requestedId, 120);
  if (!template) {
    return {
      ok: false,
      status: 404,
      error: `No saved page template with id "${id}". Only the project's own page templates can be applied in bulk.`,
    };
  }
  const name = safeText(template.name, 255) || `Template ${safeText(template.id, 120)}`;
  if (normalizeTemplateKind(template.templateKind) !== 'modular') {
    return {
      ok: false,
      status: 400,
      error: `"${name}" is an email template, not a page template, so it has no page layout to apply.`,
    };
  }
  const sections = Array.isArray(template.layoutSections) ? template.layoutSections : [];
  // THE FRAME IS THE THING BEING APPLIED, so the frame is what is counted.
  // `sections.length` was the old test and it passes a template made entirely
  // of ordinary sections, which carries no header or footer to give.
  const frame = frameSectionsOf(sections);
  if (!frame.length) {
    const what = sections.length
      ? `"${name}" has ${sections.length} section(s) but none of them is a shared header or footer`
      : `"${name}" has no sections at all`;
    return {
      ok: false,
      status: 400,
      error: `${what}, so it has no shared header or footer to apply — moving pages onto it would `
        + 'strip the shared sections they have now and put nothing in their place. Change the template on '
        + 'one page from inside the editor if that is really what you want.',
    };
  }
  // A TEMPLATE THAT IS ALL FRAME IS ALLOWED THROUGH, and that is a decision
  // rather than an oversight (2026-09-14 round-3 review, non-blocking item 1).
  // The guard asks for one frame section, not for a body marker, so a template
  // made only of a header and a footer reaches applyTemplateFrame's
  // `firstBodyIndex === -1` branch and the page's content lands AFTER the whole
  // frame: ["Header", "Footer", "About us", "Our staff"]. That is the documented
  // contract of the frame module ("A template that is entirely frame puts the
  // body at the end"), not a defect in this path, and there is no all-frame page
  // template in any project in a copy of production — so it is unreachable
  // today. Named here rather than guarded, so the next reader finds the
  // reasoning instead of rediscovering the branch.
  return { ok: true, id, name, sections, frameCount: frame.length };
}

// WOULD THIS PAGE LOSE CONTENT? Answered before the write, never after.
//
// applyTemplateFrame cannot lose a body section — it never reads the body from
// the template — so this returns null on every input the code above can
// actually produce. That is the point rather than an argument against it: the
// 2026-09-13 outage happened because the operation had no such question in it
// at all, and a guard whose only expression is an `if` buried in a write path
// is a guard nothing can prove still works. It is a pure function so both
// answers are tested directly (scripts/builder/bulkSetPageTemplateWrite.test.js).
//
// Returns the refusal sentence, or null when there is nothing to refuse.
function describeBodyLoss(bodyBefore, keptBody) {
  const had = Number(bodyBefore) || 0;
  const keeping = Number(keptBody) || 0;
  if (keeping >= had) return null;
  return `Refused before writing: the new layout would carry ${keeping} of this page's `
    + `${had} content section(s). This page was not changed.`;
}

// The cap setOnePageTemplate trims a per-page refusal to. Named rather than
// repeated, because describeFrameDuplication fits its sentence to it: two
// copies of this number drifting apart is how the actionable clause gets cut
// off again.
const SECTION_REFUSAL_LIMIT = 500;

// A section's name, normalised for comparison. The operator types these, so
// case and surrounding whitespace are noise; an empty title is NOT a name and
// never matches anything, or every untitled body section on the page would
// read as a duplicate of every untitled frame section.
function comparableSectionTitle(section) {
  const title = section && typeof section.title === 'string' ? section.title.trim() : '';
  return title ? title.toLowerCase() : '';
}

// WOULD THIS PAGE END UP SHOWING ITS HEADER TWICE? Answered before the write.
//
// 2026-09-14 round-3 review, ticket 86bc09db9. The frame rule counts a section
// as shared furniture only when it is a live LINK to a saved section
// (canonical + savedSectionId). A page carrying a plain, UNLINKED copy of the
// same header is therefore body — so it is kept, correctly, by the rule — and
// the template's live header is then added around it. The page comes out
// carrying both.
//
// Measured on a copy of Delray page 1384 "Lesson Prices": five sections, all
// unlinked, four of them the site furniture. Applying template 47 produced
// NINE sections — contact strip twice, menu banner twice, footer menu twice,
// copyright twice — and the run reported ok and verified on every one of them,
// because the read-back asks about the template id, the total, the body count
// and the frame count, and all four are correct. Two pages in the real Delray
// project are in this shape today, and one of them is the site's home page.
//
// REFUSED, NOT WARNED, and that is a deliberate choice rather than the only
// option (the review offered both). Three reasons:
//
//   - It is the shape item 3 of the ticket already uses for body loss, and it
//     is per PAGE: the other 55 pages of a 57-page selection still go through.
//     Refusing the operation outright would be the wrong trade; refusing the
//     two pages that would be damaged is not.
//   - There is no publish step between this button and the visitor on a
//     project served from drafts, which is most of them — so a warning that is
//     clicked past puts a doubled header on a client's home page immediately.
//     A refusal writes nothing and leaves the page exactly as it was.
//   - The route out is short and it is the right one anyway: open the page in
//     the editor, delete its own stale copy of the furniture, and the bulk
//     change then does what it says. The refusal sentence says so.
//
// The DIALOG names the affected pages before the button is pressed
// (public/shared/bulkTemplateOutcome.js), so this refusal is not walked into
// blind — the same discipline the frameless-template guard uses.
//
// Matching is by NAME or by section id, which is what the operator's own copies
// look like: a template made from one of these pages carries the furniture
// under the same titles, and often under the same ids. It is a resemblance
// test, not an identity test, and it is allowed to be: the cost of a false
// positive is one page left on its old template with a sentence saying why,
// and the cost of a false negative is a doubled header in front of visitors.
//
// Returns the refusal sentence, or null when there is nothing to refuse.
function describeFrameDuplication(pageSections, incomingFrame, pageName) {
  const body = bodySectionsOf(Array.isArray(pageSections) ? pageSections : []);
  const incoming = frameSectionsOf(Array.isArray(incomingFrame) ? incomingFrame : []);
  if (!body.length || !incoming.length) return null;

  const incomingTitles = new Set(incoming.map(comparableSectionTitle).filter(Boolean));
  const incomingIds = new Set(incoming.map((section) => String(section?.id ?? '')).filter(Boolean));

  const names = [];
  const seen = new Set();
  let untitled = 0;
  for (const section of body) {
    const title = comparableSectionTitle(section);
    const id = String(section?.id ?? '');
    const matches = (title && incomingTitles.has(title)) || (id && incomingIds.has(id));
    if (!matches) continue;
    const key = title || `id:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Named where there is a name to give. An id is not a name — printing one
    // reads as a fault rather than as a section — so those are counted instead,
    // the same way the dialog handles an untitled shared section.
    if (section && typeof section.title === 'string' && section.title.trim()) names.push(section.title.trim());
    else untitled += 1;
  }
  if (!seen.size) return null;

  // THE LIST IS FITTED TO WHAT IS LEFT, not capped at a number somebody
  // guessed. The whole sentence is trimmed to 500 characters on the way out
  // (setOnePageTemplate), and the clause that gets cut is the LAST one — which
  // is the clause telling the operator what to do about it. Measured against
  // the real Delray page 1384: its four section names ran the first draft past
  // the cap and lost "then run this again" off the end.
  //
  // So the head and the tail are assembled first and the names fill the gap
  // between them; whatever does not fit is counted instead. A count is a fact
  // either way, and it is the same count the dialog showed him before he
  // pressed the button.
  const what = seen.size === 1 ? 'a section of its own' : `${seen.size} sections of its own`;
  const head = `Refused before writing: "${safeText(pageName, 80) || 'this page'}" already carries ${what}`;
  const tail = ' that the chosen template also brings as shared header/footer sections, so applying it '
    + `would show ${seen.size === 1 ? 'it' : 'them'} twice. This page was not changed — open it in the `
    + 'page editor, delete its own copy of those sections, then run this again.';

  const shown = [];
  let unlisted = untitled;
  // ` (…, and N more)` — the widest the wrapper ever gets, reserved up front so
  // adding the overflow clause can never be what pushes it over.
  let room = SECTION_REFUSAL_LIMIT - head.length - tail.length - 20;
  for (const name of names) {
    const cost = name.length + (shown.length ? 2 : 0);
    if (cost > room) { unlisted += 1; continue; }
    room -= cost;
    shown.push(name);
  }
  unlisted += names.length - shown.length - (unlisted - untitled);
  const listed = shown.length
    ? ` (${shown.join(', ')}${unlisted ? `, and ${unlisted} more` : ''})`
    : '';
  return `${head}${listed}${tail}`;
}

// One page's half of the bulk change, including the read-back.
//
// A write reporting success is not evidence that the row holds what you sent
// it — fourteen pages were emptied on 2026-08-16 with every write reporting
// success — so the page is read again and the three things that were supposed
// to change (or NOT change) are compared against what was asked for.
// `verified` is false, never absent, when the read-back could not be taken at
// all.
//
// FRAME IN, BODY UNTOUCHED — 2026-09-14, ticket 86bc09db9.
//
// This used to write `layoutSections: target.sections`, replacing the page
// wholesale. On 2026-09-13 the operator moved 57 Delray Beach Tennis Center
// pages onto the "Public Website" template with the bulk control and every one
// of them lost its content; he published twenty minutes later, so 51 pages on
// delraytennis.starcaster.pro read "Replace this section with real content."
// to visitors for about eighteen hours.
//
// The single-page control in the editor never did that: applyTemplateFrame
// keeps the page's body and swaps only the sections that are links to saved
// sections — the shared header/footer furniture — resolving each against its
// live master. Two controls both labelled "change template" did opposite
// things. This one now does what that one does, out of the same module, so
// they cannot drift apart again.
//
// This does NOT reverse the operator's 2026-09-01 decision. He was asked to
// choose between a metadata-only re-link and a full re-pour and chose re-pour;
// keeping the body while swapping the frame is neither of those — it is the
// third option, the one the editor already shipped, and it is the only one
// that does not lose work.
async function setOnePageTemplate(pageId, target, scope, options = {}) {
  const id = String(pageId);
  const existing = await getPage(pageId, scope);
  if (!existing.ok) {
    return { id, name: '', ok: false, verified: false, error: safeText(existing.error || 'Page not found', 500) };
  }
  const page = existing.data;
  const name = safeText(page?.name, 255);

  // The page's own work, counted BEFORE anything is computed, because it is
  // the number the read-back is checked against further down. A section is
  // frame when it is a live link to a saved section; everything else is body.
  const before = Array.isArray(page?.layoutSections) ? page.layoutSections : [];
  const bodyBefore = bodySectionsOf(before).length;

  // The frame is resolved against the LIVE masters, never against the copy the
  // template happens to be carrying — a template stores references now, and an
  // older one stores a copy that never receives canonical propagation. Applying
  // one raw stamped a 41-minute-old menu onto 34 pages on 2026-08-15.
  //
  // `savedSections` is required rather than defaulted: bulkSetPageTemplate
  // refuses the whole run when the masters could not be read, so an empty array
  // here means "this project has none", which is a fact, not a failed read.
  //
  // AN EMPTY PAGE GETS THE FRAME AND NOTHING ELSE, ON PURPOSE.
  //
  // applyTemplateFrame is called unconditionally, including on a page with no
  // body at all, so an empty page comes out carrying the template's shared
  // header and footer and nothing between them. The single-page control in the
  // editor (applyTemplateToPage) has a separate empty-page branch that seeds
  // the WHOLE template through resolveTemplateSections — the same frame plus
  // the template's own "PLACEHOLDER SECTION" body, and its background and
  // theme with it.
  //
  // That divergence is chosen, not overlooked (2026-09-14 round-2 review).
  // "Replace this section with real content." is the exact text 51 Delray
  // pages showed visitors for eighteen hours, which is this ticket's incident;
  // there is no publish step between the bulk button and the public site, so
  // seeding a placeholder here would put it straight in front of them. An
  // empty page that stays empty inside the new frame is the safer of the two.
  let frameCounter = 0;
  const framed = applyTemplateFrame(before, target.sections, {
    savedSections: Array.isArray(options.savedSections) ? options.savedSections : [],
    makeId: () => `frame-${id}-${(frameCounter += 1)}`,
  });

  // Item 3 of the fix: a page whose body would be lost is REFUSED, not written.
  const refusal = describeBodyLoss(bodyBefore, framed.keptBody);
  if (refusal) {
    return { id, name, ok: false, verified: false, error: safeText(refusal, 500) };
  }

  // ...and a page that would come out showing its header twice. Same shape,
  // same reason, and asked of the RESOLVED frame — `options.frame` is what the
  // resolver already computed against the live masters, so this compares the
  // page against the sections that are genuinely arriving rather than against
  // the references the template happens to store.
  const doubled = describeFrameDuplication(before, options.frame, name);
  if (doubled) {
    return { id, name, ok: false, verified: false, error: safeText(doubled, SECTION_REFUSAL_LIMIT) };
  }

  // Spread the page (landmine 13). layout_sections is ONE column holding
  // { sections, pageBackground, theme }, and naming any of the three makes the
  // serializer write all three — so sending layoutSections on its own would
  // silently blank this page's background and theme. Spreading is also what
  // keeps this change to the sections alone.
  //
  // `previous` is the page just read, and passing it is not a micro-
  // optimisation: without it updatePage reads the SAME row again to bank a
  // revision (touchesLayout is true here), so each page cost three reads plus
  // the write. On a 43-page selection that is 43 avoidable round trips inside
  // one serverless invocation — against the very truncation this function's
  // own comment cites, a canonical propagation that updated 30 of 50 pages
  // before the function was frozen.
  // WHO did this, and WHAT it was. The revision banked below is this
  // operation's per-page undo, and it used to land with saved_by null and
  // reason 'save' — so in Page History a bulk re-pour of 43 pages was
  // indistinguishable from the operator hand-editing each one, and a later
  // stale-edit collision would have named "somebody else" rather than him.
  const written = await updatePage(
    pageId,
    { ...page, pageTemplateId: target.id, layoutSections: framed.sections },
    scope,
    { previous: page, reason: 'template', actor: options.actor || null },
  );
  if (!written.ok) {
    return { id, name, ok: false, verified: false, error: safeText(written.error || 'Update failed', 500) };
  }

  const after = await getPage(pageId, scope);
  if (!after.ok) {
    return {
      id,
      name,
      ok: true,
      verified: false,
      error: safeText(`Changed, but could not be read back to confirm: ${after.error || 'read failed'}`, 500),
    };
  }
  const savedTemplateId = safeText(after.data?.pageTemplateId, 120);
  const sectionsAfter = Array.isArray(after.data?.layoutSections) ? after.data.layoutSections : [];
  const bodyAfter = bodySectionsOf(sectionsAfter).length;
  const frameAfter = frameSectionsOf(sectionsAfter).length;
  const frameExpected = frameSectionsOf(framed.sections).length;
  // FOUR things are compared, and the last two are each half of one page. The
  // body count is what the 2026-09-13 incident took; the FRAME count is what
  // the same operation took on 2026-09-14 through a template carrying no frame,
  // and the run said `verified: true` on every page, because the questions
  // asked were template id, total length and body count — a page can lose its
  // header and footer and answer all three correctly.
  //
  // Today this fourth question cannot fail on its own: total and body are both
  // checked, and frame is what is left over. It is asked anyway, and asked of
  // the row rather than derived from the other two, because a guard that is
  // only true by arithmetic elsewhere is a guard the next edit can delete
  // without anything going red — and because the sentence the operator reads
  // when it does fail has to name the frame, which a total-length mismatch
  // never would.
  const verified = savedTemplateId === target.id
    && sectionsAfter.length === framed.sections.length
    && bodyAfter === bodyBefore
    && frameAfter === frameExpected;
  return {
    id,
    name,
    ok: true,
    verified,
    sectionCount: sectionsAfter.length,
    keptBody: bodyAfter,
    keptFrame: frameAfter,
    error: verified
      ? ''
      : safeText(
        `Saved, but read back with template "${savedTemplateId || 'none'}", ${sectionsAfter.length} section(s), `
          + `${bodyAfter} content section(s) and ${frameAfter} shared section(s) instead of "${target.id}", `
          + `${framed.sections.length}, ${bodyBefore} and ${frameExpected}.`,
        500,
      ),
  };
}

// Move every named page onto one page template: the template's shared frame
// replaces each page's, and each page's own content is left alone.
//
// Deliberately NOT a metadata-only re-link: asked on 2026-09-01, and shown the
// 2026-08-14 incident in which this exact operation emptied 35 sections off the
// Delray home page, the operator chose re-pour over re-link. It re-poured
// literally — the page's sections were replaced with the template's — and on
// 2026-09-13 that emptied 57 pages, 51 of them live to visitors for eighteen
// hours (ticket 86bc09db9). It now applies the template's FRAME and keeps the
// body, which is the third option and what the single-page control in the
// editor has always done. The guards remain: the archive the CALLER takes
// first — a store function cannot know whether one was taken, so the route
// enforces that — the per-page body-loss refusal, and the per-page read-back
// above.
// The error code that says "this refusal was raised before a single page was
// written". It travels to the browser in the error envelope (routes/http.js
// sendErr -> App.api attaches it), and it is the ONLY thing that lets the
// report say "nothing was changed" as a checked fact.
//
// Why it has to be said rather than deduced: routes/index.js answers an
// unhandled throw with a well-formed JSON 500, and sbQuery can throw — its
// `await res.text()` sits outside the try that wraps fetch — so from the
// browser a crash mid-write is shaped exactly like a deliberate refusal. Read
// as one, it told the operator the archive "undoes nothing" after a page had
// genuinely been re-poured (2026-09-05, round 4).
//
// public/shared/bulkTemplateOutcome.js holds its own copy of this string,
// deliberately: nothing under lib/ requires out of public/, because these
// modules are bundled into serverless functions and public/ is static assets.
// scripts/builder/bulkTemplateOutcome.test.js asserts the two are equal, so the
// two copies cannot drift apart in silence.
const NOTHING_WRITTEN = 'NOTHING_WRITTEN';

// Everything that can refuse a bulk template change BEFORE anything is
// written: the ids, the template id, and what that template turns out to be.
//
// Split out so it can run on its own, because the browser has to archive
// before it changes and an archive is not free. Taking one and then being
// refused leaves a complete copy of every page in the project sitting in
// Archives having undone nothing, and the operator is told to restore from
// that list. Two refusals in a row push the real archives off the end of it.
// So the browser asks this question first, and only archives once the answer
// is yes.
//
// The write path calls exactly this function, so the two can never drift into
// "the check said yes and the write said no".
async function resolveBulkTemplateTarget(pageIds, pageTemplateId, scope = null) {
  const ids = (Array.isArray(pageIds) ? pageIds : [])
    .map((id) => Number(id || 0) || 0)
    .filter((id) => id > 0);
  if (!ids.length) return { ok: false, status: 400, error: 'pageIds is required', code: NOTHING_WRITTEN };

  const templateId = safeText(pageTemplateId, 120);
  if (!templateId) return { ok: false, status: 400, error: 'pageTemplateId is required', code: NOTHING_WRITTEN };

  // listPageTemplates takes the LIMIT first and answers with an envelope, never
  // the rows (landmine 12). Required lazily to keep the two stores' load order
  // from mattering.
  const { listPageTemplates } = require('./builderPageTemplatesStore');
  const templatesRes = await listPageTemplates(5000, scope);
  if (!templatesRes.ok) {
    return {
      ok: false,
      status: templatesRes.status || 500,
      error: templatesRes.error || 'Could not load page templates',
      code: NOTHING_WRITTEN,
    };
  }
  const templates = Array.isArray(templatesRes.data) ? templatesRes.data : [];
  const target = describeBulkTemplateTarget(
    templates.find((item) => String(item?.id) === templateId) || null,
    templateId,
  );
  // Every refusal above happens before a single page is touched, and that is a
  // fact only this code knows — the browser sees an HTTP status and cannot tell
  // a decision from a crash. Saying so here is what lets the report state
  // "nothing was changed" as something checked rather than inferred.
  if (!target.ok) return { ...target, code: NOTHING_WRITTEN };

  // THE LIVE MASTERS, READ ONCE — and a failed read refuses the whole run.
  //
  // This lives in the RESOLVER, not in the write path, and that placement is
  // the 2026-09-14 round-2 send-back. Both refusals below were inside
  // bulkSetPageTemplate, so the check endpoint could not raise them: the
  // operator was told the change was fine, the browser archived every page in
  // the project, and only then was the change refused. A fail-safe refusal
  // with a full-project archive behind it that undid nothing, pushed onto the
  // list he is told to restore from. One resolver, so the two cannot disagree.
  //
  // Both are READS, so the check endpoint still writes nothing.
  //
  // The frame the template carries is a set of REFERENCES to saved sections.
  // resolveFrameSection drops a reference whose master it cannot find, on the
  // reasoning that a deleted master should not render as an empty band. That
  // reasoning holds for "the master is gone" and is catastrophic for "the
  // masters could not be read": every page in the selection would be written
  // with its header and footer silently removed, and each write would report
  // success. So an unreadable list is a refusal raised before a single page is
  // touched, tagged as one; an EMPTY list is a fact about the project and the
  // run goes ahead.
  //
  // Required lazily, like listPageTemplates above, so the two stores' load
  // order cannot matter.
  const { listSavedSections } = require('./builderSavedSectionsStore');
  const mastersRes = await listSavedSections(5000, scope);
  if (!mastersRes.ok) {
    return {
      ok: false,
      status: mastersRes.status || 500,
      error: `Could not read this project's saved sections, so the shared header and footer could not be `
        + `resolved: ${safeText(mastersRes.error || 'read failed', 300)}. No page was changed.`,
      code: NOTHING_WRITTEN,
    };
  }
  const savedSections = Array.isArray(mastersRes.data) ? mastersRes.data : [];

  // AND A LIST THAT ARRIVED WITHOUT THE MASTERS IN IT.
  //
  // The refusal above catches `ok: false`, and listSavedSections does not
  // always answer that way: an error matching isMissingTableError — "does not
  // exist", "relation", "schema cache" — falls through to the local JSON store
  // and returns `ok: true` with whatever it holds, which on Vercel is empty by
  // definition, because that filesystem is read-only and nothing was ever
  // written to it (landmine 6). A read failure would then be indistinguishable
  // from a project with no saved sections, every frame reference would resolve
  // to nothing, and all 57 pages would be written with their header and footer
  // removed and each write would report success. That is landmine 15's shape
  // and it is this ticket's own incident wearing the other mask.
  //
  // So the run asks the question it actually cares about, of the data rather
  // than of the store: does this template's frame survive resolution? A
  // template the guard above accepted carries at least one frame reference; if
  // NONE of them resolves, the masters are not there to be applied, whatever
  // the envelope said. Resolved against an empty page, so this measures the
  // template alone.
  //
  // Only "none of them" refuses. A single reference whose master was genuinely
  // deleted is dropped on purpose (resolveFrameSection), and that decision is
  // not reversed here — an operator who deletes one saved section should not
  // find every bulk template change refused afterwards.
  const probe = applyTemplateFrame([], target.sections, {
    savedSections,
    makeId: () => 'frame-probe',
  });
  if (!probe.frameAdded) {
    return {
      ok: false,
      status: 500,
      error: `"${target.name}" carries ${target.frameCount} shared header/footer section(s), and none of them `
        + `could be matched to a saved section in this project (${savedSections.length} read). Applying it `
        + 'would take the shared sections off every selected page and put nothing back, so no page was changed.',
      code: NOTHING_WRITTEN,
    };
  }

  // The masters ride along so the write path does not read them a second time,
  // and so does the RESOLVED frame — the sections that are actually arriving,
  // after every reference whose master has been deleted has been dropped.
  //
  // That distinction is the 2026-09-14 round-3 review's second item. The
  // browser was comparing each page against the template's RAW sections, so a
  // template carrying a reference to a deleted saved section made the dialog
  // promise "No shared section is removed" while the server removed one. Two
  // answers about two different frames. The check endpoint hands this list
  // back now, so the sentence the operator reads is computed from the same
  // frame the write will use.
  const frame = frameSectionsOf(probe.sections);
  return { ok: true, status: 200, ids, target, savedSections, frame };
}

// The same question, answered for a caller that is only asking. Writes
// nothing, and says so in its own shape: no per-page results, because no page
// was touched.
async function checkBulkSetPageTemplate(pageIds, pageTemplateId, scope = null) {
  const resolved = await resolveBulkTemplateTarget(pageIds, pageTemplateId, scope);
  if (!resolved.ok) return resolved;
  return {
    ok: true,
    status: 200,
    data: {
      pageCount: resolved.ids.length,
      templateName: resolved.target.name,
      sectionCount: resolved.target.sections.length,
      // Identity and name only — the dialog compares and names, it does not
      // render. Sending the resolved sections whole would put every module of
      // every shared section on the wire for a sentence that uses two fields
      // of each.
      frame: resolved.frame.map((section) => ({
        id: safeText(section?.id, 120),
        savedSectionId: safeText(section?.savedSectionId, 120),
        title: safeText(section?.title, 255),
        canonical: true,
      })),
    },
  };
}

async function bulkSetPageTemplate(pageIds, pageTemplateId, scope = null, options = {}) {
  const resolved = await resolveBulkTemplateTarget(pageIds, pageTemplateId, scope);
  if (!resolved.ok) return resolved;
  const { ids, target, savedSections, frame } = resolved;
  const actor = options.actor || null;

  // Batched rather than one Promise.all over everything: each page costs a
  // read, a revision, a write and a read-back, and this runs on a serverless
  // function that has already truncated a 50-page canonical propagation at 30.
  const results = [];
  const BATCH_SIZE = 5;
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = ids.slice(start, start + BATCH_SIZE);
    // eslint-disable-next-line no-await-in-loop
    const batchResults = await Promise.all(
      batch.map((pageId) => setOnePageTemplate(pageId, target, scope, { actor, savedSections, frame })),
    );
    results.push(...batchResults);
  }

  const failed = results.filter((row) => !row.ok);
  if (failed.length === results.length) {
    // DELIBERATELY UNTAGGED. Every page reported a failure, which is not the
    // same as knowing no page was written: a PATCH that lands and then answers
    // 500 comes back here as a failed row. NOTHING_WRITTEN is a claim about the
    // database, and this function did not check the database — so the report
    // says it could not tell, which is true.
    return { ok: false, status: 500, error: failed[0]?.error || 'Could not change the template on any page' };
  }
  return {
    ok: true,
    status: 200,
    data: results,
    templateName: target.name,
    verifiedCount: results.filter((row) => row.verified).length,
  };
}

module.exports = {
  PUBLIC_PAGE_LIST_LIMIT,
  listPages,
  getPage,
  createPage,
  updatePage,
  deletePage,
  rowToPage,
  // Exported for scripts/builder/pageSearchPriority.test.js: the trip from an
  // editor payload to a database row is where a new field silently vanishes.
  inputToRow,
  // Exported for scripts/builder/slugConflict.test.js: a duplicate slug must
  // fail loudly, never be "retried" into a NULL slug that hijacks the site root.
  shouldRetryWithoutPublishColumns,
  describeSlugConflict,
  // Exported for scripts/builder/staleEditorGuard.test.js: this predicate
  // decides whether a save is refused, so its fail-open behaviour is tested
  // directly rather than inferred from the endpoint.
  isStaleEdit,
  // Exported for scripts/builder/pageLayoutColumnCarry.test.js: this is the
  // only thing standing between an ordinary Save Page and the page losing the
  // two things sharing its layout column that the editor's PATCH does not
  // name -- its theme and its page background (task 86bc0d1fg).
  mergeLayoutColumnFromPrevious,
  propagateCanonicalSection,
  listPublishedPagesForProject,
  listPublicPageAddressesForProject,
  // The Themes page's Save & Publish asks which pages a theme save reaches;
  // the route routes/themeUsage.js serves the answer from here so it comes
  // from the same rule the public site renders by (pickThemeForPage).
  listPagesFollowingTheme,
  listPagesFollowingNewDefault,
  pickThemeForPage,
  getPublishedPageForProject,
  getPublishedPageById,
  isPagePublic,
  resolvePublicPageIdForSlug,
  listRestrictedAdminSitePagesForProject,
  bulkSetPublished,
  bulkSetPageTemplate,
  // The route stamps this on its own pre-write refusals, and the test compares
  // it against the browser module's copy.
  NOTHING_WRITTEN,
  // The same checks with no write behind them, so the browser can find out
  // whether the change would be refused BEFORE it archives every page in the
  // project. Exercised by scripts/builder/bulkSetPageTemplateWrite.test.js.
  checkBulkSetPageTemplate,
  // Exported for scripts/builder/bulkSetPageTemplate.test.js: this predicate is
  // the only thing standing between a bulk template change and an operation
  // that empties every selected page, so it is tested directly rather than
  // inferred from the endpoint.
  describeBulkTemplateTarget,
  // Exported for scripts/builder/bulkSetPageTemplateWrite.test.js: the
  // body-loss guard cannot be reached through the public API by design, so it
  // is tested as the pure function it is rather than left as an unexercised
  // branch in the write path.
  describeBodyLoss,
  // Exported for scripts/builder/bulkSetPageTemplateWrite.test.js, for the same
  // reason describeBodyLoss is: it decides whether a page is written, and a
  // guard only reachable through a write path is a guard nothing can prove
  // still works.
  describeFrameDuplication,
};
