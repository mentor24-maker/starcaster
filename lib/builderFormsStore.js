'use strict';

const fs = require('fs');
const path = require('path');
const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured: isSupabaseConfigured } = require('./supabase');
const { scopedListQuery, scopedIdQuery, scopedInsertRow, scopedPatchRow } = require('./projectScope');
const { writeJsonAtomic, ensureJsonFile } = require('./localDataFs');

const STORE_FILE = path.join(__dirname, '..', 'data', 'builder_forms.json');
const SUPPORT_CACHE = new Map();

function t() {
  return tableConfig().builderForms;
}

function ensureFile() {
  return ensureJsonFile(STORE_FILE, { forms: [] }, { mode: 0o600 });
}

function readStore() {
  try {
    ensureFile();
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { forms: [] };
    if (!Array.isArray(parsed.forms)) parsed.forms = [];
    return parsed;
  } catch {
    return { forms: [] };
  }
}

function writeStore(store) {
  const ensured = ensureFile();
  if (ensured && ensured.ok === false) return ensured;
  return writeJsonAtomic(STORE_FILE, store, { mode: 0o600 });
}

function safeText(value) {
  return String(value || '').trim();
}

function normalizeScope(scope) {
  return {
    projectId: safeText(scope?.projectId || scope?.project_id),
    userId: safeText(scope?.userId || scope?.user_id),
  };
}

function matchesScope(form, scope) {
  const { projectId } = normalizeScope(scope);
  if (!projectId) return true;
  const rowProjectId = safeText(form?.projectId || form?.project_id);
  return rowProjectId === projectId;
}

function sanitize(input) {
  if (!input || typeof input !== 'object') return null;
  return {
    id: String(input.id || ''),
    projectId: safeText(input.projectId || input.project_id),
    ownerUserId: safeText(input.ownerUserId || input.owner_user_id),
    name: String(input.name || ''),
    formType: String(input.formType || input.form_type || ''),
    contactType: String(input.contactType || input.contact_type || 'lead').trim() || 'lead',
    leadMagnetType: String(input.leadMagnetType || input.lead_magnet_type || ''),
    leadMagnetId: String(input.leadMagnetId || input.lead_magnet_id || ''),
    ctaId: String(input.ctaId || input.cta_id || ''),
    heading: String(input.heading || ''),
    submitLabel: String(input.submitLabel || input.submit_label || ''),
    successMessage: String(input.successMessage || input.success_message || ''),
    errorMessage: String(input.errorMessage || input.error_message || ''),
    accentColor: String(input.accentColor || input.accent_color || ''),
    matchLandingColor: Boolean(input.matchLandingColor ?? input.match_landing_color),
    landingColorMode: String(input.landingColorMode || input.landing_color_mode || ''),
    useLandingBackground: Boolean(input.useLandingBackground ?? input.use_landing_background),
    fields: Array.isArray(input.fields)
      ? input.fields.map((field) => ({
          key: String(field?.key || ''),
          label: String(field?.label || ''),
          type: String(field?.type || 'text'),
          required: Boolean(field?.required),
        }))
      : [],
    createdAt: String(input.createdAt || input.created_at || ''),
    updatedAt: String(input.updatedAt || input.updated_at || ''),
  };
}

function inputToRow(input) {
  const form = sanitize(input);
  if (!form) return null;
  return {
    id: safeText(form.id),
    name: safeText(form.name),
    form_type: safeText(form.formType),
    contact_type: safeText(form.contactType) || 'lead',
    lead_magnet_type: safeText(form.leadMagnetType),
    lead_magnet_id: safeText(form.leadMagnetId),
    cta_id: safeText(form.ctaId),
    heading: safeText(form.heading),
    submit_label: safeText(form.submitLabel),
    success_message: safeText(form.successMessage),
    error_message: safeText(form.errorMessage),
    accent_color: safeText(form.accentColor),
    match_landing_color: Boolean(form.matchLandingColor),
    landing_color_mode: safeText(form.landingColorMode),
    use_landing_background: Boolean(form.useLandingBackground),
    fields: Array.isArray(form.fields) ? form.fields : [],
  };
}

