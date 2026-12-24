'use strict';

/**
 * What happened to an email the CRM sent (SC-1155, slice 1 of 3): delivered or
 * bounced. Resend reports it to the webhook (routes/inboundEmail.js), already
 * signature-checked by lib/resendInbound.js, which hands the event here.
 *
 * `crm_contact_emails` (docs/SQL/crm_contact_emails.sql) holds one row per email
 * sent from a contact's Send email box, found again by Resend's id. The bounce
 * mark is read BY ADDRESS, like unsubscribes, so deleting and re-adding a
 * contact does not lose it.
 *
 * Supabase only (landmine 6); a refusal is `{ ok: false }` (landmine 15).
 */

const crypto = require('crypto');
const { nextId } = require('../routes/http');
const supabase = require('./supabase');
const { isMissingTable } = require('./missingTable');

const EVENT_TYPES = Object.freeze(['email.delivered', 'email.bounced', 'email.opened']);
// Opens: the columns come from docs/SQL/crm_contact_email_opens.sql (SC-1162). Keep this many delivery ids per email to spot a repeat.
const OPEN_IDS_KEPT = 50;
const NOT_SET_UP = 'Email delivery tracking is not set up on this site yet';

function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }
function table() { return supabase.tableConfig().crmContactEmails || 'crm_contact_emails'; }
function fail(status, error, extra = {}) { return { ok: false, status, error, data: null, ...extra }; }
function address(v) { return text(v).toLowerCase(); }
function isoOrNow(v) { const ms = Date.parse(String(v || '')); return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString(); }
function ms(v) { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; }

// ── Reply addresses (SC-1163) ───────────────────────────────────────────────
// A CRM email's Reply address can be one StarCaster receives mail for, so a
// contact's reply can be put on their timeline. It is `r-<32 hex>@<domain>`: the
// random key is saved on the email's row, and the domain is configuration.
// Unset, nothing here runs and CRM email goes out as it always did.
const REPLY_DOMAIN_ENV = 'CRM_REPLY_DOMAIN';
const REPLY_LOCAL_RE = /^r-([0-9a-f]{32})$/;

/** The domain replies come back to, lower-case, or '' when not set (or not a domain). */
function replyDomain(env = process.env) {
  const d = text(env[REPLY_DOMAIN_ENV]).toLowerCase().replace(/^@/, '');
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d) ? d : '';
}
function newReplyKey() { return crypto.randomBytes(16).toString('hex'); }
function replyAddress(key, domain) { return `r-${text(key).toLowerCase()}@${text(domain).toLowerCase()}`; }
/** The key inside a reply address on `domain`; '' for any other address. */
function readReplyAddress(addr, domain) {
  const a = address(addr);
  const at = a.lastIndexOf('@');
  if (at < 1 || !domain || a.slice(at + 1) !== text(domain).toLowerCase()) return '';
  const m = REPLY_LOCAL_RE.exec(a.slice(0, at));
  return m ? m[1] : '';
}

/** Postgres 42703 (undefined column) or PostgREST PGRST204 (column not in the schema cache), by code only. */
function isMissingColumn(raw) {
  const code = String(raw?.code || '');
  return code === '42703' || code === 'PGRST204';
}

/** { ok, data: [rows] } for these reply keys. Raw rows: the caller needs project_id and owner_user_id. */
async function findByReplyKeys(keys) {
  const list = [...new Set((keys || []).map(text).filter((k) => /^[0-9a-f]{32}$/.test(k)))];
  if (!list.length) return { ok: true, status: 200, data: [] };
  if (!supabase.isConfigured()) return fail(503, 'Database is not configured');
  const res = await supabase.sbQuery({ table: table(), query: `select=*&reply_key=in.(${list.map(enc).join(',')})&limit=${list.length}` });
  if (!res.ok) {
    // No table or column: no email can carry a reply address yet, so the key matches nothing.
    // Only the database SAYING so counts: any other failure (a timeout, a 5xx) may echo the request, which names reply_key too, and must be retried, not dropped.
    if (isMissingTable(res.error, res.raw) || isMissingColumn(res.raw)) return { ok: true, status: 200, data: [] };
    return fail(res.status === 503 ? 503 : 500, res.error || 'Failed to look the reply address up');
  }
  return { ok: true, status: 200, data: Array.isArray(res.data) ? res.data : [] };
}

