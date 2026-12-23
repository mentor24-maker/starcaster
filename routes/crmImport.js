'use strict';

/**
 * CRM import and duplicates routes (SC-1145, CRM overhaul 7 of 7), delegated
 * to from routes/crm.js for everything under /api/crm/import. Signed-in and
 * project-scoped; nothing here is public.
 *
 *   POST /api/crm/import/preview     read a spreadsheet's text; with a column
 *                                    mapping, say what an import WOULD do
 *   POST /api/crm/import/run         do it, and report what really happened
 *   GET  /api/crm/import/duplicates  people who look like the same person
 *   POST /api/crm/import/merge       merge them, keeping every History entry
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { getConfig } = require('../lib/crmConfigStore');
const { listContactsChecked } = require('../lib/crmContactsStore');
const importer = require('../lib/crmContactImport');
const merger = require('../lib/crmContactMerge');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { logActivity } = require('../lib/activityLog');

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
    userEmail: String(req?.authUser?.email || '').trim(),
  };
}

async function handle(req, res, pathname, method) {
  const scope = requestScope(req);
  if (!scope.projectId) return sendErr(res, 400, 'Select a project before working with contacts.', { code: 'PROJECT_REQUIRED' }), true;
  const url = new URL(req.url, 'http://local');

  async function ownConfig(configId) {
    const id = String(configId || '').trim();
    return id ? getConfig(id, scope) : null;
  }
  async function readContacts(config) {
    const all = await listContactsChecked(config.id, null);
    if (!all.ok) sendErr(res, 503, `The contacts could not be read: ${all.error}`, { code: 'CONTACTS_UNREADABLE' });
    return all.ok ? all.data : null;
  }

  // Shared by preview and run: parse the file, check the mapping, plan.
  async function prepare(body, { needMapping }) {
    const config = await ownConfig(body?.configId);
    if (!config) { sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }); return null; }
    const parsed = importer.parseCsv(body?.csv);
    if (!parsed.ok) { sendErr(res, 400, parsed.error, { code: 'VALIDATION_ERROR' }); return null; }
    const targets = importer.importTargets(config);
    const out = { config, parsed, targets };
    if (body?.mapping || needMapping) {
      const checked = importer.checkMapping(body?.mapping, parsed.headers, targets);
      if (!checked.ok) { sendErr(res, 400, checked.error, { code: 'VALIDATION_ERROR' }); return null; }
      const existing = await readContacts(config);
      if (!existing) return null;
      out.plan = importer.planImport({
        rows: parsed.rows, mapping: checked.mapping, existing,
        options: { tag: body?.tag, updateExisting: body?.updateExisting !== false },
      });
    }
    return out;
  }

  if (pathname === '/api/crm/import/preview' && method === 'POST') {
    const body = await parseJsonBody(req);
    const got = await prepare(body, { needMapping: false });
    if (!got) return true;
    const labels = Object.fromEntries(got.targets.map((t) => [t.key, t.label]));
    return sendOk(res, 200, {
      headers: got.parsed.headers,
      rowCount: got.parsed.rows.length,
      sampleRows: got.parsed.rows.slice(0, 3),
      targets: got.targets,
      suggestedMapping: importer.suggestMapping(got.parsed.headers, got.targets),
      preview: got.plan ? importer.previewOf(got.plan, (k) => labels[k] || k) : null,
    }), true;
  }

  if (pathname === '/api/crm/import/run' && method === 'POST') {
    if (checkEndpointLimit(req, res, 'crm.import.run')) return true;
    const body = await parseJsonBody(req);
    const got = await prepare(body, { needMapping: true });
    if (!got) return true;
    const fileName = String(body?.fileName || '').replace(/[^\w .()-]+/g, '').slice(0, 80);
    const result = await importer.runImport({ config: got.config, plan: got.plan, scope, source: fileName ? `import: ${fileName}` : 'import' });
    logActivity({ action: 'crm_contact.imported', entityType: 'crm_config', entityId: got.config.id, summary: `CRM import: ${result.added.length} added, ${result.updated.length} updated, ${got.plan.skips.length} skipped, ${result.failed.length} failed` });
    const preview = importer.previewOf(got.plan);
    return sendOk(res, 200, {
      added: result.added.length,
      updated: result.updated.length,
      skipped: got.plan.skips.length,
      failed: result.failed.length,
      skips: preview.skips,
      skipsHidden: preview.skipsHidden,
      failures: result.failed.slice(0, 50).map((f) => ({ line: f.line, email: f.email, reason: f.reason })),
    }), true;
  }

  if (pathname === '/api/crm/import/duplicates' && method === 'GET') {
    const config = await ownConfig(url.searchParams.get('configId'));
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const contacts = await readContacts(config);
    if (!contacts) return true;
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const groups = merger.findDuplicateGroups(contacts).map((g) => ({
      ...g,
      contacts: g.contactIds.map((id) => {
        const c = byId.get(id);
        return { id, email: c.email || '', name: [c.data?.first_name, c.data?.last_name].filter(Boolean).join(' ') || c.data?.name || '', phone: c.data?.phone || '', createdAt: c.createdAt, source: c.source || '', tags: c.tags || [] };
      }),
    }));
    return sendOk(res, 200, { total: contacts.length, groups }), true;
  }

  if (pathname === '/api/crm/import/merge' && method === 'POST') {
    if (checkEndpointLimit(req, res, 'crm.merge')) return true;
    const body = await parseJsonBody(req);
    const config = await ownConfig(body?.configId);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const keepId = String(body?.keepId || '').trim();
    const otherIds = [...new Set((Array.isArray(body?.mergeIds) ? body.mergeIds : []).map((x) => String(x || '').trim()).filter((x) => x && x !== keepId))];
    if (!keepId || !otherIds.length) return sendErr(res, 400, 'Choose the contact to keep and at least one other to merge into it.', { code: 'VALIDATION_ERROR' }), true;
    if (otherIds.length > 9) return sendErr(res, 400, 'Merge at most ten contacts at once.', { code: 'VALIDATION_ERROR' }), true;
    const contacts = await readContacts(config);
    if (!contacts) return true;
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const missing = [keepId, ...otherIds].filter((id) => !byId.has(id));
    if (missing.length) return sendErr(res, 404, 'One of those contacts is not in this CRM list any more. Refresh and choose again.', { code: 'NOT_FOUND' }), true;
    const out = await merger.mergeContacts({ keep: byId.get(keepId), others: otherIds.map((id) => byId.get(id)), scope, by: scope.userEmail });
    logActivity({ action: 'crm_contact.merged', entityType: 'crm_contact', entityId: keepId, summary: `CRM merge into ${keepId}: ${out.ok ? 'done' : 'stopped'} (${otherIds.length} duplicate${otherIds.length === 1 ? '' : 's'})` });
    if (!out.ok) return sendErr(res, out.status || 500, out.error, { code: 'MERGE_STOPPED', steps: out.steps }), true;
    return sendOk(res, 200, { merged: otherIds.length, steps: out.steps }), true;
  }

  return sendErr(res, 404, 'Not found', { code: 'NOT_FOUND' }), true;
}

module.exports = { handle };
