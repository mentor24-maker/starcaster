'use strict';

/**
 * CRM follow-up task routes (SC-1142), delegated to from routes/crm.js for
 * everything under /api/crm/tasks. Signed-in and project-scoped: nothing here
 * is public (the public side — a form or a booking — adds tasks through
 * lib/crmTasksStore.js directly).
 */

const { sendOk, sendErr, parseJsonBody } = require('./http');
const { getConfig } = require('../lib/crmConfigStore');
const { listContactsChecked, getContact } = require('../lib/crmContactsStore');
const store = require('../lib/crmTasksStore');
const { contactLabel } = require('./crmPipeline');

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
      : result.status === 404 ? 'NOT_FOUND' : 'SAVE_FAILED';
  sendErr(res, result.status || 500, result.error, { code });
  return true;
}

async function handle(req, res, pathname, method) {
  const scope = requestScope(req);
  if (!scope.projectId) return sendErr(res, 400, 'Select a project before working with follow-ups.', { code: 'PROJECT_REQUIRED' }), true;
  const url = new URL(req.url, 'http://local');

  // The list: every task of one CRM list, a name for each contact, who is asking, and the booking setting.
  if (pathname === '/api/crm/tasks' && method === 'GET') {
    const configId = String(url.searchParams.get('configId') || '').trim();
    if (!configId) return sendErr(res, 400, 'configId is required', { code: 'VALIDATION_ERROR' }), true;
    const config = await getConfig(configId, scope);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const tasks = await store.listTasks(configId, scope);
    if (!tasks.ok) return failure(res, tasks);
    const contacts = await listContactsChecked(configId, null);
    if (!contacts.ok) return sendErr(res, 503, `The contacts could not be read, so follow-ups cannot show names: ${contacts.error}`, { code: 'CONTACTS_UNREADABLE' }), true;
    const settings = await store.getSettings(configId, scope);
    const people = contacts.data.map((c) => ({ id: c.id, label: contactLabel(c), email: c.email || '' }));
    return sendOk(res, 200, {
      tasks: tasks.data,
      // true = a read hit its limit, so older rows are not shown; the screen says so.
      cappedOpen: !!tasks.cappedOpen,
      cappedDone: !!tasks.cappedDone,
      contacts: people,
      me: scope.userEmail,
      // null = could not be read: the screen says so rather than showing "0 days".
      settings: settings.ok ? settings.data : null,
      settingsError: settings.ok ? '' : settings.error,
    }), true;
  }

  if (pathname === '/api/crm/tasks' && method === 'POST') {
    const body = await parseJsonBody(req);
    const configId = String(body?.crmConfigId || '').trim();
    const contactId = String(body?.crmContactId || '').trim();
    const config = configId ? await getConfig(configId, scope) : null;
    const contact = contactId ? await getContact(contactId, null) : null;
    // The contact must belong to a CRM list of this project, and to the list named.
    if (!config || !contact || String(contact.crmConfigId) !== configId) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    const made = await store.createTask({
      crmConfigId: configId, crmContactId: contactId, title: body?.title, dueDate: body?.dueDate, assignedTo: body?.assignedTo, source: 'By hand',
    }, scope);
    if (!made.ok) return failure(res, made);
    return sendOk(res, 201, { task: made.data }), true;
  }

  if (pathname === '/api/crm/tasks/settings' && method === 'PUT') {
    const body = await parseJsonBody(req);
    const configId = String(body?.crmConfigId || '').trim();
    const config = configId ? await getConfig(configId, scope) : null;
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    const saved = await store.saveSettings(configId, body, scope);
    if (!saved.ok) return failure(res, saved);
    return sendOk(res, 200, { settings: saved.data }), true;
  }

  const taskMatch = pathname.match(/^\/api\/crm\/tasks\/([^/]+)$/);
  if (taskMatch) {
    const taskId = decodeURIComponent(taskMatch[1]);
    if (method === 'PATCH') {
      const body = await parseJsonBody(req);
      if (typeof body?.done !== 'boolean') return sendErr(res, 400, 'Say whether the follow-up is done (true or false)', { code: 'VALIDATION_ERROR' }), true;
      const saved = await store.setTaskDone(taskId, body.done, scope);
      if (!saved.ok) return failure(res, saved);
      return sendOk(res, 200, { task: saved.data }), true;
    }
    if (method === 'DELETE') {
      const gone = await store.deleteTask(taskId, scope);
      if (!gone.ok) return failure(res, gone);
      return sendOk(res, 200, gone.data), true;
    }
  }

  return sendErr(res, 404, 'Not found', { code: 'NOT_FOUND' }), true;
}

module.exports = { handle };