function sanitize(r) {
  return {
    id: text(r.id), crmContactId: text(r.crm_contact_id), email: text(r.email), subject: text(r.subject),
    resendEmailId: text(r.resend_email_id), sentAt: text(r.sent_at),
    deliveredAt: text(r.delivered_at), bouncedAt: text(r.bounced_at), bounceReason: text(r.bounce_reason),
    firstOpenedAt: text(r.first_opened_at), openCount: Number(r.open_count) || 0,
  };
}

function gate(scope) {
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  if (!supabase.isConfigured()) return fail(503, 'Database is not configured');
  return null;
}

function failure(res, what) {
  if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
  return fail(res.status || 500, res.error || what);
}

/** Resend's bounce details in plain words for a person reading a timeline. */
function bounceReason(bounce) {
  const type = text(bounce?.type).toLowerCase();
  const plain = type === 'permanent' ? 'The address does not exist or does not accept email.'
    : type === 'transient' ? 'The email could not be delivered for now (for example a full mailbox or a server that was down).'
      : 'The email came back and the mail server did not say why.';
  const said = text(bounce?.message);
  return (said ? `${plain} The mail server said: ${said}` : plain).slice(0, 600);
}

/** Save the row for an email that was just sent. The row is read back; an insert that "worked" is not proof. */
async function recordSent({ contactId, email, subject, resendEmailId, replyKey = '', staffEmail = '' }, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const addr = address(email);
  const rid = text(resendEmailId);
  if (!rid) return fail(502, 'the mail provider did not give an id for the email, so its delivery cannot be followed');
  if (!addr) return fail(400, 'An address is needed');
  const row = {
    id: nextId('crmmail'), project_id: text(scope.projectId), owner_user_id: text(scope.userId),
    crm_contact_id: text(contactId), email: addr, subject: text(subject).slice(0, 300), resend_email_id: rid,
    sent_at: new Date().toISOString(), created_at: new Date().toISOString(),
    // Only when this email carried a reply address (SC-1163); the columns exist once docs/SQL/crm_contact_email_replies.sql has run.
    ...(text(replyKey) ? { reply_key: text(replyKey), reply_to_email: address(staffEmail) } : {}),
  };
  const res = await supabase.sbQuery({ method: 'POST', table: table(), query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) return failure(res, 'Failed to save the delivery record');
  const saved = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!saved || text(saved.project_id) !== row.project_id || (row.owner_user_id && !text(saved.owner_user_id))) {
    return fail(500, 'The delivery record was written but came back without its project or owner');
  }
  return { ok: true, status: 201, error: '', data: sanitize(saved) };
}

const PENDING_PREFIX = 'pending-';

/**
 * Save an email's reply key BEFORE the email is sent (SC-1163), so a reply can never arrive for a key nobody kept.
 * Resend's id is not known yet, so the row carries a placeholder until attachSent fills it in.
 * { ok, data: { id } }. Any refusal means: send without a reply address.
 */
async function reserveReply({ contactId, email, subject, replyKey, staffEmail }, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const addr = address(email);
  if (!addr) return fail(400, 'An address is needed');
  if (!/^[0-9a-f]{32}$/.test(text(replyKey)) || !address(staffEmail)) return fail(400, 'A reply key and the staff address are needed');
  const row = {
    id: nextId('crmmail'), project_id: text(scope.projectId), owner_user_id: text(scope.userId),
    crm_contact_id: text(contactId), email: addr, subject: text(subject).slice(0, 300),
    resend_email_id: `${PENDING_PREFIX}${text(replyKey)}`,
    sent_at: new Date().toISOString(), created_at: new Date().toISOString(),
    reply_key: text(replyKey), reply_to_email: address(staffEmail),
  };
  const res = await supabase.sbQuery({ method: 'POST', table: table(), query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) return failure(res, 'Failed to save the reply address');
  const saved = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!saved || text(saved.project_id) !== row.project_id || text(saved.reply_key) !== row.reply_key || (row.owner_user_id && !text(saved.owner_user_id))) {
    return fail(500, 'The reply address was written but came back without its project, owner or key');
  }
  return { ok: true, status: 201, error: '', data: { id: row.id } };
}

