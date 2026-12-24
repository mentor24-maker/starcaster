'use strict';

/**
 * CRM Find routes (SC-1144, CRM overhaul 6 of 7), delegated to from
 * routes/crm.js for everything under /api/crm/find. Signed-in and
 * project-scoped; nothing here is public.
 *
 *   POST /api/crm/find/query              run a search + conditions
 *   GET  /api/crm/find/lists?configId     the saved lists
 *   POST /api/crm/find/lists              save a list
 *   PUT/DELETE /api/crm/find/lists/:id    rename / re-filter / delete
 *   GET  /api/crm/find/lists/:id/contacts the people a list holds RIGHT NOW
 *                                         (what campaigns, the DM picker and email read)
 *   POST /api/crm/find/bulk               tag, move a stage, or email many people
 *   POST /api/crm/find/export-details     each chosen person's field values and last activity, for the CSV
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { getConfig } = require('../lib/crmConfigStore');
const { listContactsChecked } = require('../lib/crmContactsStore');
const lists = require('../lib/crmSavedListsStore');
const service = require('../lib/crmFindService');
const dealsStore = require('../lib/crmDealsStore');
const contactEmail = require('../lib/crmContactEmail');
const { getPublicProjectById } = require('../lib/projectsStore');
const { getAppPublicOrigin } = require('../lib/appOrigin');
const { checkEndpointLimit } = require('../lib/rateLimiter');
const { logActivity } = require('../lib/activityLog');

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
    userEmail: String(req?.authUser?.email || '').trim(),
  };
}

function failure(res, result) {
  const code = result.notSetUp ? 'NOT_SET_UP'
    : result.status === 400 ? 'VALIDATION_ERROR'
      : result.status === 404 ? 'NOT_FOUND'
        : result.status === 409 ? 'CONFLICT' : 'SAVE_FAILED';
  sendErr(res, result.status || 500, result.error, { code });
  return true;
}

/** The rows without the raw contacts, which only the bulk and list-resolve paths need. */
function publicView(found) {
  const { contacts, ...rest } = found; // eslint-disable-line no-unused-vars
  return rest;
}

