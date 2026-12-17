'use strict';

/**
 * Content Transform Handlers Store
 * ─────────────────────────────────
 * User-defined HTML transformation rules. Each rule belongs to one project
 * (`project_id`) and applies only there, or is marked `shared` (every site;
 * only a platform owner or admin may make or change one) — SC-1105.
 * Backed by Supabase `content_transform_handlers` table; falls back to an
 * in-memory array if the table is not yet migrated.
 *
 * Handler schema:
 *   id          text    primary key
 *   name        text    display name
 *   description text    optional explanation
 *   type        text    'promote-h2' | 'promote-h3' | 'delete' | 'strip-tag' | 'find-replace' | 'bold'
 *   tag         text    source HTML tag for promote-h2/strip-tag (e.g. 'u', 'em')
 *   pattern     text    regex string for delete/find-replace
 *   replacement text    replacement string for find-replace
 *   flags       text    regex flags (default 'gi')
 *   enabled     bool
 *   shared      bool    true = applies to every project
 *   project_id  text    owner project (null when shared)
 *   owner_user_id text  who made it
 *   created_at  timestamptz
 */

const vm = require('node:vm');
const { sbQuery, isConfigured: isSupabaseConfigured } = require('./supabase');

const TABLE = 'content_transform_handlers';

// A rule's search pattern is a free-form expression run on OUR server, so it
// is capped and timed (SC-1105). A pattern that is slow is refused when saved,
// and one that turns out slow on a real page is skipped for that page rather
// than hanging the import.
const MAX_PATTERN_LENGTH = 300;
const MAX_REPLACEMENT_LENGTH = 1000;
const SAVE_TEST_TIMEOUT_MS = 100;
const RUN_TIMEOUT_MS = 500;
const ALLOWED_FLAGS = /^[gimsu]{0,5}$/;

// In-memory fallback when Supabase table doesn't exist yet.
const _mem = [];

let _tableExists = false;
let _tableCheckedAt = 0;
const TABLE_CACHE_TTL = 30000; // re-probe after 30s so a fresh migration is picked up quickly

async function checkTable() {
  const now = Date.now();
  if (now - _tableCheckedAt < TABLE_CACHE_TTL) return _tableExists;
  if (!isSupabaseConfigured()) { _tableCheckedAt = now; _tableExists = false; return false; }
  const probe = await sbQuery({ table: TABLE, query: 'select=id&limit=1' }).catch(() => ({ ok: false }));
  _tableExists = probe.ok || (probe.error && !String(probe.error || '').includes('42P01'));
  _tableCheckedAt = now;
  return _tableExists;
}