// Only a CONFIRMED absence of the table counts (PostgREST PGRST205, Postgres
// 42P01, or their exact wording). A missing COLUMN says `column "x" of relation
// "t" does not exist` and a permission or constraint refusal says other things:
// none of those are the table being absent, and falling back to the local file
// for them answers success while nothing is stored (landmine 15).
function isMissingTableError(errorInput, raw = null) {
  const code = String(raw?.code || '').trim();
  if (code === 'PGRST205' || code === '42P01') return true;
  if (code) return false;
  const text = String(errorInput || '').trim().toLowerCase();
  return (
    /^relation ".*" does not exist/.test(text) ||
    /^could not find the table /.test(text)
  );
}

function failure(result, fallbackStatus = 500) {
  const status = Number(result?.status);
  return {
    ok: false,
    status: status >= 500 ? status : fallbackStatus,
    error: String(result?.error || 'unknown database error'),
  };
}

function notFound() {
  return { ok: false, status: 404, error: 'Form not found', code: 'NOT_FOUND' };
}

function localWriteFailure(writeResult) {
  const why = writeResult?.reason === 'read-only'
    ? 'this server cannot save to a local file (read-only filesystem) and the forms table in the database was not available'
    : `the local fallback file could not be written (${writeResult?.error?.message || 'unknown error'})`;
  return { ok: false, status: 500, error: why };
}

async function supportsSupabaseForms() {
  if (!isSupabaseConfigured()) return false;
  const table = t();
  if (!table) return false;
  if (SUPPORT_CACHE.has(table)) return SUPPORT_CACHE.get(table);
  const probe = await sbQuery({
    table,
    query: 'select=id&limit=1',
  });
  const supported = probe.ok || !isMissingTableError(probe.error, probe.raw);
  SUPPORT_CACHE.set(table, supported);
  return supported;
}

// Every function below answers { ok, status, data } or { ok:false, status, error }.
async function listForms(scope = null) {
  if (await supportsSupabaseForms()) {
    const query = await scopedListQuery(
      t(),
      'select=*&order=updated_at.desc,created_at.desc&limit=5000',
      scope
    );
    const result = await sbQuery({ table: t(), query });
    if (result.ok) {
      const data = (Array.isArray(result.data) ? result.data : [])
        .map(sanitize)
        .filter(Boolean)
        .filter((form) => matchesScope(form, scope));
      return { ok: true, status: 200, data };
    }
    if (!isMissingTableError(result.error, result.raw)) return failure(result);
  }

  const store = readStore();
  const data = store.forms
    .map(sanitize)
    .filter(Boolean)
    .filter((form) => matchesScope(form, scope))
    .sort((a, b) => {
      const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return bTime - aTime;
    });
  return { ok: true, status: 200, data };
}

async function createForm(input, scope = null) {
  const now = new Date().toISOString();
  const normalizedScope = normalizeScope(scope);
  const form = sanitize({
    id: nextId('dform'),
    projectId: normalizedScope.projectId,
    ownerUserId: normalizedScope.userId,
    name: safeText(input.name),
    formType: safeText(input.formType),
    contactType: safeText(input.contactType || 'lead') || 'lead',
    leadMagnetType: safeText(input.leadMagnetType),
    leadMagnetId: safeText(input.leadMagnetId),
    ctaId: safeText(input.ctaId),
    heading: safeText(input.heading),
    submitLabel: safeText(input.submitLabel),
    successMessage: safeText(input.successMessage),
    errorMessage: safeText(input.errorMessage),
    accentColor: safeText(input.accentColor),
    matchLandingColor: Boolean(input.matchLandingColor),
    landingColorMode: safeText(input.landingColorMode),
    useLandingBackground: Boolean(input.useLandingBackground),
    fields: Array.isArray(input.fields) ? input.fields : [],
    createdAt: now,
    updatedAt: now,
  });

  if (await supportsSupabaseForms()) {
    const row = await scopedInsertRow(t(), {
      ...inputToRow(form),
      id: form.id,
    }, scope);
    const result = await sbQuery({
      method: 'POST',
      table: t(),
      query: 'select=*',
      headers: { Prefer: 'return=representation' },
      body: [row],
    });
    if (result.ok) {
      const created = Array.isArray(result.data) ? result.data[0] : result.data;
      return { ok: true, status: 201, data: sanitize(created) };
    }
    if (!isMissingTableError(result.error, result.raw)) return failure(result);
  }

  const store = readStore();
  store.forms.unshift(form);
  const writeResult = writeStore(store);
  if (!writeResult || writeResult.ok !== true) return localWriteFailure(writeResult);
  return { ok: true, status: 201, data: form };
}

