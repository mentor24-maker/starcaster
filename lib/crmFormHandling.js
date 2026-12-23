'use strict';

/**
 * What a CRM form does once a visitor presses Submit — show its message, or
 * send the visitor to a page (task 86bcwy44f, slice B), optionally email the
 * visitor a confirmation (task 86bcx18bg) — and who on the team is alerted
 * about it, under what subject (task 86bcx188j). No I/O here, so the node
 * suite can pin every rule without a database.
 *
 * Where it is kept: inside the form's existing `fields` list, as one hidden
 * entry with type "meta" — the same trick the form's styles already use
 * (`__crm_form_styles__`, lib/crmFormStyles.js). Every reader of `fields`
 * already drops "meta" entries, so no visitor-facing field appears, and no
 * database change is needed.
 *
 * A form saved before this existed has no such entry, and every default below
 * is chosen so that form behaves exactly as it did: show the message, and
 * alert the project's Contact Alert Email.
 */

const CRM_FORM_HANDLING_META_KEY = '__crm_form_handling__';
const DEFAULT_SUCCESS_MESSAGE = 'Thank you! Your information has been saved.';
const AFTER_SUBMIT_CHOICES = new Set(['message', 'redirect']);
const MAX_ALERT_EMAILS = 20;
const SIMPLE_EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

function text(value) {
  return String(value ?? '').trim();
}

/** "a@b.co, c@d.co\ne@f.co" or an array → unique, valid, lower-cased addresses. */
function parseEmailList(input) {
  const parts = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;]+/);
  const seen = new Set();
  const out = [];
  for (const part of parts) {
    const email = text(part).toLowerCase();
    if (!email || !SIMPLE_EMAIL.test(email) || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
    if (out.length >= MAX_ALERT_EMAILS) break;
  }
  return out;
}

/** The addresses in a list that are not addresses — so the editor can say which. */
function invalidEmailEntries(input) {
  const parts = Array.isArray(input) ? input : String(input ?? '').split(/[\s,;]+/);
  return parts.map(text).filter((part) => part && !SIMPLE_EMAIL.test(part.toLowerCase()));
}

/**
 * Where a visitor may be sent. A same-site path ("/thank-you") or a full
 * http(s) address; anything else — `javascript:`, a protocol-relative
 * "//evil.example", a bare word — is refused as blank, because this value is
 * handed straight to `window.location` on a client's public site.
 */
