'use strict';

/**
 * Page templates that exist only in code, with no database row.
 *
 * ONE list, read by both GET /api/builder/page-templates (which shows them in
 * the picker) and POST /api/builder/landing-pages/bulk-create-with-model
 * (which must accept their ids). Two copies would let the picker offer a
 * template the bulk route then refuses as "not found" (SC-1037).
 */
const BUILT_IN_PAGE_TEMPLATES = [
  { id: 'standard-right-form', name: 'Standard Right-Form', templateKind: 'modular', emailFunction: '', pageBackground: { type: 'color', value: '' }, theme: {}, layoutSections: [], createdAt: '', updatedAt: '' },
];

function findBuiltInPageTemplate(templateId) {
  return BUILT_IN_PAGE_TEMPLATES.find((t) => t.id === templateId) || null;
}

/**
 * Decide whether a bulk page-create may go ahead (SC-1037).
 *
 * Returns { ok: true, template, savedSections } or
 * { ok: false, status, code, message }. A read that FAILED is never the same
 * as one that found nothing: failed means refuse, because creating pages
 * without a template or without the shared header/footer puts blank pages
 * live. Pure, so it is tested without a database.
 */
function resolveBulkCreateTemplate({ templateId, templatesResult, savedSectionsResult }) {
  const failure = (res) => !res || res.ok === false || res.threw === true;
  const why = (res) => {
    const bits = [];
    if (res && res.status) bits.push(`status ${res.status}`);
    if (res && res.error) bits.push(String(res.error && res.error.message ? res.error.message : res.error));
    return bits.length ? ` (${bits.join(': ')})` : '';
  };

  if (failure(templatesResult)) {
    return {
      ok: false, status: 503, code: 'TEMPLATE_READ_FAILED',
      message: `Could not read the page template '${templateId}'${why(templatesResult)}. No pages were created.`,
    };
  }
  const rows = Array.isArray(templatesResult.data) ? templatesResult.data : [];
  let template = rows.find((t) => t && t.id === templateId) || null;
  if (!template) {
    template = findBuiltInPageTemplate(templateId);
    if (!template) {
      return {
        ok: false, status: 404, code: 'TEMPLATE_NOT_FOUND',
        message: `No page template '${templateId}' in this project. No pages were created.`,
      };
    }
  }

  if (failure(savedSectionsResult)) {
    return {
      ok: false, status: 503, code: 'SAVED_SECTIONS_READ_FAILED',
      message: `Could not read this project's saved sections (header, menu, footer)${why(savedSectionsResult)}, so the pages would have come out without them. No pages were created.`,
    };
  }
  const savedSections = Array.isArray(savedSectionsResult.data) ? savedSectionsResult.data : [];
  return { ok: true, template, savedSections };
}

module.exports = { BUILT_IN_PAGE_TEMPLATES, findBuiltInPageTemplate, resolveBulkCreateTemplate };
