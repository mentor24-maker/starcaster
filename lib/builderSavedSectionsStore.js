'use strict';

const fs = require('fs');
const path = require('path');
const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured: isSupabaseConfigured } = require('./supabase');
const { scopedListQuery, scopedIdQuery, scopedInsertRow, scopedPatchRow } = require('./projectScope');
const { writeJsonAtomic, ensureJsonFile } = require('./localDataFs');
const { rowToBuilderSavedSection, normalizeBuilderSection } = require('./builder');

const STORE_FILE = path.join(__dirname, '..', 'data', 'builder_saved_sections.json');
const SUPPORT_CACHE = new Map();

function t() {
  return tableConfig().builderSavedSections;
}

function ensureFile() {
  ensureJsonFile(STORE_FILE, { savedSections: [] }, { mode: 0o600 });
}

function readStore() {
  try {
    ensureFile();
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { savedSections: [] };
    if (!Array.isArray(parsed.savedSections)) parsed.savedSections = [];
    return parsed;
  } catch {
    return { savedSections: [] };
  }
}

function writeStore(store) {
  ensureFile();
  return writeJsonAtomic(STORE_FILE, store, { mode: 0o600 });
}

function safeText(value, max = 5000) {
  return String(value || '').trim().slice(0, max);
}

function normalizeScope(scope) {
  return {
    projectId: safeText(scope?.projectId || scope?.project_id),
    userId: safeText(scope?.userId || scope?.user_id),
  };
}

function matchesScope(item, scope) {
  const { projectId } = normalizeScope(scope);
  if (!projectId) return true;
  return safeText(item?.projectId || item?.project_id) === projectId;
}

function sanitizeRecord(row) {
  if (!row || typeof row !== 'object') return null;
  const mapped = rowToBuilderSavedSection(row);
  if (!mapped) return null;
  return {
    ...mapped,
    isPrivate: row.isPrivate === true || row.is_private === true,
    projectId: safeText(row.projectId || row.project_id),
    ownerUserId: safeText(row.ownerUserId || row.owner_user_id),
    createdAt: safeText(row.createdAt || row.created_at),
    updatedAt: safeText(row.updatedAt || row.updated_at),
  };
}

function inputToRow(input) {
  const section = normalizeBuilderSection(input?.section);
  if (!section) throw new Error('section is required');
  const row = {
    id: safeText(input?.id, 120) || nextId('saved_section'),
    name: safeText(input?.name, 255),
    section,
  };
  if (input?.isPrivate !== undefined || input?.is_private !== undefined) {
    row.is_private = (input?.isPrivate ?? input?.is_private) === true;
  }
  return row;
}

const SQL_FILE = 'docs/SQL/develop_saved_sections_setup.sql';

// Only a CONFIRMED "no such table" counts as missing: PostgREST PGRST205
// ("Could not find the table ... in the schema cache"), Postgres 42P01
// ("relation ... does not exist"), or a 404. A passing PGRST002 ("Could not
// query the database for the schema cache") also mentions the schema cache and
// used to be read as "table missing" -- cached for the life of the server --
// so every later save went to a file the live site throws away (landmine 15).
function isMissingTableError(errorInput, status) {
  if (status === 404) return true;
  const text = String(errorInput || '').toLowerCase();
  if (text.includes('pgrst002')) return false;
  return (
    text.includes('pgrst205') ||
    text.includes('42p01') ||
    text.includes('could not find the table') ||
    /relation\s+"?[\w.]+"?\s+does not exist/.test(text)
  );
}

// Which home do saved sections have right now?
//   { mode: 'db' }    Supabase is configured and the table is there
//   { mode: 'file' }  no Supabase configured at all (local dev), or the table
//                     is confirmed absent (reads only -- see needsTable)
//   { mode: 'error' } the database could not be asked; NOT remembered
async function resolveBackend() {
  if (!isSupabaseConfigured()) return { mode: 'file', configured: false };
  const table = t();
  if (!table) return { mode: 'file', configured: false };
  if (SUPPORT_CACHE.get(table) === true) return { mode: 'db' };
  if (SUPPORT_CACHE.get(table) === false) return { mode: 'file', configured: true };
  const probe = await sbQuery({ table, query: 'select=id&limit=1' });
  if (probe.ok) {
    SUPPORT_CACHE.set(table, true);
    return { mode: 'db' };
  }
  if (isMissingTableError(probe.error, probe.status)) {
    SUPPORT_CACHE.set(table, false);
    return { mode: 'file', configured: true };
  }
  return { mode: 'error', status: probe.status || 503, error: probe.error };
}

function databaseUnavailable(backend, what) {
  return {
    ok: false,
    status: backend.status && backend.status >= 400 ? backend.status : 503,
    error: `${what}: the database could not be reached just now, so nothing was changed. Try again in a moment.`,
  };
}

function tableMissing(what) {
  return {
    ok: false,
    status: 503,
    error: `${what}: the saved sections table is missing - run ${SQL_FILE}`,
    code: 'TABLES_MISSING',
  };
}

