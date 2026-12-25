'use strict';

/**
 * Email a CRM contact from the CRM (SC-1143, CRM overhaul 5 of 7).
 *
 * - `TEMPLATES`: a few starting texts with {{firstName}}-style blanks.
 * - Designs (SC-1169): the project's own email templates from the Builder, sent
 *   as they were designed. See `listDesigns` and `renderDesign`.
 * - Unsubscribes: a signed link in every email; `crm_contact_unsubscribes` holds
 *   who asked to stop, keyed by ADDRESS so deleting and re-adding a contact does
 *   not email them again. One list: every CRM send asks `isUnsubscribed` first.
 * - `sendContactEmail`: refuse if unsubscribed, send through the one mail path
 *   (lib/mailer.js), then log it on the contact's timeline as an "Email sent"
 *   entry (lib/crmContactNotesStore.js). A send that worked but could not be
 *   logged says so; it never reads as a plain success.
 *
 * Supabase only (landmine 6); a refusal is `{ ok: false }` (landmine 15).
 */

const crypto = require('crypto');
const { nextId } = require('../routes/http');
const supabase = require('./supabase');

const { tableConfig } = supabase;
const { isMissingTable } = require('./missingTable');
const { stateSigningSecret } = require('./metaOAuthState');
const notesStore = require('./crmContactNotesStore');
const emailEvents = require('./crmEmailEvents');

const MAX_SUBJECT = 200;
const MAX_BODY = 10000;
const NOT_SET_UP = 'Email unsubscribes are not set up on this site yet';

const TEMPLATES = Object.freeze([
  { id: 'follow-up', name: 'Follow up', subject: 'Following up, {{firstName}}', body: 'Hi {{firstName}},\n\nI wanted to follow up on our last conversation. Is there a good time this week to talk?\n\nThanks,' },
  { id: 'thank-you', name: 'Thank you', subject: 'Thank you, {{firstName}}', body: 'Hi {{firstName}},\n\nThank you for getting in touch. We appreciate it, and will be in contact soon.\n\nBest,' },
  { id: 'introduction', name: 'Introduction', subject: 'Nice to meet you, {{firstName}}', body: 'Hi {{firstName}},\n\nI wanted to introduce myself and see how we can help you.\n\nBest,' },
]);

function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }
function esc(v) { return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function table() { return tableConfig().crmContactUnsubscribes || 'crm_contact_unsubscribes'; }
function fail(status, error, extra = {}) { return { ok: false, status, error, data: null, ...extra }; }
function cleanEmail(v) { const e = text(v).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; }

/** Fill {{name}} blanks from the contact. A blank with no value becomes "there" for firstName, '' otherwise. */
function fillBlanks(str, values) {
  return String(str || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => {
    const v = text(values?.[key]);
    return v || (key === 'firstName' ? 'there' : '');
  });
}

function contactValues(contact) {
  const d = contact?.data || {};
  const first = text(d.first_name || d.firstName || d.firstname || d.name).split(/\s+/)[0];
  const last = text(d.last_name || d.lastName || d.lastname);
  return { firstName: first, lastName: last, email: text(contact?.email) };
}

// ── The unsubscribe link ────────────────────────────────────────────────────

function sign(payload) {
  const secret = String(process.env.SUPABASE_SERVICE_KEY || '').trim() || stateSigningSecret();
  // The prefix keeps a signature made here from being valid anywhere else.
  return crypto.createHmac('sha256', secret).update(`crm-unsubscribe:${payload}`).digest('base64url');
}

function makeUnsubscribeToken({ projectId, email, contactId }) {
  const payload = Buffer.from(JSON.stringify({ p: text(projectId), e: text(email).toLowerCase(), c: text(contactId) })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** → { projectId, email, contactId } or null for anything forged, cut short or malformed. */
function readUnsubscribeToken(token) {
  const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ''));
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const expected = Buffer.from(sign(m[1]));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    const email = cleanEmail(p.e);
    if (!text(p.p) || !email) return null;
    return { projectId: text(p.p), email, contactId: text(p.c) };
  } catch { return null; }
}

function unsubscribeUrl(origin, token) {
  return `${String(origin || '').replace(/\/+$/, '')}/api/public/crm-unsubscribe?t=${enc(token)}`;
}

// ── The unsubscribe list ────────────────────────────────────────────────────

/** { ok, data: true|false } — "could not read" is ok:false, never "not unsubscribed". */
async function isUnsubscribed(email, scope) {
  const addr = cleanEmail(email);
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  if (!addr) return { ok: true, status: 200, data: false };
  if (!supabase.isConfigured()) return fail(503, 'Database is not configured');
  const res = await supabase.sbQuery({ table: table(), query: `select=id&project_id=eq.${enc(scope.projectId)}&email=eq.${enc(addr)}&limit=1` });
  if (!res.ok) {
    // No table means nobody has ever unsubscribed from here, but we cannot RECORD one either; the send refuses separately.
    if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
    return fail(res.status || 500, res.error || 'Failed to read the unsubscribe list');
  }
  return { ok: true, status: 200, data: Array.isArray(res.data) && res.data.length > 0 };
}