/** Put Resend's id on a reserved row once the email has gone, and read it back. */
async function attachSent(reserved, resendEmailId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const rid = text(resendEmailId);
  if (!rid) return fail(502, 'the mail provider did not give an id for the email, so its delivery cannot be followed');
  const res = await supabase.sbQuery({
    method: 'PATCH', table: table(), query: `id=eq.${enc(reserved.id)}&project_id=eq.${enc(scope.projectId)}&select=*`,
    headers: { Prefer: 'return=representation' }, body: { resend_email_id: rid },
  });
  if (!res.ok) return failure(res, 'Failed to save the delivery record');
  const saved = Array.isArray(res.data) ? res.data[0] : null;
  if (!saved || text(saved.resend_email_id) !== rid) return fail(500, 'The delivery record was written but could not be read back');
  return { ok: true, status: 200, error: '', data: sanitize(saved) };
}

/** Take back a reserved row for an email that was never sent. Best effort: a leftover row only holds an unused key. */
async function discardReserved(reserved, scope) {
  if (!reserved?.id || !text(scope?.projectId)) return { ok: false };
  return supabase.sbQuery({ method: 'DELETE', table: table(), query: `id=eq.${enc(reserved.id)}&project_id=eq.${enc(scope.projectId)}&resend_email_id=like.${PENDING_PREFIX}*` });
}

/**
 * Apply one Resend event. Returns { ok, status, data: { outcome, why? } }.
 * An email the CRM did not send, or a repeat, changes nothing and is still ok.
 * Only a database that could not be asked is not ok, so Resend tries again.
 */
async function applyOpen(row, event, deliveryId) {
  // Columns missing on this site's database: nothing can be kept, and a retry would not help.
  if (!('open_count' in row)) return { ok: true, status: 200, data: { outcome: 'ignored', why: 'open tracking is not set up on this site yet' } };
  let current = row;
  // A second open racing this one changes the count under us: read again and retry, a few times.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = Array.isArray(current.open_event_ids) ? current.open_event_ids : [];
    if (deliveryId && seen.includes(deliveryId)) return { ok: true, status: 200, data: { outcome: 'duplicate' } };
    const count = Number(current.open_count) || 0;
    const body = {
      open_count: count + 1,
      open_event_ids: deliveryId ? [...seen, deliveryId].slice(-OPEN_IDS_KEPT) : seen,
      ...(text(current.first_opened_at) ? {} : { first_opened_at: isoOrNow(event.created_at) }),
    };
    const patched = await supabase.sbQuery({
      method: 'PATCH', table: table(), query: `id=eq.${enc(current.id)}&open_count=eq.${count}&select=*`,
      headers: { Prefer: 'return=representation' }, body,
    });
    if (!patched.ok) return fail(patched.status === 503 ? 503 : 500, patched.error || 'Failed to save the open');
    if (Array.isArray(patched.data) && patched.data.length) {
      if (Number(patched.data[0].open_count) !== count + 1) return fail(500, 'The open was written but could not be read back');
      return { ok: true, status: 200, data: { outcome: 'opened' } };
    }
    const again = await supabase.sbQuery({ table: table(), query: `select=*&id=eq.${enc(current.id)}&limit=1` });
    if (!again.ok) return fail(again.status === 503 ? 503 : 500, again.error || 'Failed to look the email up');
    current = Array.isArray(again.data) ? again.data[0] : null;
    if (!current) return { ok: true, status: 200, data: { outcome: 'ignored', why: 'the email record is gone' } };
  }
  return fail(503, 'The open could not be saved because the record kept changing; Resend will try again');
}