async function updateForm(id, input, scope = null) {
  const formId = safeText(id);
  if (!formId) return notFound();

  if (await supportsSupabaseForms()) {
    const existingQuery = await scopedIdQuery(t(), `select=*&id=eq.${encodeURIComponent(formId)}&limit=1`, scope);
    const existingResult = await sbQuery({ table: t(), query: existingQuery });
    if (existingResult.ok) {
      const existing = sanitize(Array.isArray(existingResult.data) ? existingResult.data[0] : null);
      if (!existing) return notFound();
      const row = await scopedPatchRow(t(), inputToRow({
        ...existing,
        ...input,
        id: formId,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      }), scope);
      const patchQuery = await scopedIdQuery(t(), `id=eq.${encodeURIComponent(formId)}&select=*`, scope);
      const updated = await sbQuery({
        method: 'PATCH',
        table: t(),
        query: patchQuery,
        headers: { Prefer: 'return=representation' },
        body: row,
      });
      if (updated.ok) {
        const next = Array.isArray(updated.data) ? updated.data[0] : updated.data;
        return { ok: true, status: 200, data: sanitize(next) };
      }
      if (!isMissingTableError(updated.error, updated.raw)) return failure(updated);
    } else if (!isMissingTableError(existingResult.error, existingResult.raw)) {
      return failure(existingResult);
    }
  }

  const store = readStore();
  const idx = store.forms.findIndex((item) => {
    const sanitized = sanitize(item);
    return safeText(sanitized?.id) === formId && matchesScope(sanitized, scope);
  });
  if (idx < 0) return notFound();
  const existing = sanitize(store.forms[idx]);
  const next = sanitize({
    ...existing,
    ...input,
    id: formId,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  });
  store.forms[idx] = next;
  const writeResult = writeStore(store);
  if (!writeResult || writeResult.ok !== true) return localWriteFailure(writeResult);
  return { ok: true, status: 200, data: next };
}

async function deleteForm(id, scope = null) {
  const formId = safeText(id);
  if (!formId) return notFound();

  if (await supportsSupabaseForms()) {
    const query = await scopedIdQuery(t(), `id=eq.${encodeURIComponent(formId)}&select=*`, scope);
    const result = await sbQuery({
      method: 'DELETE',
      table: t(),
      query,
      headers: { Prefer: 'return=representation' },
    });
    if (result.ok) {
      const removed = Array.isArray(result.data) ? result.data[0] : result.data;
      // A DELETE that matched nothing succeeds with no rows: that is "no such
      // form in this project", not a removal.
      if (!removed) return notFound();
      return { ok: true, status: 200, data: sanitize(removed) };
    }
    if (!isMissingTableError(result.error, result.raw)) return failure(result);
  }

  const store = readStore();
  const idx = store.forms.findIndex((item) => {
    const sanitized = sanitize(item);
    return safeText(sanitized?.id) === formId && matchesScope(sanitized, scope);
  });
  if (idx < 0) return notFound();
  const [removed] = store.forms.splice(idx, 1);
  const writeResult = writeStore(store);
  if (!writeResult || writeResult.ok !== true) return localWriteFailure(writeResult);
  return { ok: true, status: 200, data: sanitize(removed) };
}

module.exports = {
  listForms,
  createForm,
  updateForm,
  deleteForm,
};