async function handle(req, res, pathname, method) {
  const scope = requestScope(req);
  if (!scope.projectId) return sendErr(res, 400, 'Select a project before working with contacts.', { code: 'PROJECT_REQUIRED' }), true;
  const url = new URL(req.url, 'http://local');

  async function ownConfig(configId) {
    const id = String(configId || '').trim();
    return id ? getConfig(id, scope) : null;
  }

  if (pathname === '/api/crm/find/query' && method === 'POST') {
    const body = await parseJsonBody(req);
    const config = await ownConfig(body?.configId);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const found = await service.findContacts(config, scope, body?.filter);
    if (!found.ok) return failure(res, found);
    return sendOk(res, 200, { ...publicView(found), fields: service.filterFields(config, found.stages) }), true;
  }

  if (pathname === '/api/crm/find/lists' && method === 'GET') {
    const config = await ownConfig(url.searchParams.get('configId'));
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const got = await lists.listLists(config.id, scope);
    if (!got.ok) return failure(res, got);
    return sendOk(res, 200, { lists: got.data }), true;
  }

  if (pathname === '/api/crm/find/lists' && method === 'POST') {
    const body = await parseJsonBody(req);
    const config = await ownConfig(body?.crmConfigId);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const made = await lists.createList({ crmConfigId: config.id, name: body?.name, filter: body?.filter }, scope);
    if (!made.ok) return failure(res, made);
    return sendOk(res, 201, { list: made.data }), true;
  }

  const listContactsMatch = pathname.match(/^\/api\/crm\/find\/lists\/([^/]+)\/contacts$/);
  if (listContactsMatch && method === 'GET') {
    const got = await lists.getList(decodeURIComponent(listContactsMatch[1]), scope);
    if (!got.ok) return failure(res, got);
    if (!got.data.filter) return sendErr(res, 422, `The list "${got.data.name}" has a filter that cannot be read (${got.data.filterError}). Open it and save it again.`, { code: 'LIST_UNREADABLE' }), true;
    const config = await ownConfig(got.data.crmConfigId);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const found = await service.findContacts(config, scope, got.data.filter);
    if (!found.ok) return failure(res, found);
    return sendOk(res, 200, { list: { id: got.data.id, name: got.data.name }, total: found.total, matched: found.matched, explanation: found.explanation, contacts: found.rows }), true;
  }

  const listMatch = pathname.match(/^\/api\/crm\/find\/lists\/([^/]+)$/);
  if (listMatch) {
    const id = decodeURIComponent(listMatch[1]);
    if (method === 'PUT') {
      const body = await parseJsonBody(req);
      const saved = await lists.updateList(id, { name: body?.name, filter: body?.filter }, scope);
      if (!saved.ok) return failure(res, saved);
      return sendOk(res, 200, { list: saved.data }), true;
    }
    if (method === 'DELETE') {
      const gone = await lists.deleteList(id, scope);
      if (!gone.ok) return failure(res, gone);
      return sendOk(res, 200, gone.data), true;
    }
  }

  if (pathname === '/api/crm/find/bulk' && method === 'POST') {
    const body = await parseJsonBody(req);
    const config = await ownConfig(body?.configId);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const ids = [...new Set((Array.isArray(body?.contactIds) ? body.contactIds : []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (!ids.length) return sendErr(res, 400, 'Choose at least one person first', { code: 'VALIDATION_ERROR' }), true;
    if (ids.length > service.MAX_BULK) return sendErr(res, 400, `At most ${service.MAX_BULK} people can be changed at once; you chose ${ids.length}. Narrow the list first.`, { code: 'VALIDATION_ERROR' }), true;
    const action = String(body?.action || '');
    if (action === 'email' && checkEndpointLimit(req, res, 'crm.email.send')) return true;

    const all = await listContactsChecked(config.id, null);
    if (!all.ok) return sendErr(res, 503, `The contacts could not be read: ${all.error}`, { code: 'CONTACTS_UNREADABLE' }), true;
    const byId = new Map(all.data.map((c) => [c.id, c]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) return sendErr(res, 404, `${missing.length} of the chosen people are not in this CRM list any more. Refresh and choose again.`, { code: 'NOT_FOUND' }), true;
    const contacts = ids.map((id) => byId.get(id));

    let send = null;
    if (action === 'email') {
      const projectResult = await getPublicProjectById(scope.projectId).catch(() => null);
      const siteName = String(projectResult?.data?.name || '').trim();
      const origin = getAppPublicOrigin(req);
      send = (c) => contactEmail.sendContactEmail({
        contact: c,
        subject: contactEmail.fillBlanks(body?.subject, contactEmail.contactValues(c)),
        body: contactEmail.fillBlanks(body?.body, contactEmail.contactValues(c)),
        scope, origin, siteName,
      });
    }
    const out = await service.applyBulk({ config, scope, contacts, action, tag: body?.tag, stageId: body?.stageId, send });
    if (!out.ok) return failure(res, out);
    logActivity({ action: `crm_contact.bulk_${action}`, entityType: 'crm_config', entityId: config.id, summary: `CRM bulk ${action}: ${out.succeeded} done, ${out.failed} failed` });
    return sendOk(res, 200, out), true;
  }

  if (pathname === '/api/crm/find/export-details' && method === 'POST') {
    const body = await parseJsonBody(req);
    const config = await ownConfig(body?.configId);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const ids = [...new Set((Array.isArray(body?.contactIds) ? body.contactIds : []).map((x) => String(x || '').trim()).filter(Boolean))];
    if (!ids.length) return sendErr(res, 400, 'Choose at least one person first', { code: 'VALIDATION_ERROR' }), true;
    if (ids.length > service.MAX_BULK) return sendErr(res, 400, `At most ${service.MAX_BULK} people can be exported with their History dates; you chose ${ids.length}. Narrow the list first.`, { code: 'VALIDATION_ERROR' }), true;
    const all = await listContactsChecked(config.id, null);
    if (!all.ok) return sendErr(res, 503, `The contacts could not be read: ${all.error}`, { code: 'CONTACTS_UNREADABLE' }), true;
    const byId = new Map(all.data.map((c) => [c.id, c]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) return sendErr(res, 404, `${missing.length} of the chosen people are not in this CRM list any more. Refresh and choose again.`, { code: 'NOT_FOUND' }), true;
    const stages = await dealsStore.listStages(config.id, scope);
    const out = await service.exportDetails({ config, scope, contacts: ids.map((id) => byId.get(id)), stages: stages.ok ? stages.data : [] });
    return sendOk(res, 200, out), true;
  }

  return sendErr(res, 404, 'Not found', { code: 'NOT_FOUND' }), true;
}

module.exports = { handle };
