'use strict';

/**
 * Who changed what on a CRM record, with the old and new value (SC-1157).
 * One row per field that really changed. Slice 1 records contacts; the kind and
 * id columns let deals and follow-ups use the same table (SC-1165).
 *
 * Supabase only — a data/*.json fallback would vanish on Vercel (landmine 6).
 * Every function returns `{ ok, status, data, error }`. Writing a change is
 * best-effort for the CALLER: `recordChanges` never throws, and the contact save
 * that triggered it does not depend on it.
 */

const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured } = require('./supabase');
const { isMissingTable } = require('./missingTable');

const KINDS = ['contact', 'deal', 'task'];
const MAX_VALUE = 500;

function t() { return tableConfig().crmChanges || 'crm_changes'; }
function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }

const NOT_SET_UP = 'Change history is not set up on this site yet';

/** A value as a person would read it: lists joined, objects as JSON, blank as empty. */
function show(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(show).join(', ');
  if (typeof value === 'object') { try { return JSON.stringify(value); } catch { return ''; } }
  return String(value).trim();
}

function clip(value) {
  const s = show(value);
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE - 1)}…` : s;
}

function sanitize(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: text(row.id),
    crmContactId: text(row.crm_contact_id),
    recordKind: KINDS.includes(row.record_kind) ? row.record_kind : 'contact',
    recordId: text(row.record_id),
    action: text(row.action) || 'updated',
    field: text(row.field),
    oldValue: text(row.old_value),
    newValue: text(row.new_value),
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
  };
}

function gate(scope) {
  if (!text(scope?.projectId)) return { ok: false, status: 400, error: 'No project is selected', data: null };
  if (!isConfigured()) return { ok: false, status: 503, error: 'Database is not configured', data: null };
  return null;
}

/**
 * Which fields differ between two contacts: [{ field, oldValue, newValue }].
 * Pure. Looks at email, source, tags and each key inside `data`; a value that
 * reads the same both ways (a blank and a missing key) is not a change.
 */
function diffContact(before, after) {
  const out = [];
  const push = (field, a, b) => {
    const oldValue = show(a);
    const newValue = show(b);
    if (oldValue !== newValue) out.push({ field, oldValue, newValue });
  };
  push('Email', before?.email, after?.email);
  push('Source', before?.source, after?.source);
  push('Tags', before?.tags, after?.tags);
  const a = before?.data && typeof before.data === 'object' ? before.data : {};
  const b = after?.data && typeof after.data === 'object' ? after.data : {};
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])]) push(fieldLabel(key), a[key], b[key]);
  return out;
}

/** `first_name` -> `First name`, the way the contact form shows it. */
function fieldLabel(key) {
  const s = String(key || '').replace(/[_-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Field';
}

/** Write one row per change. Returns { ok, status, data: { recorded }, error }. */
async function recordChanges(contactId, changes, scope, extra = {}) {
  const list = Array.isArray(changes) ? changes : [];
  const id = text(contactId);
  if (!list.length) return { ok: true, status: 200, data: { recorded: 0 } };
  if (!id) return { ok: false, status: 400, error: 'contactId is required', data: null };
  const refused = gate(scope);
  if (refused) return refused;
  const now = new Date().toISOString();
  const kind = KINDS.includes(extra.recordKind) ? extra.recordKind : 'contact';
  const rows = list.map((c) => ({
    id: nextId('crmchg'),
    project_id: text(scope.projectId),
    owner_user_id: text(scope.userId),
    crm_contact_id: id,
    record_kind: kind,
    record_id: text(extra.recordId) || id,
    action: text(extra.action) || 'updated',
    field: text(c.field).slice(0, 200),
    old_value: clip(c.oldValue),
    new_value: clip(c.newValue),
    created_by: text(scope.userEmail),
    created_at: now,
  }));
  const res = await sbQuery({ method: 'POST', table: t(), query: 'select=id', headers: { Prefer: 'return=representation' }, body: rows });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return { ok: false, status: 503, error: NOT_SET_UP, notSetUp: true, data: null };
    return { ok: false, status: res.status || 500, error: res.error || 'Failed to record the changes', data: null };
  }
  return { ok: true, status: 201, data: { recorded: rows.length } };
}

/**
 * Record one thing that happened to a deal or follow-up (SC-1165): `summary` is
 * the whole line the timeline shows ("Removed the card X from the sales board").
 * Best effort by design: the change it describes is already made, so a refusal is
 * logged with its reason and never throws or undoes anything, and nothing is
 * invented. Returns true only when a row was written.
 */
async function recordEvent(contactId, event, scope) {
  const label = `${event && event.recordKind || 'record'} ${event && event.recordId || ''}`.trim();
  try {
    const summary = text(event && event.summary);
    if (!summary) return false;
    const res = await recordChanges(contactId, [{ field: summary, oldValue: '', newValue: '' }], scope, event);
    if (!res.ok) {
      // A site without the table yet records nothing, and that is expected.
      if (!res.notSetUp) console.error(`[crm] ${label} changed but its change history was not recorded: ${res.error}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[crm] ${label} changed but its change history was not recorded: ${err && err.message}`);
    return false;
  }
}

/** A record's title cut to fit inside a history sentence (the whole sentence must fit `field`'s 200 characters). */
function shortTitle(title, max = 80) {
  const t = text(title);
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

async function listChangesForContact(contactId, scope, limit = 500) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const id = text(contactId);
  if (!id) return { ok: false, status: 400, error: 'contactId is required', data: [] };
  const cap = Math.max(1, Math.min(Number(limit) || 500, 2000));
  const res = await sbQuery({
    table: t(),
    query: `select=*&crm_contact_id=eq.${enc(id)}&project_id=eq.${enc(scope.projectId)}&order=created_at.desc&limit=${cap}`,
  });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return { ok: false, status: res.status || 500, error: NOT_SET_UP, notSetUp: true, data: [] };
    return { ok: false, status: res.status || 500, error: res.error || 'Failed to read the changes', data: [] };
  }
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitize).filter(Boolean) };
}

/** Remove every change a contact holds, within the project: called when the contact is deleted. */
async function deleteChangesForContact(contactId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE',
    table: t(),
    query: `crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return { ok: true, status: 200, notSetUp: true, data: { deleted: 0 } };
    return { ok: false, status: res.status || 500, error: res.error || 'Failed to delete the changes', data: null };
  }
  return { ok: true, status: 200, data: { deleted: Array.isArray(res.data) ? res.data.length : 0 } };
}

module.exports = { NOT_SET_UP, KINDS, diffContact, fieldLabel, recordChanges, recordEvent, shortTitle, listChangesForContact, deleteChangesForContact };