// Writes: the local file is only for a machine with no Supabase at all.
// Returns a failure result to hand back, or null when the file may be used.
function writeGate(backend, what) {
  if (backend.mode === 'error') return databaseUnavailable(backend, what);
  if (backend.mode === 'file' && backend.configured) return tableMissing(what);
  return null;
}

function failedWrite(res, what) {
  return { ok: false, status: res?.status >= 400 ? res.status : 500, error: `${what}: ${res?.error || 'the database refused it'}` };
}

async function listSavedSections(limit = 1000, scope = null) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 1000, 5000));

  const backend = await resolveBackend();
  if (backend.mode === 'error') return databaseUnavailable(backend, 'Could not load saved sections');
  if (backend.mode === 'db') {
    const query = await scopedListQuery(
      t(),
      `select=*&order=updated_at.desc,created_at.desc&limit=${safeLimit}`,
      scope
    );
    const res = await sbQuery({ method: 'GET', table: t(), query });
    if (res.ok) {
      return {
        ok: true,
        status: 200,
        data: (Array.isArray(res.data) ? res.data : []).map(sanitizeRecord).filter(Boolean),
      };
    }
    if (!isMissingTableError(res.error, res.status)) return { ok: false, status: 500, error: res.error };
  }

  const store = readStore();
  const items = store.savedSections
    .map(sanitizeRecord)
    .filter(Boolean)
    .filter((item) => matchesScope(item, scope))
    .sort((a, b) => {
      const at = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const bt = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return bt - at;
    })
    .slice(0, safeLimit);

  return { ok: true, status: 200, data: items };
}

