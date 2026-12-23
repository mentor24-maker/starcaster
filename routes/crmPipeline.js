'use strict';

/**
 * CRM sales pipeline routes (SC-1141), delegated to from routes/crm.js for
 * everything under /api/crm/pipeline. Kept in its own file so crm.js does not
 * grow. All of it is signed-in, project-scoped: nothing here is public (the
 * public side is the form submit and the booking, which drop cards through
 * lib/crmDealsStore.js directly).
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { getConfig } = require('../lib/crmConfigStore');
const { listContactsChecked, getContact } = require('../lib/crmContactsStore');
const store = require('../lib/crmDealsStore');

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
    userEmail: String(req?.authUser?.email || '').trim(),
  };
}

function contactLabel(contact) {
  const d = contact?.data && typeof contact.data === 'object' ? contact.data : {};
  const name = [d.first_name, d.last_name].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
  return name || String(d.name || '').trim() || String(contact?.email || '').trim() || 'Unnamed contact';
}

function failure(res, result) {
  const code = result.notSetUp ? 'NOT_SET_UP'
    : result.status === 400 ? 'VALIDATION_ERROR'
      : result.status === 404 ? 'NOT_FOUND'
        : result.status === 409 ? 'CONFLICT' : 'SAVE_FAILED';
  sendErr(res, result.status || 500, result.error, { code });
  return true;
}

async function handle(req, res, pathname, method) {
  const scope = requestScope(req);
  if (!scope.projectId) return sendErr(res, 400, 'Select a project before working with the pipeline.', { code: 'PROJECT_REQUIRED' }), true;
  const url = new URL(req.url, 'http://local');

  // The board: columns, cards, and a name for each card's contact.
  if (pathname === '/api/crm/pipeline' && method === 'GET') {
    const configId = String(url.searchParams.get('configId') || '').trim();
    if (!configId) return sendErr(res, 400, 'configId is required', { code: 'VALIDATION_ERROR' }), true;
    const config = await getConfig(configId, scope);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const stages = await store.listStages(configId, scope);
    if (!stages.ok) return failure(res, stages);
    const deals = await store.listDeals(configId, scope);
    if (!deals.ok) return failure(res, deals);
    const contacts = await listContactsChecked(configId, null);
    if (!contacts.ok) return sendErr(res, 503, `The board's contacts could not be read, so card names cannot be shown: ${contacts.error}`, { code: 'CONTACTS_UNREADABLE' }), true;
    const people = contacts.data.map((c) => ({ id: c.id, label: contactLabel(c), email: c.email || '' }));
    return sendOk(res, 200, { stages: stages.data, deals: deals.data, contacts: people }), true;
  }

  if (pathname === '/api/crm/pipeline/deals' && method === 'POST') {
    const body = await parseJsonBody(req);
    const configId = String(body?.crmConfigId || '').trim();
    const contactId = String(body?.crmContactId || '').trim();
    const config = configId ? await getConfig(configId, scope) : null;
    const contact = contactId ? await getContact(contactId, null) : null;
    // The contact must belong to a CRM list of this project, and to the list named.
    if (!config || !contact || String(contact.crmConfigId) !== configId) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    const made = await store.createDeal({ crmConfigId: configId, crmContactId: contactId, stageId: body?.stageId, title: body?.title, note: 'Added by hand' }, scope);
    if (!made.ok) return failure(res, made);
    return sendOk(res, 201, { deal: made.data, historyRecorded: made.historyRecorded }), true;
  }

  const dealMatch = pathname.match(/^\/api\/crm\/pipeline\/deals\/([^/]+)$/);
  if (dealMatch) {
    const dealId = decodeURIComponent(dealMatch[1]);
    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      const moved = await store.moveDeal(dealId, body?.stageId, scope);
      if (!moved.ok) return failure(res, moved);
      return sendOk(res, 200, { deal: moved.data, historyRecorded: moved.historyRecorded !== false }), true;
    }
    if (method === 'DELETE') {
      const gone = await store.deleteDeal(dealId, scope);
      if (!gone.ok) return failure(res, gone);
      return sendOk(res, 200, gone.data), true;
    }
  }

  if (pathname === '/api/crm/pipeline/stages' && method === 'POST') {
    const body = await parseJsonBody(req);
    const configId = String(body?.crmConfigId || '').trim();
    const config = configId ? await getConfig(configId, scope) : null;
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const made = await store.addStage(configId, body, scope);
    if (!made.ok) return failure(res, made);
    return sendOk(res, 201, { stage: made.data }), true;
  }

  const stageMatch = pathname.match(/^\/api\/crm\/pipeline\/stages\/([^/]+)$/);
  if (stageMatch) {
    const stageId = decodeURIComponent(stageMatch[1]);
    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      const saved = await store.renameStage(stageId, body, scope);
      if (!saved.ok) return failure(res, saved);
      return sendOk(res, 200, { stage: saved.data }), true;
    }
    if (method === 'DELETE') {
      const gone = await store.deleteStage(stageId, scope);
      if (!gone.ok) return failure(res, gone);
      return sendOk(res, 200, gone.data), true;
    }
  }

  return sendErr(res, 404, 'Not found', { code: 'NOT_FOUND' }), true;
}

module.exports = { handle, contactLabel };
