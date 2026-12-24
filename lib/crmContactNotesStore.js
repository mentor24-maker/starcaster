'use strict';

/**
 * Hand-typed entries on a CRM contact's timeline (SC-1140): notes, calls and
 * emails logged by hand. Supabase only — a data/*.json fallback would vanish on
 * Vercel (landmine 6), and a refusal comes back as `{ ok: false }` (landmine 15).
 * Every function returns `{ ok, status, data, error }`.
 */

const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured } = require('./supabase');
const { isMissingTable } = require('./missingTable');

const KINDS = ['note', 'call', 'email_sent', 'email_received'];
const MAX_BODY = 4000;

function t() { return tableConfig().crmContactNotes || 'crm_contact_notes'; }
function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }

function sanitize(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: text(row.id),
    crmContactId: text(row.crm_contact_id),
    kind: KINDS.includes(row.kind) ? row.kind : 'note',
    body: text(row.body),
    occurredAt: text(row.occurred_at) || text(row.created_at),
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
  };
}

const NOT_SET_UP = 'Hand-typed history is not set up on this site yet';

function gate(scope) {
  if (!text(scope?.projectId)) return { ok: false, status: 400, error: 'No project is selected', data: null };
  if (!isConfigured()) return { ok: false, status: 503, error: 'Database is not configured', data: null };
  return null;
}

async function listNotesForContact(contactId, scope, limit = 500) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const id = text(contactId);
  if (!id) return { ok: false, status: 400, error: 'contactId is required', data: [] };
  const cap = Math.max(1, Math.min(Number(limit) || 500, 2000));
  const res = await sbQuery({
    table: t(),
    query: `select=*&crm_contact_id=eq.${enc(id)}&project_id=eq.${enc(scope.projectId)}&order=occurred_at.desc&limit=${cap}`,
  });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return { ok: false, status: res.status || 500, error: NOT_SET_UP, notSetUp: true, data: [] };
    return { ok: false, status: res.status || 500, error: res.error || 'Failed to read notes', data: [] };
  }
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitize).filter(Boolean) };
}

async function addNote(contactId, input, scope, { id: fixedId = '' } = {}) {
  const id = text(contactId);
  const body = text(input?.body);
  const kind = text(input?.kind) || 'note';
  if (!text(scope?.projectId)) return { ok: false, status: 400, error: 'No project is selected', data: null };
  if (!id) return { ok: false, status: 400, error: 'contactId is required', data: null };
  if (!KINDS.includes(kind)) return { ok: false, status: 400, error: `kind must be one of ${KINDS.join(', ')}`, data: null };
  if (!body) return { ok: false, status: 400, error: 'Write something first: the note is empty', data: null };
  if (body.length > MAX_BODY) return { ok: false, status: 400, error: `A note can be at most ${MAX_BODY} characters`, data: null };
  let occurredAt = new Date().toISOString();
  if (input?.occurredAt) {
    const ms = Date.parse(String(input.occurredAt));
    if (!Number.isFinite(ms)) return { ok: false, status: 400, error: 'occurredAt must be a date and time', data: null };
    occurredAt = new Date(ms).toISOString();
  }
  const refused = gate(scope); // after the cheap checks, so a bad request is a 400 whatever the database is doing
  if (refused) return refused;
  const row = {
    id: text(fixedId) || nextId('crmnote'),
    project_id: text(scope.projectId),
    owner_user_id: text(scope.userId),
    crm_contact_id: id,
    kind,
    body,
    occurred_at: occurredAt,
    created_by: text(scope.userEmail),
    created_at: new Date().toISOString(),
  };
  const res = await sbQuery({ method: 'POST', table: t(), query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) {
    if (isMissingTable(res.error, res.raw)) return { ok: false, status: 503, error: `${NOT_SET_UP}, so this entry could not be saved`, notSetUp: true, data: null };
    return { ok: false, status: res.status || 500, error: res.error || 'Failed to save the note', data: null };
  }
  const saved = sanitize(Array.isArray(res.data) ? res.data[0] : res.data);
  if (!saved) return { ok: false, status: 500, error: 'The note was written but could not be read back', data: null };
  return { ok: true, status: 201, data: saved };
}

/**
 * addNote under an id the CALLER chose (never one a request supplied), so doing
 * the same thing twice writes once: an email reply retried by Resend is one entry.
 */
async function addNoteOnce(contactId, input, scope, id) {
  const fixed = text(id);
  if (!fixed) return { ok: false, status: 400, error: 'An id is needed', data: null };
  const refused = gate(scope);
  if (refused) return refused;
  const found = await sbQuery({ table: t(), query: `select=id&id=eq.${enc(fixed)}&project_id=eq.${enc(scope.projectId)}&limit=1` });
  if (!found.ok) {
    if (isMissingTable(found.error, found.raw)) return { ok: false, status: 503, error: `${NOT_SET_UP}, so this entry could not be saved`, notSetUp: true, data: null };
    return { ok: false, status: found.status || 500, error: found.error || 'Failed to look the entry up', data: null };
  }
  if (Array.isArray(found.data) && found.data.length) return { ok: true, status: 200, data: { id: fixed, existing: true } };
  return addNote(contactId, input, scope, { id: fixed });
}

async function deleteNote(contactId, noteId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE',
    table: t(),
    query: `id=eq.${enc(text(noteId))}&crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return { ok: false, status: res.status || 500, error: res.error || 'Failed to delete the note', data: null };
  const gone = Array.isArray(res.data) ? res.data.length : 0;
  if (!gone) return { ok: false, status: 404, error: 'That entry does not exist on this contact', data: null };
  return { ok: true, status: 200, data: { deleted: true } };
}

/** Remove every entry a contact holds, within the project: called when the contact is deleted. */
async function deleteNotesForContact(contactId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE',
    table: t(),
    query: `crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return { ok: false, status: res.status || 500, error: res.error || 'Failed to delete the notes', data: null };
  return { ok: true, status: 200, data: { deleted: Array.isArray(res.data) ? res.data.length : 0 } };
}

module.exports = { NOT_SET_UP, KINDS, deleteNotesForContact, MAX_BODY, listNotesForContact, addNote, addNoteOnce, deleteNote };