async function createSavedSection(input, scope = null) {
  const now = new Date().toISOString();
  const normalizedScope = normalizeScope(scope);
  let row;
  try {
    row = inputToRow(input);
  } catch (err) {
    return { ok: false, status: 400, error: err.message || 'Invalid saved section' };
  }
  row.id = row.id || nextId('saved_section');

  const backend = await resolveBackend();
  const blocked = writeGate(backend, 'Could not save the section');
  if (blocked) return blocked;
  if (backend.mode === 'db') {
    const scopedRow = await scopedInsertRow(t(), row, scope);
    const res = await sbQuery({
      method: 'POST',
      table: t(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [scopedRow],
    });
    if (res.ok) {
      const created = Array.isArray(res.data) ? res.data[0] : res.data;
      return { ok: true, status: 201, data: sanitizeRecord(created) };
    }
    return failedWrite(res, 'Could not save the section');
  }

  const record = sanitizeRecord({
    ...row,
    projectId: normalizedScope.projectId,
    ownerUserId: normalizedScope.userId,
    createdAt: now,
    updatedAt: now,
  });

  const store = readStore();
  store.savedSections.unshift(record);
  const writeResult = writeStore(store);
  if (writeResult && !writeResult.ok) return { ok: false, status: 500, error: 'Could not persist saved section' };
  return { ok: true, status: 201, data: record };
}

/**
 * Refuse a save made from a copy older than what is stored. Same comparison the
 * page editor uses (isStaleEdit), so there is one rule for "older". A save must
 * carry `expectedUpdatedAt`, or say `unread: true` (a script that writes on
 * purpose without reading first), or `overwrite: true` (the editor's explicit
 * "replace it anyway"). Leaving the date out is never "no opinion".
 * Returns null when the save may go ahead, else the refusal to hand back.
 */
async function staleSaveRefusal(sectionId, scope, options) {
  if (options?.overwrite || options?.unread) return null;
  const expected = String(options?.expectedUpdatedAt || '').trim();
  const current = await getSavedSection(sectionId, scope);
  // Unreadable or missing: leave it to the write itself to report (404 / failure).
  if (!current.ok) return null;
  const live = String(current.data?.updatedAt || '');
  if (!expected) {
    return {
      ok: false,
      status: 409,
      code: 'STALE_EDITOR',
      error: 'This save did not say which version of the section it started from, so nothing was saved. Reload the section, then save again.',
      conflict: { updatedAt: live },
    };
  }
  const { isStaleEdit } = require('./builderPagesStore');
  if (isStaleEdit(expected, live)) {
    return {
      ok: false,
      status: 409,
      code: 'STALE_EDITOR',
      error: 'This section was saved by someone else after you opened it. Reload to see their version, or overwrite it.',
      conflict: { updatedAt: live },
    };
  }
  return null;
}

async function updateSavedSection(id, input, scope = null, options = {}) {
  const sectionId = safeText(id, 120);
  if (!sectionId) return { ok: false, status: 400, error: 'id is required' };

  const refusal = await staleSaveRefusal(sectionId, scope, options);
  if (refusal) return refusal;

  const backend = await resolveBackend();
  const blocked = writeGate(backend, 'Could not save the section');
  if (blocked) return blocked;
  if (backend.mode === 'db') {
    let row;
    try {
      row = await scopedPatchRow(t(), inputToRow({ ...input, id: sectionId }), scope);
    } catch (err) {
      return { ok: false, status: 400, error: err.message || 'Invalid saved section' };
    }
    const query = await scopedIdQuery(t(), `id=eq.${encodeURIComponent(sectionId)}&select=*`, scope);
    const res = await sbQuery({
      method: 'PATCH',
      table: t(),
      query,
      headers: { Prefer: 'return=representation' },
      body: row,
    });
    if (res.ok) {
      const updated = Array.isArray(res.data) ? res.data[0] : res.data;
      if (!updated) return { ok: false, status: 404, error: 'Saved section not found' };
      return { ok: true, status: 200, data: sanitizeRecord(updated) };
    }
    return failedWrite(res, 'Could not save the section');
  }

  const store = readStore();
  const idx = store.savedSections.findIndex((item) => {
    const s = sanitizeRecord(item);
    return safeText(s?.id) === sectionId && matchesScope(item, scope);
  });
  if (idx < 0) return { ok: false, status: 404, error: 'Saved section not found' };

  const existing = sanitizeRecord(store.savedSections[idx]);
  let newSection;
  try {
    newSection = normalizeBuilderSection(input?.section) ?? existing.section;
  } catch {
    newSection = existing.section;
  }

  const updated = {
    ...existing,
    name: input?.name !== undefined ? safeText(input.name, 255) : existing.name,
    section: newSection,
    isPrivate: input?.isPrivate !== undefined ? input.isPrivate === true : existing.isPrivate,
    updatedAt: new Date().toISOString(),
  };

  store.savedSections[idx] = updated;
  const writeResult = writeStore(store);
  if (writeResult && !writeResult.ok) return { ok: false, status: 500, error: 'Could not persist saved section' };
  return { ok: true, status: 200, data: updated };
}

async function getSavedSection(id, scope = null) {
  const sectionId = safeText(id, 120);
  if (!sectionId) return { ok: false, status: 400, error: 'id is required' };

  const backend = await resolveBackend();
  if (backend.mode === 'error') return databaseUnavailable(backend, 'Could not load the saved section');
  if (backend.mode === 'db') {
    const query = await scopedIdQuery(t(), `id=eq.${encodeURIComponent(sectionId)}&select=*&limit=1`, scope);
    const res = await sbQuery({ method: 'GET', table: t(), query });
    if (res.ok) {
      const found = Array.isArray(res.data) ? res.data[0] : res.data;
      if (!found) return { ok: false, status: 404, error: 'Saved section not found' };
      return { ok: true, status: 200, data: sanitizeRecord(found) };
    }
    if (!isMissingTableError(res.error, res.status)) return { ok: false, status: res.status || 500, error: res.error };
  }

  const store = readStore();
  const match = store.savedSections.find((item) => {
    const s = sanitizeRecord(item);
    return safeText(s?.id) === sectionId && matchesScope(item, scope);
  });
  if (!match) return { ok: false, status: 404, error: 'Saved section not found' };
  return { ok: true, status: 200, data: sanitizeRecord(match) };
}

async function deleteSavedSection(id, scope = null) {
  const sectionId = safeText(id, 120);
  if (!sectionId) return { ok: false, status: 400, error: 'id is required' };

  const backend = await resolveBackend();
  const blocked = writeGate(backend, 'Could not delete the section');
  if (blocked) return blocked;
  if (backend.mode === 'db') {
    const query = await scopedIdQuery(t(), `id=eq.${encodeURIComponent(sectionId)}&select=*`, scope);
    const res = await sbQuery({
      method: 'DELETE',
      table: t(),
      query,
      headers: { Prefer: 'return=representation' },
    });
    if (res.ok) {
      const removed = Array.isArray(res.data) ? res.data[0] : res.data;
      if (!removed) return { ok: false, status: 404, error: 'Saved section not found' };
      return { ok: true, status: 200, data: sanitizeRecord(removed) };
    }
    return failedWrite(res, 'Could not delete the section');
  }

  const store = readStore();
  const idx = store.savedSections.findIndex((item) => {
    const s = sanitizeRecord(item);
    return safeText(s?.id) === sectionId && matchesScope(item, scope);
  });
  if (idx < 0) return { ok: false, status: 404, error: 'Saved section not found' };

  const [removed] = store.savedSections.splice(idx, 1);
  const writeResult = writeStore(store);
  if (writeResult && !writeResult.ok) return { ok: false, status: 500, error: 'Could not delete the section: the local file could not be written' };
  return { ok: true, status: 200, data: sanitizeRecord(removed) };
}

module.exports = {
  listSavedSections,
  getSavedSection,
  createSavedSection,
  updateSavedSection,
  deleteSavedSection,
  // The row mapper, for reading another project's sections that were shared
  // with this one (lib/builderProjectSharesStore.js).
  rowToSavedSection: sanitizeRecord,
};