function makeId() {
  return `handler_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function scopeProjectId(scope) {
  return String(scope?.projectId || scope?.project_id || '').trim();
}

/** A rule applies to this project when it is shared or owned by it. */
function visibleTo(handler, projectId) {
  if (handler.shared === true) return true;
  return Boolean(projectId) && String(handler.project_id || '') === projectId;
}

function refusal(status, error, code) {
  return { ok: false, status, error, code };
}

/**
 * Run a regex replace with a time limit. A regex that backtracks forever
 * cannot be interrupted in this thread, so it runs in a vm context, which can.
 * Returns { ok: true, value } or { ok: false, reason }.
 */
// One sandbox and one compiled script are reused for every call: starting a
// fresh sandbox per call costs far more than the pattern itself.
const _replaceCtx = vm.createContext({ input: '', pattern: '', flags: '', replacement: '', out: null });
const _replaceScript = new vm.Script('out = input.replace(new RegExp(pattern, flags), replacement)');

function timedReplace(input, pattern, flags, replacement, timeoutMs) {
  try {
    _replaceCtx.input = String(input);
    _replaceCtx.pattern = pattern;
    _replaceCtx.flags = flags;
    _replaceCtx.replacement = replacement;
    _replaceCtx.out = null;
    _replaceScript.runInContext(_replaceCtx, { timeout: timeoutMs });
    const value = _replaceCtx.out;
    _replaceCtx.input = ''; _replaceCtx.out = null;
    return { ok: true, value };
  } catch (err) {
    const timedOut = /timed out/i.test(String(err?.message || ''));
    return { ok: false, reason: timedOut ? 'timeout' : 'invalid', message: String(err?.message || '') };
  }
}

// Probe strings that make a badly written pattern backtrack: a long run that
// almost matches, and a long tag-like run.
const SLOW_PROBES = [
  `${'a'.repeat(40)}!`,
  `${'<p>'.repeat(60)}${'x '.repeat(60)}!`,
  `${' '.repeat(60)}x`,
  `${'1'.repeat(36)}!`,
];

// Probes built from the pattern's own letters and digits: `(b+)+c` only runs
// away on a long run of b's, which the fixed probes above never contain.
function patternProbes(pattern) {
  const chars = [...new Set(String(pattern).replace(/\\./g, '').match(/[a-zA-Z0-9]/g) || [])].slice(0, 8);
  const probes = chars.map((c) => `${c.repeat(36)}!`);
  if (chars.length > 1) probes.push(`${chars.join('').repeat(12)}!`);
  return probes;
}

/**
 * Check a rule's text fields before it is saved. Returns an error string, or
 * '' when it is acceptable.
 */
function validateHandlerInput(h) {
  const pattern = String(h.pattern || '');
  const flags = String(h.flags || 'gi');
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return `The search pattern is too long (${pattern.length} characters; the limit is ${MAX_PATTERN_LENGTH}).`;
  }
  if (String(h.replacement || '').length > MAX_REPLACEMENT_LENGTH) {
    return `The replacement is too long (the limit is ${MAX_REPLACEMENT_LENGTH} characters).`;
  }
  if (!ALLOWED_FLAGS.test(flags)) return 'The pattern flags may only be made of g, i, m, s and u.';
  const tag = String(h.tag || '');
  if (tag && !/^[a-zA-Z][a-zA-Z0-9-]{0,30}$/.test(tag)) return 'The tag must be a plain HTML tag name such as u or em.';
  if (pattern) {
    try { new RegExp(pattern, flags); } catch { return 'The search pattern is not a valid expression.'; }
    for (const probe of [...SLOW_PROBES, ...patternProbes(pattern)]) {
      const r = timedReplace(probe, pattern, flags, '', SAVE_TEST_TIMEOUT_MS);
      if (!r.ok && r.reason === 'timeout') {
        return 'That search pattern is too slow (it can hang an import). Make it simpler and save again.';
      }
    }
  }
  return '';
}

/**
 * Rules this project may see: the shared ones plus its own.
 * Reads that fail answer with NO rules, never with every project's rules.
 */
async function listHandlers(scope) {
  const projectId = scopeProjectId(scope);
  if (await checkTable()) {
    const result = await sbQuery({ table: TABLE, query: 'select=*&order=created_at.asc' }).catch(() => null);
    if (result?.ok && Array.isArray(result.data)) {
      return result.data.filter((h) => visibleTo(h, projectId));
    }
    return [];
  }
  return _mem.filter((h) => visibleTo(h, projectId));
}

async function getHandler(id) {
  if (await checkTable()) {
    const result = await sbQuery({
      table: TABLE,
      query: `select=*&id=eq.${encodeURIComponent(id)}&limit=1`,
    }).catch(() => null);
    if (!result?.ok) return { ok: false, status: result?.status || 502, error: 'Could not read the rule.' };
    return { ok: true, handler: Array.isArray(result.data) ? result.data[0] || null : null };
  }
  return { ok: true, handler: _mem.find((h) => h.id === id) || null };
}

/**
 * May this request change this rule? A shared rule: platform owner or admin
 * only. A project's own rule: only while working in that project.
 */
function mayChange(handler, { scope, platformAdmin }) {
  if (handler.shared === true) {
    return platformAdmin ? null : refusal(403, 'This rule is shared by every site. Only a StarCaster owner or admin can change it.', 'PLATFORM_ADMIN_REQUIRED');
  }
  const projectId = scopeProjectId(scope);
  if (projectId && String(handler.project_id || '') === projectId) return null;
  return refusal(404, 'Rule not found in this project.', 'NOT_FOUND');
}

async function createHandler(handler, { scope, platformAdmin = false } = {}) {
  const projectId = scopeProjectId(scope);
  const wantsShared = handler.shared === true;
  if (wantsShared && !platformAdmin) {
    return refusal(403, 'Only a StarCaster owner or admin can make a rule that applies to every site.', 'PLATFORM_ADMIN_REQUIRED');
  }
  if (!wantsShared && !projectId) {
    return refusal(400, 'Pick a project first: a rule belongs to the project it was made in.', 'PROJECT_REQUIRED');
  }
  // Trim once, then validate and store the same values.
  const trimmed = {
    ...handler,
    pattern: String(handler.pattern || '').trim(),
    replacement: String(handler.replacement || '').trim(),
    flags: String(handler.flags || 'gi').trim(),
    tag: String(handler.tag || '').trim(),
  };
  const bad = validateHandlerInput(trimmed);
  if (bad) return refusal(400, bad, 'VALIDATION_ERROR');

  const row = {
    id: makeId(),
    name: String(handler.name || '').trim(),
    description: String(handler.description || '').trim(),
    type: String(handler.type || 'delete').trim(),
    tag: trimmed.tag,
    pattern: trimmed.pattern,
    replacement: trimmed.replacement,
    flags: trimmed.flags,
    enabled: true,
    shared: wantsShared,
    project_id: wantsShared ? null : projectId,
    owner_user_id: String(scope?.userId || scope?.user_id || '').trim() || null,
    created_at: new Date().toISOString(),
  };

  if (await checkTable()) {
    const result = await sbQuery({
      method: 'POST',
      table: TABLE,
      headers: { Prefer: 'return=representation' },
      body: row,
    }).catch(() => null);
    if (result?.ok) return { ok: true, status: 201, handler: Array.isArray(result.data) ? result.data[0] : row };
    // The database REFUSED (or did not answer). Never fall back to memory here:
    // a rule that looks saved and is not is the failure this ticket removes.
    const why = String(result?.error || '');
    if (result?.code === 'PGRST204' || why.includes('PGRST204') || /Could not find the '[^']+' column/i.test(why)) {
      return refusal(503, 'Rules cannot be saved yet: the database update that gives each rule an owner project has not been run (docs/SQL/content_transform_handlers_owner.sql).', 'MIGRATION_PENDING');
    }
    return refusal(result?.status && result.status >= 400 ? result.status : 502, 'The rule could not be saved.', 'SAVE_FAILED');
  }

  _mem.push(row);
  return { ok: true, status: 201, handler: row };
}

async function deleteHandler(id, ctx = {}) {
  const found = await getHandler(id);
  if (!found.ok) return refusal(found.status, found.error, 'READ_FAILED');
  if (!found.handler) return refusal(404, 'Rule not found.', 'NOT_FOUND');
  const denied = mayChange(found.handler, ctx);
  if (denied) return denied;

  if (await checkTable()) {
    const result = await sbQuery({
      method: 'DELETE',
      table: TABLE,
      query: `id=eq.${encodeURIComponent(id)}`,
      headers: { Prefer: 'return=minimal' },
    }).catch(() => null);
    if (!result?.ok) return refusal(result?.status >= 400 ? result.status : 502, 'The rule could not be deleted; it is still active.', 'DELETE_FAILED');
  }
  const idx = _mem.findIndex((h) => h.id === id);
  if (idx !== -1) _mem.splice(idx, 1);
  return { ok: true, status: 200 };
}

async function toggleHandler(id, enabled, ctx = {}) {
  const found = await getHandler(id);
  if (!found.ok) return refusal(found.status, found.error, 'READ_FAILED');
  if (!found.handler) return refusal(404, 'Rule not found.', 'NOT_FOUND');
  const denied = mayChange(found.handler, ctx);
  if (denied) return denied;

  if (await checkTable()) {
    const result = await sbQuery({
      method: 'PATCH',
      table: TABLE,
      query: `id=eq.${encodeURIComponent(id)}`,
      headers: { Prefer: 'return=minimal' },
      body: { enabled: Boolean(enabled) },
    }).catch(() => null);
    if (!result?.ok) return refusal(result?.status >= 400 ? result.status : 502, 'The rule could not be switched; it is unchanged.', 'UPDATE_FAILED');
  }
  const h = _mem.find((x) => x.id === id);
  if (h) h.enabled = Boolean(enabled);
  return { ok: true, status: 200 };
}

/**
 * Apply all enabled user-defined handlers to an HTML string.
 * Called after identifyHeaderLines(sanitizeImportHtml(html)) in the pipeline.
 * Pattern rules run under a time limit; a rule that takes too long is skipped.
 */
// One import calls applyHandlers once per text block with the SAME handlers
// array. A rule that timed out is remembered per array so it is skipped for
// the rest of that import, and the total time spent in pattern rules is capped.
// Only time a rule spends being SLOW counts against the budget (a call over
// SLOW_CALL_MS, or a timeout), so ordinary fast rules can never use it up.
const RUN_BUDGET_MS = 3000;
const SLOW_CALL_MS = 50;
const _runState = new WeakMap();

function applyHandlers(html, handlers) {
  let state = _runState.get(handlers);
  if (!state) { state = { slow: new Set(), spentMs: 0, warned: false }; _runState.set(handlers, state); }
  const overBudget = state.spentMs >= RUN_BUDGET_MS;
  let out = html;
  for (const h of handlers) {
    if (!h.enabled) continue;
    if (state.slow.has(h)) continue;
    try {
      if ((h.type === 'promote-h2' || h.type === 'promote-h3') && h.tag) {
        const target = h.type === 'promote-h2' ? 'h2' : 'h3';
        const re = new RegExp(`<${h.tag}[^>]*>([\\s\\S]*?)<\\/${h.tag}>`, 'gi');
        out = out.replace(re, `<${target}>$1</${target}>`);
      } else if (h.type === 'strip-tag' && h.tag) {
        const re = new RegExp(`<${h.tag}[^>]*>([\\s\\S]*?)<\\/${h.tag}>`, 'gi');
        out = out.replace(re, '$1');
      } else if ((h.type === 'bold' || h.type === 'delete' || h.type === 'find-replace') && h.pattern) {
        if (String(h.pattern).length > MAX_PATTERN_LENGTH) continue;
        const replacement = h.type === 'bold' ? '<strong>$&</strong>' : h.type === 'delete' ? '' : (h.replacement || '');
        if (overBudget) {
          if (!state.warned) {
            state.warned = true;
            console.warn(`[content-handlers] slow rules used the ${RUN_BUDGET_MS} ms budget; pattern rules are skipped for the rest of this import (from this block on).`);
          }
          continue;
        }
        const startedAt = Date.now();
        const r = timedReplace(out, h.pattern, h.flags || 'gi', replacement, RUN_TIMEOUT_MS);
        const took = Date.now() - startedAt;
        if (!r.ok || took > SLOW_CALL_MS) state.spentMs += took;
        if (r.ok) out = r.value;
        else {
          state.slow.add(h); // timed out or invalid: skip it for the rest of this import
          if (r.reason === 'timeout') console.warn(`[content-handlers] rule ${h.id || ''} timed out and is skipped for the rest of this import.`);
        }
      }
    } catch {
      // invalid regex — skip silently
    }
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

module.exports = { listHandlers, createHandler, deleteHandler, toggleHandler, applyHandlers, validateHandlerInput, visibleTo };