async function applyEvent(event, { deliveryId = '' } = {}) {
  const type = text(event?.type);
  if (!EVENT_TYPES.includes(type)) return { ok: true, status: 200, data: { outcome: 'ignored', why: `event type "${type}" is not tracked` } };
  const rid = text(event?.data?.email_id);
  // Nothing to match it to, so nothing the CRM sent: acknowledged, as any email it did not send is.
  if (!rid) return { ok: true, status: 200, data: { outcome: 'ignored', why: `the ${type} event carries no email_id` } };
  if (!supabase.isConfigured()) return fail(503, 'Database is not configured');

  const found = await supabase.sbQuery({ table: table(), query: `select=*&resend_email_id=eq.${enc(rid)}&limit=1` });
  if (!found.ok) {
    // No table: the CRM cannot have recorded anything, so there is nothing to match and nothing to retry.
    if (isMissingTable(found.error, found.raw)) return { ok: true, status: 200, data: { outcome: 'ignored', why: NOT_SET_UP } };
    return fail(found.status === 503 ? 503 : 500, found.error || 'Failed to look the email up');
  }
  const row = Array.isArray(found.data) ? found.data[0] : null;
  if (!row) return { ok: true, status: 200, data: { outcome: 'ignored', why: 'not an email the CRM sent' } };

  if (type === 'email.opened') return applyOpen(row, event, text(deliveryId));

  const bounced = type === 'email.bounced';
  const col = bounced ? 'bounced_at' : 'delivered_at';
  if (text(row[col])) return { ok: true, status: 200, data: { outcome: 'duplicate' } };

  const body = bounced
    ? { bounced_at: isoOrNow(event.created_at), bounce_reason: bounceReason(event.data?.bounce) }
    : { delivered_at: isoOrNow(event.created_at) };
  // Only a row still empty: a second copy of the event, racing the first, writes nothing.
  const patched = await supabase.sbQuery({
    method: 'PATCH', table: table(), query: `id=eq.${enc(row.id)}&${col}=is.null&select=*`,
    headers: { Prefer: 'return=representation' }, body,
  });
  if (!patched.ok) return fail(patched.status === 503 ? 503 : 500, patched.error || 'Failed to save the delivery result');
  if (!Array.isArray(patched.data) || !patched.data.length) return { ok: true, status: 200, data: { outcome: 'duplicate' } };
  if (!text(patched.data[0][col])) return fail(500, 'The delivery result was written but could not be read back');
  return { ok: true, status: 200, data: { outcome: bounced ? 'bounced' : 'delivered' } };
}

/** { ok, data: [emails of one contact, newest first] } for the timeline. */
async function listForContact(contactId, scope, limit = 500) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const res = await supabase.sbQuery({
    table: table(),
    query: `select=*&crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&order=sent_at.desc&limit=${Math.max(1, Math.min(Number(limit) || 500, 2000))}`,
  });
  if (!res.ok) return { ...failure(res, 'Failed to read delivery results'), data: [] };
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitize) };
}

/**
 * Did the LAST email to this address bounce? { ok, data: { email, at, reason } | null }.
 * "Last" means the latest delivered or bounced result: a later delivery clears it.
 */
async function getBounce(email, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const addr = address(email);
  if (!addr) return { ok: true, status: 200, data: null };
  const res = await supabase.sbQuery({
    table: table(),
    query: `select=*&project_id=eq.${enc(scope.projectId)}&email=eq.${enc(addr)}&or=(bounced_at.not.is.null,delivered_at.not.is.null)&limit=200`,
  });
  if (!res.ok) return failure(res, 'Failed to read delivery results');
  let latest = null;
  for (const r of (Array.isArray(res.data) ? res.data : []).map(sanitize)) {
    const at = r.deliveredAt && ms(r.deliveredAt) > ms(r.bouncedAt) ? r.deliveredAt : r.bouncedAt || r.deliveredAt;
    if (!latest || ms(at) > ms(latest.at)) latest = { at, bounced: !(r.deliveredAt && ms(r.deliveredAt) > ms(r.bouncedAt)), reason: r.bounceReason };
  }
  return { ok: true, status: 200, data: latest && latest.bounced ? { email: addr, at: latest.at, reason: latest.reason } : null };
}

module.exports = { REPLY_DOMAIN_ENV, replyDomain, newReplyKey, replyAddress, readReplyAddress, findByReplyKeys, EVENT_TYPES, NOT_SET_UP, bounceReason, recordSent, reserveReply, attachSent, discardReserved, applyEvent, listForContact, getBounce };