function safeRedirectUrl(input) {
  const url = text(input);
  if (!url) return '';
  if (url.startsWith('/')) {
    if (url.startsWith('//') || url.startsWith('/\\')) return '';
    return /[\s<>"]/.test(url) ? '' : url;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Where "Go to…" points is ONE of two things, never both (task 86bcxmq23):
 *
 *   a page on this site  → `redirectPageId` only. Its address is looked up
 *                          when a visitor submits, so renaming the page
 *                          moves every form that points at it.
 *   a web address        → `redirectUrl` only, exactly as typed.
 *
 * Until 2026-11-03 picking a page COPIED its address into `redirectUrl`, and
 * only the copy was ever read — rename the page and the form sent visitors to
 * a dead address. A form saved then carries both; the page id wins and the
 * stale copy is dropped here, so every reader sees the one-or-the-other shape.
 */
function normalizeFormHandling(input) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const redirectPageId = text(src.redirectPageId);
  const redirectUrl = redirectPageId ? '' : safeRedirectUrl(src.redirectUrl);
  const hasTarget = Boolean(redirectPageId || redirectUrl);
  const afterSubmit = AFTER_SUBMIT_CHOICES.has(src.afterSubmit) && hasTarget ? src.afterSubmit : 'message';
  return {
    afterSubmit,
    // Kept even while "Show message" is chosen, so switching back and forth in
    // the editor does not lose the page that was picked.
    redirectUrl,
    redirectPageId,
    // Team alerts for this form (task 86bcx188j). Blank = the project's
    // Contact Alert Email, so a form nobody touched alerts who it always did.
    alertEmails: parseEmailList(src.alertEmails),
    alertSubject: text(src.alertSubject).replace(/[\r\n]+/g, ' ').slice(0, 200),
    // The visitor's confirmation email (task 86bcx18bg). Off unless switched
    // on, so every form saved before this sends the visitor nothing.
    confirmationEnabled: src.confirmationEnabled === true,
    confirmationSubject: text(src.confirmationSubject).slice(0, 200),
    confirmationBody: String(src.confirmationBody ?? '').slice(0, 10000),
    // The pipeline column a new contact from this form lands in (SC-1141),
    // by the column's id. Blank = the board's first column.
    pipelineStageId: text(src.pipelineStageId).slice(0, 200),
    // Days until the follow-up task a new contact from this form gets (SC-1142).
    // 0 = no task; a form saved before this adds none.
    followUpDays: Math.max(0, Math.min(60, Math.floor(Number(src.followUpDays)) || 0)),
  };
}

/** True when a form carries nothing but defaults — i.e. it behaves as before. */
function isDefaultHandling(handling) {
  const h = normalizeFormHandling(handling);
  return h.afterSubmit === 'message'
    && !h.redirectUrl
    && !h.redirectPageId
    && !h.confirmationEnabled
    && !h.confirmationSubject
    && !h.confirmationBody.trim()
    && !h.alertEmails.length
    && !h.alertSubject
    && !h.pipelineStageId
    && !h.followUpDays;
}

/**
 * The part of the settings a public visitor's browser may see. The team's
 * alert addresses and subject are the site owner's business; a published page
 * reads the form by id with no sign-in, and only needs where to go next.
 */
function publicFormHandling(handling, targetPage = null) {
  const h = normalizeFormHandling(handling);
  return { afterSubmit: h.afterSubmit, redirectUrl: redirectAddressFor(h, targetPage), redirectPageId: h.redirectPageId };
}

/** A page's address on its own site: "/" + its slug, "/" for the home page. */
function pageAddress(page) {
  const slug = text(page?.slug).replace(/^\/+|\/+$/g, '');
  return `/${slug}`;
}

/**
 * The address "Go to…" sends a visitor to right now, or '' to show the
 * message. `targetPage` is the CURRENT row for `redirectPageId` (null when it
 * was deleted or could not be read) — a deleted page shows the message rather
 * than sending a visitor to a 404.
 */
function redirectAddressFor(handling, targetPage = null) {
  const h = normalizeFormHandling(handling);
  if (h.redirectPageId) {
    if (!targetPage || text(targetPage.id) !== h.redirectPageId) return '';
    return safeRedirectUrl(pageAddress(targetPage));
  }
  return h.redirectUrl;
}

/** The form's own alert list when it has one; otherwise the project's. */
function resolveAlertRecipients(form, projectAlertEmails) {
  const own = normalizeFormHandling(form?.handling).alertEmails;
  return own.length ? own : parseEmailList(projectAlertEmails);
}

/**
 * The alert's subject line: the form's own, placeholders filled, when it has
 * one; the long-standing subject otherwise. A visitor's value can never put a
 * line break in a mail header, and a subject that fills to nothing falls back.
 */
function alertSubjectFor(form, { siteName, email, data } = {}) {
  const fallback = `New contact form submission — ${text(siteName) || 'your site'}`;
  const own = normalizeFormHandling(form?.handling).alertSubject;
  if (!own) return fallback;
  const filled = fillPlaceholders(own, { ...(data || {}), email: email || '' })
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 200);
  return filled || fallback;
}

/** The handling stored in a raw `fields` list, or undefined when there is none. */
function readFormHandlingMeta(fields) {
  const meta = (Array.isArray(fields) ? fields : [])
    .find((field) => text(field?.key) === CRM_FORM_HANDLING_META_KEY);
  return meta ? normalizeFormHandling(meta.handling) : undefined;
}

/**
 * `fields` with the handling entry on the end. A form with only defaults gets
 * no entry, so a form nobody changes stores exactly the fields it did before.
 * Any handling entry already in the list is replaced, never doubled.
 */
function embedFormHandlingMeta(fields, handling) {
  const list = (Array.isArray(fields) ? fields : [])
    .filter((field) => text(field?.key) !== CRM_FORM_HANDLING_META_KEY);
  if (isDefaultHandling(handling)) return list;
  list.push({
    key: CRM_FORM_HANDLING_META_KEY,
    label: '',
    type: 'meta',
    required: false,
    handling: normalizeFormHandling(handling),
  });
  return list;
}

/** What the submit endpoint answers a successful visitor with. */
function submitSuccessResponse(form, targetPage = null) {
  const handling = normalizeFormHandling(form?.handling);
  return {
    message: text(form?.successMessage) || DEFAULT_SUCCESS_MESSAGE,
    redirectUrl: handling.afterSubmit === 'redirect' ? redirectAddressFor(handling, targetPage) : '',
  };
}

/**
 * Does the form ask the visitor for their email? The live form sends the
 * field keyed `email` as the submission's address, so that key is the test.
 */
function formHasEmailField(fields) {
  return (Array.isArray(fields) ? fields : [])
    .some((field) => field && field.type !== 'meta' && text(field.key).toLowerCase() === 'email');
}

/**
 * Why these settings cannot be saved on a form with these fields, or '' when
 * they can. A confirmation on a form that never collects an address would be
 * switched on and never sent — refused rather than kept quietly.
 */
function confirmationSettingsProblem(handling, fields) {
  if (!normalizeFormHandling(handling).confirmationEnabled) return '';
  if (formHasEmailField(fields)) return '';
  return 'This form has no Email field, so it cannot email the visitor a confirmation. Add the Email field or turn the confirmation off.';
}

/**
 * Replace `{{first_name}}`-style placeholders with what the visitor submitted.
 * An unknown placeholder becomes blank rather than staying as braces in an
 * email a member of the public reads. `{{email}}` is the submitted address.
 */
function fillPlaceholders(template, values) {
  const map = values && typeof values === 'object' ? values : {};
  return String(template ?? '').replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (_, key) => {
    const value = map[key] ?? map[String(key).toLowerCase()];
    return value === undefined || value === null ? '' : String(value).trim();
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The confirmation email for one submission, or null when none is owed: the
 * form has it off, or the visitor gave no address. The wording is the site
 * owner's plain text; whatever the visitor typed into it is escaped in the
 * HTML copy, because a placeholder carries their input into the message.
 */
/**
 * Is this ONE plain email address — what a visitor types for themselves —
 * and nothing more? The submit endpoint is public, so the Email box holds
 * whatever a script POSTs. A comma-joined list would mail every stranger in
 * it while using a single slot of the per-address throttle, and
 * "Win a prize <victim@example.com>" would put the sender's text in the To
 * line. So no commas, semicolons, spaces, angle brackets or double quotes, exactly
 * one "@", and the lengths the email standard allows (round-2 review of
 * task 86bcx18bg).
 */
function isSinglePlainAddress(value) {
  const address = String(value ?? '');
  if (!address || address.length > 254) return false;
  if (/[\s,;<>"()\[\]\\]/.test(address)) return false;
  const parts = address.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64) return false;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain);
}

function buildConfirmationEmail(form, { email, data, siteName } = {}) {
  const handling = normalizeFormHandling(form?.handling);
  const to = text(email);
  // Anything that is not one plain address is skipped silently — the
  // submission still succeeds; only the confirmation is not owed.
  if (!handling.confirmationEnabled || !isSinglePlainAddress(to)) return null;
  const site = text(siteName) || 'us';
  const values = { ...(data && typeof data === 'object' ? data : {}), email: to };
  const subject = fillPlaceholders(handling.confirmationSubject, values).trim() || `Thanks for contacting ${site}`;
  const body = fillPlaceholders(handling.confirmationBody, values).trim()
    || `Thank you for getting in touch with ${site}. We have your message and will reply soon.`;
  const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; padding: 24px; color: #18324a; font-size: 15px; line-height: 1.5;">
        ${body.split(/\n{2,}/).map((para) => `<p style="margin: 0 0 14px;">${escapeHtml(para).replace(/\n/g, '<br>')}</p>`).join('')}
      </div>
    `;
  return { to, subject, text: body, html };
}

/**
 * A visitor's answers as the text everything downstream reads.
 *
 * A "Choose several" (`checkboxes`) question answers with a LIST of choices.
 * Contacts, the alert email and the visitor's confirmation all print each
 * answer as text, and an array would reach them as `["Writing","Music"]` or
 * as nothing at all, so a list is joined into one readable value here —
 * "Writing, Music" — before anything is stored or sent (task 86bcynjv7).
 * Every other answer passes through untouched.
 */
function flattenSubmittedAnswers(data) {
  const source = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    out[key] = Array.isArray(value)
      ? value.map((item) => String(item == null ? '' : item).trim()).filter(Boolean).join(', ')
      : value;
  }
  return out;
}

module.exports = {
  flattenSubmittedAnswers,
  CRM_FORM_HANDLING_META_KEY,
  DEFAULT_SUCCESS_MESSAGE,
  parseEmailList,
  invalidEmailEntries,
  safeRedirectUrl,
  normalizeFormHandling,
  publicFormHandling,
  pageAddress,
  redirectAddressFor,
  resolveAlertRecipients,
  fillPlaceholders,
  alertSubjectFor,
  isDefaultHandling,
  readFormHandlingMeta,
  embedFormHandlingMeta,
  submitSuccessResponse,
  formHasEmailField,
  confirmationSettingsProblem,
  isSinglePlainAddress,
  buildConfirmationEmail,
};