async function addUnsubscribe({ projectId, email, contactId, source = 'link', userId = '' }) {
  const addr = cleanEmail(email);
  if (!text(projectId) || !addr) return fail(400, 'An address and a project are needed');
  if (!supabase.isConfigured()) return fail(503, 'Database is not configured');
  const row = { id: nextId('crmunsub'), project_id: text(projectId), owner_user_id: text(userId), email: addr, crm_contact_id: text(contactId), source, created_at: new Date().toISOString() };
  const res = await supabase.sbQuery({
    method: 'POST', table: table(), query: 'on_conflict=project_id,email&select=id',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: [row],
  });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
    return fail(res.status || 500, res.error || 'Failed to save the unsubscribe');
  }
  return { ok: true, status: 200, data: { email: addr } };
}

/** Read the row back for a timeline line: { ok, data: { email, createdAt, source } | null }. */
async function getUnsubscribe(email, scope) {
  const addr = cleanEmail(email);
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  if (!addr) return { ok: true, status: 200, data: null };
  if (!supabase.isConfigured()) return fail(503, 'Database is not configured');
  const res = await supabase.sbQuery({ table: table(), query: `select=*&project_id=eq.${enc(scope.projectId)}&email=eq.${enc(addr)}&limit=1` });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
    return fail(res.status || 500, res.error || 'Failed to read the unsubscribe list');
  }
  const r = Array.isArray(res.data) ? res.data[0] : null;
  return { ok: true, status: 200, data: r ? { email: r.email, createdAt: text(r.created_at), source: text(r.source) } : null };
}

// ── Designed emails from the Builder (SC-1169) ──────────────────────────────

/** The project's designed emails: { ok, data: [{ id, name, subject }] }. Sign-up and password emails are not for contacts, so they are left out. */
async function listDesigns(scope, deps = {}) {
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  // The page-template store, not listEmailTemplates: that one ADDS starter designs to an empty project, and opening a contact must not write.
  const list = deps.listPageTemplates || require('./builderPageTemplatesStore').listPageTemplates;
  // The store THROWS when it cannot confirm the client filter; caught here so it cannot take the contact's whole history down with it.
  const res = await list(1000, scope, { templateKind: 'email' }).catch((err) => ({ ok: false, status: err?.status || 503, error: err?.message }));
  if (!res.ok) return fail(res.status || 500, res.error || 'Failed to read the email designs');
  const data = (res.data || []).filter((t) => !text(t.emailFunction));
  return { ok: true, status: 200, data };
}

function unescapeHtml(v) {
  return v.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }[k]));
}

/** The words of a designed email, for people who read without pictures: links keep their address, pictures their description. */
function designText(html) {
  const plain = html.replace(/^[\s\S]*?<body[^>]*>/i, '')
    .replace(/<img\b[^>]*?\balt="([^"]*)"[^>]*>/gi, '$1')
    .replace(/<a\b[^>]*?\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2: $1')
    .replace(/<br\s*\/?>|<\/(tr|p|h[1-6]|li|div|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return unescapeHtml(plain).replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** One design, filled in for one contact: { ok, data: { name, html, text } }. */
async function renderDesign({ designId, contact, scope }, deps = {}) {
  const listed = await listDesigns(scope, deps);
  if (!listed.ok) return listed;
  const design = listed.data.find((t) => String(t.id) === text(designId));
  if (!design) return fail(404, 'That email design is not in this project any more. Reload and choose again');
  const render = deps.render || require('./builder/email-render').renderBuilderEmailHtml;
  const raw = render(design);
  if (/\{\{\s*\.\w+\s*\}\}/.test(raw)) return fail(400, `The design "${design.name}" has a button with no link, or a blank that only sign-up emails can fill. Fix it in the Builder first`);
  // Values go into HTML, so they are escaped; a name cannot add markup to the email.
  const values = Object.fromEntries(Object.entries(contactValues(contact)).map(([k, v]) => [k, esc(v)]));
  const html = fillBlanks(raw, values);
  const words = designText(html);
  if (!words) return fail(400, `The design "${design.name}" is empty. Add something to it in the Builder first`);
  return { ok: true, status: 200, data: { name: text(design.name), html, text: words } };
}

// ── Composing and sending ───────────────────────────────────────────────────

function composeContactEmail({ subject, body, design, siteName, unsubscribeLink }) {
  const plain = String(design ? design.text : body || '').trim();
  const textBody = `${plain}\n\n--\nYou are receiving this because you are in ${siteName || 'our'} contacts. To stop receiving emails, unsubscribe: ${unsubscribeLink}\n`;
  if (design) {
    const footer = `<p style="margin:0;padding:14px 16px;background:#ffffff;text-align:center;font-family:Arial,Helvetica,sans-serif;color:#587592;font-size:12px;">You are receiving this because you are in ${esc(siteName || 'our')} contacts. <a href="${esc(unsubscribeLink)}">Unsubscribe</a></p>`;
    const end = design.html.lastIndexOf('</body>');
    const html = end < 0 ? design.html + footer : design.html.slice(0, end) + footer + design.html.slice(end);
    return { subject: text(subject), text: textBody, html };
  }
  const paragraphs = plain.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  const html = `<div style="font-family: Arial, Helvetica, sans-serif; color:#18324a; font-size:15px; line-height:1.5;">${paragraphs}`
    + `<hr style="border:none;border-top:1px solid #d6dde4;margin:24px 0 12px;">`
    + `<p style="margin:0; color:#587592; font-size:12px;">You are receiving this because you are in ${esc(siteName || 'our')} contacts. <a href="${esc(unsubscribeLink)}">Unsubscribe</a></p></div>`;
  return { subject: text(subject), text: textBody, html };
}

/**
 * `design` ({ name, html, text } from `renderDesign`) is sent in place of `body`.
 * `deps` lets a test stand in for the mail path and the project name.
 * Returns { ok, status, data: { logged, logError?, tracked, trackError? } } | { ok:false, ... }.
 * `tracked: false` means the email went but its delivery record was not kept (SC-1155).
 */
async function sendContactEmail({ contact, subject, body, design, scope, origin, siteName }, deps = {}) {
  const mail = deps.sendEmail || require('./mailer').sendEmail;
  const to = cleanEmail(contact?.email);
  if (!to) return fail(400, 'This contact has no email address, so there is nothing to send to');
  const cleanSubject = text(subject);
  const cleanBody = String((design ? design.text : body) ?? '').trim();
  if (!cleanSubject) return fail(400, 'Write a subject first');
  if (cleanSubject.length > MAX_SUBJECT) return fail(400, `The subject can be at most ${MAX_SUBJECT} characters`);
  if (!cleanBody) return fail(400, 'Write a message first: it is empty');
  if (!design && cleanBody.length > MAX_BODY) return fail(400, `The message can be at most ${MAX_BODY} characters`);

  // Fail closed: if the list cannot be read, the email is NOT sent.
  const unsub = await (deps.isUnsubscribed || isUnsubscribed)(to, scope);
  if (!unsub.ok) return fail(unsub.status || 503, `The unsubscribe list could not be checked, so nothing was sent: ${unsub.error}`, unsub.notSetUp ? { notSetUp: true } : {});
  if (unsub.data) return fail(409, `${to} has unsubscribed from your emails, so nothing was sent`, { unsubscribed: true });

  const token = makeUnsubscribeToken({ projectId: scope.projectId, email: to, contactId: contact.id });
  const composed = composeContactEmail({ subject: cleanSubject, body: cleanBody, design, siteName, unsubscribeLink: unsubscribeUrl(origin, token) });
  // A reply address StarCaster receives mail for (SC-1163), only when the reply domain is set and the sender has an address to pass the reply on to.
  // Its key is saved BEFORE the email goes: if that fails, the email goes with the staff member's own address, as it did before.
  const domain = deps.replyDomain !== undefined ? deps.replyDomain : emailEvents.replyDomain();
  const staff = cleanEmail(scope.userEmail);
  let replyKey = domain && staff ? emailEvents.newReplyKey() : '';
  let reserved = null;
  if (replyKey) {
    const kept = await (deps.reserveReply || emailEvents.reserveReply)({ contactId: contact.id, email: to, subject: cleanSubject, replyKey, staffEmail: staff }, scope);
    if (kept.ok) reserved = kept.data; else replyKey = '';
  }
  const sent = await mail({
    to, subject: composed.subject, text: composed.text, html: composed.html,
    fromName: siteName || undefined,
    replyTo: replyKey ? emailEvents.replyAddress(replyKey, domain) : text(scope.userEmail) || undefined,
  });
  if (!sent.ok) {
    if (reserved) await (deps.discardReserved || emailEvents.discardReserved)(reserved, scope);
    return fail(sent.status || 502, `The email could not be sent: ${sent.error}`, { code: 'EMAIL_FAILED' });
  }

  // Remember Resend's id for it, so a later "delivered" or "bounced" report can be matched.
  const tracking = reserved
    ? await (deps.attachSent || emailEvents.attachSent)(reserved, sent.data?.id, scope)
    : await (deps.recordSent || emailEvents.recordSent)({ contactId: contact.id, email: to, subject: cleanSubject, resendEmailId: sent.data?.id }, scope);

  const logBody = `Subject: ${cleanSubject}\nTo: ${to}${design ? `\nDesign: ${design.name}` : ''}\n\n${cleanBody}`.slice(0, notesStore.MAX_BODY);
  const logged = await (deps.addNote || notesStore.addNote)(contact.id, { kind: 'email_sent', body: logBody }, scope);
  return {
    ok: true, status: 200, error: '',
    data: {
      ...(logged.ok ? { logged: true } : { logged: false, logError: logged.error }),
      ...(tracking.ok ? { tracked: true } : { tracked: false, trackError: tracking.error }),
    },
  };
}

module.exports = {
  TEMPLATES, MAX_SUBJECT, MAX_BODY, fillBlanks, contactValues, cleanEmail,
  makeUnsubscribeToken, readUnsubscribeToken, unsubscribeUrl,
  listDesigns, renderDesign,
  isUnsubscribed, addUnsubscribe, getUnsubscribe, composeContactEmail, sendContactEmail,
};
