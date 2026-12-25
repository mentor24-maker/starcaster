'use strict';

const { sendOk, sendErr, parseJsonBody, getUrlObj, nextId } = require('./http');
const { resolvePublicProjectForRequest } = require('../lib/publicSiteHostBinding');
const { listConfigs, getConfig, createConfig, updateConfig, deleteConfig, getLastConfigStoreError } = require('../lib/crmConfigStore');
const { listContacts, getContact, createContact, updateContact, deleteContact, findContactByEmail } = require('../lib/crmContactsStore');
const { listForms, getForm, createForm, updateForm, deleteForm, getLastFormStoreError } = require('../lib/crmFormsStore');
const { logActivity } = require('../lib/activityLog');
const { loadTimeline } = require('../lib/crmContactTimeline');
const { addNote, deleteNote, deleteNotesForContact } = require('../lib/crmContactNotesStore');
const { deleteChangesForContact } = require('../lib/crmChangesStore');
const contactEmail = require('../lib/crmContactEmail');
const { getAppPublicOrigin } = require('../lib/appOrigin');
const { checkEndpointLimit: checkSendLimit } = require('../lib/rateLimiter');
const dealsStore = require('../lib/crmDealsStore');
const pipelineRoutes = require('./crmPipeline');
const tasksStore = require('../lib/crmTasksStore');
const taskRoutes = require('./crmTasks');
const findRoutes = require('./crmFind');
const importRoutes = require('./crmImport');
const { getContactAlertEmails } = require('../lib/projectSiteSettingsStore');
const { getPublicProjectById } = require('../lib/projectsStore');
const { sendEmail } = require('../lib/mailer');
const {
  recordPublicSubmission,
  listSubmissions,
  countSubmissionsByForm,
  deleteSubmissionsByForm,
  formForSubmission,
  contactSourceForForm,
} = require('../lib/crmFormSubmissionsStore');
const {
  normalizeFormHandling,
  submitSuccessResponse,
  confirmationSettingsProblem,
  publicFormHandling,
  resolveAlertRecipients,
  alertSubjectFor,
  flattenSubmittedAnswers,
} = require('../lib/crmFormHandling');
const { mayReadFullForm } = require('../lib/crmFormVisibility');
const { sendVisitorConfirmation } = require('../lib/crmFormConfirmation');
const { findFormRedirectPage } = require('../lib/crmFormRedirectPage');
const { clientIp, checkEndpointLimit } = require('../lib/rateLimiter');
const { allowShared } = require('../lib/sharedRateLimit');
const { makeFormVisitStamp, checkFormVisitStamp } = require('../lib/formVisitStamp');

function requestScope(req) {
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
  };
}

/**
 * Sends a refusal and returns true for a contacts request with no active
 * project; returns false otherwise. The contacts store skips its project filter when the project id is blank, so
 * without this a request with no project selected reads or writes unscoped
 * (SC-1017).
 */
function refuseWithoutProject(res, scope) {
  if (scope.projectId) return false;
  sendErr(res, 400, 'Select a project before working with contacts.', { code: 'PROJECT_REQUIRED' });
  return true;
}

/**
 * True only when the CRM list exists AND belongs to this project. A blank
 * project is always no: the config store treats a blank project as "any
 * project", so it cannot be left to say no itself (SC-1018).
 */
async function configBelongsToProject(crmConfigId, projectId) {
  const pid = String(projectId || '').trim();
  const cid = String(crmConfigId || '').trim();
  if (!pid || !cid) return false;
  const config = await getConfig(cid, { projectId: pid });
  return !!config && String(config.projectId || config.project_id || '').trim() === pid;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** "first_name" -> "First Name" — used for alert-email row labels. */
function humanizeFieldKey(key) {
  return String(key || '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Email the team about a public form submission: the form's own alert list
 * and subject when it has them (CRM › Forms › Edit, task 86bcx188j), otherwise
 * the project's Contact Alert Email from the tenant admin Settings page. An
 * empty result means no alerts.
 *
 * All recipients go on one message rather than one message each, so a reply
 * keeps the whole team on the thread.
 *
 * Swallows every failure by design: the contact row is already saved, and the
 * visitor must not see an error because the site owner's mail provider is
 * misconfigured. Failures are logged for the server logs instead.
 */
async function notifyContactAlertEmail({ projectId, form, email, data, isDuplicate }) {
  try {
    const alertTo = resolveAlertRecipients(form, await getContactAlertEmails(projectId));
    if (!alertTo.length) return;

    const projectResult = await getPublicProjectById(projectId);
    const siteName = String(projectResult?.data?.name || '').trim() || 'your site';

    const rows = [];
    // Which form it came from, so a team with several forms knows which one.
    if (String(form?.name || '').trim()) rows.push(['Form', String(form.name).trim()]);
    if (email) rows.push(['Email', email]);
    for (const [key, value] of Object.entries(data || {})) {
      const text = String(value ?? '').trim();
      if (!text) continue;
      if (key === 'email' && email) continue;
      rows.push([humanizeFieldKey(key), text]);
    }
    if (!rows.length) rows.push(['(no details submitted)', '']);

    const textBody = [
      `New contact form submission on ${siteName}.`,
      '',
      ...rows.map(([label, value]) => `${label}: ${value}`),
      '',
      isDuplicate
        ? 'Note: this email address was already in your contacts, so no new record was created.'
        : 'This has been saved to your Contact Manager.',
    ].join('\n');

    const htmlRows = rows.map(([label, value]) => `
      <tr>
        <td style="padding: 6px 12px 6px 0; color: #587592; font-size: 13px; vertical-align: top; white-space: nowrap;">${escapeHtml(label)}</td>
        <td style="padding: 6px 0; color: #18324a; font-size: 14px;">${escapeHtml(value)}</td>
      </tr>`).join('');

    const mail = await sendEmail({
      to: alertTo,
      fromName: siteName,
      replyTo: email || undefined,
      subject: alertSubjectFor(form, { siteName, email, data }),
      text: textBody,
      html: `
        <div style="font-family: Arial, Helvetica, sans-serif; padding: 24px; color: #18324a;">
          <h2 style="margin: 0 0 16px;">New contact form submission</h2>
          <table style="border-collapse: collapse;">${htmlRows}</table>
          <p style="margin: 20px 0 0; color: #587592; font-size: 13px;">
            ${isDuplicate
              ? 'This email address was already in your contacts, so no new record was created.'
              : 'This has been saved to your Contact Manager.'}
          </p>
        </div>
      `,
    });

    if (!mail.ok) {
      console.error('[crm] Contact alert email failed:', mail.error);
    }
  } catch (err) {
    console.error('[crm] Contact alert email threw:', err?.message || err);
  }
}

// A store that returns null for a write either found no such config (404) or
// was refused by the database. The store says which through
// getLastConfigStoreError(); a refusal must never read as "not found" or as
// success (SC-1027, landmine 15). Returns true when it answered.
function configWriteFailed(res, fallbackMessage) {
  const reason = String(getLastConfigStoreError() || '').trim();
  if (!reason && !fallbackMessage) return false;
  const status = /does not exist yet/i.test(reason) ? 503 : 500;
  sendErr(res, status, `The CRM settings could not be saved: ${reason || fallbackMessage}`, { code: 'SAVE_FAILED' });
  return true;
}

async function handle(req, res, pathname, method) {
  const urlObj = getUrlObj(req);

  if (pathname.startsWith('/api/crm/pipeline')) return pipelineRoutes.handle(req, res, pathname, method, urlObj);
  if (pathname === '/api/crm/tasks' || pathname.startsWith('/api/crm/tasks/')) return taskRoutes.handle(req, res, pathname, method, urlObj);
  if (pathname.startsWith('/api/crm/find/')) return findRoutes.handle(req, res, pathname, method, urlObj);
  if (pathname.startsWith('/api/crm/import/')) return importRoutes.handle(req, res, pathname, method, urlObj);

  // ── CRM Configs ────────────────────────────────────────────────────────────

  if (pathname === '/api/crm/configs' && method === 'GET') {
    const configs = await listConfigs(requestScope(req));
    return sendOk(res, 200, configs, { configs }, { total: configs.length }), true;
  }

  if (pathname === '/api/crm/configs' && method === 'POST') {
    const body = await parseJsonBody(req);
    const name = String(body.name || '').trim();
    if (!name) return sendErr(res, 400, 'name is required', { code: 'VALIDATION_ERROR' }), true;
    const created = await createConfig({
      name,
      status: String(body.status || 'active').trim(),
      standardFields: Array.isArray(body.standardFields) ? body.standardFields : ['email', 'first_name', 'last_name', 'phone'],
      customFields: Array.isArray(body.customFields) ? body.customFields : [],
    }, requestScope(req));
    if (!created) return configWriteFailed(res, 'Failed to create CRM config'), true;
    logActivity({ action: 'crm_config.created', entityType: 'crm_config', entityId: created.id, summary: `CRM created: "${name}"` });
    return sendOk(res, 201, created, { config: created }), true;
  }

  const configMatch = pathname.match(/^\/api\/crm\/configs\/([^/]+)$/);

  if (configMatch && method === 'GET') {
    // Scope-free lookup by ID — the config ID itself is sufficient authorization
    // (matches the same pattern as forms GET by ID, needed for builder preview).
    const id = decodeURIComponent(configMatch[1]);
    const config = await getConfig(id, { projectId: '', userId: '' });
    if (!config) return sendErr(res, 404, 'CRM config not found', { code: 'NOT_FOUND' }), true;
    return sendOk(res, 200, config, { config }), true;
  }

  if (configMatch && method === 'PUT') {
    const body = await parseJsonBody(req);
    const id = decodeURIComponent(configMatch[1]);
    const patch = {};
    if (body.name !== undefined) patch.name = String(body.name || '').trim();
    if (body.status !== undefined) patch.status = String(body.status || '').trim();
    if (body.standardFields !== undefined) patch.standardFields = Array.isArray(body.standardFields) ? body.standardFields : [];
    if (body.customFields !== undefined) patch.customFields = Array.isArray(body.customFields) ? body.customFields : [];
    const updated = await updateConfig(id, patch, requestScope(req));
    if (!updated) return (configWriteFailed(res, '') || sendErr(res, 404, 'CRM config not found', { code: 'NOT_FOUND' })), true;
    logActivity({ action: 'crm_config.updated', entityType: 'crm_config', entityId: id, summary: `CRM updated: "${updated.name}"` });
    return sendOk(res, 200, updated, { config: updated }), true;
  }

  if (configMatch && method === 'DELETE') {
    const id = decodeURIComponent(configMatch[1]);
    const deleted = await deleteConfig(id, requestScope(req));
    if (!deleted) return (configWriteFailed(res, '') || sendErr(res, 404, 'CRM config not found', { code: 'NOT_FOUND' })), true;
    logActivity({ action: 'crm_config.deleted', entityType: 'crm_config', entityId: id, summary: `CRM config deleted: ${id}` });
    return sendOk(res, 200, { deleted: true, id }, { deleted: true }), true;
  }

  // ── CRM Contacts ────────────────────────────────────────────────────────────

  // GET /api/crm/form-stamp — public. The page-visit stamp a form fetches when
  // it appears and sends back with the submission (SC-964).
  if (pathname === '/api/crm/form-stamp' && method === 'GET') {
    if (checkEndpointLimit(req, res, 'crm.formStamp')) return true;
    // A cached stamp would be handed to the next visitor already old.
    res.setHeader('Cache-Control', 'no-store');
    const stamp = makeFormVisitStamp();
    return sendOk(res, 200, { stamp }, { stamp }), true;
  }

  // POST /api/crm/contact-submit — public form submission, no auth required
  if (pathname === '/api/crm/contact-submit' && method === 'POST') {
    const body = await parseJsonBody(req);
    let crmConfigId = String(body.crmConfigId || '').trim();
    const submittedFormId = String(body.crm_form_id || body.crmFormId || '').trim();
    // A published form names only its form; the list is worked out from it below
    // (SC-1025). Old embeds still send the list id and no form.
    if (!crmConfigId && !submittedFormId) return sendErr(res, 400, 'crmConfigId is required'), true;
    // Honeypot first: a bot that fills the hidden field gets the same cheerful
    // answer as a person, and costs no database work on the way there.
    if (String(body._trap || '').trim()) {
      return sendOk(res, 200, {}, { message: 'Thank you!' }), true;
    }
    // Page-visit stamp (SC-964). A bad one gets the same cheerful answer and
    // nothing is written or emailed; the log says why. None at all is let
    // through while old embed snippets are still out there. Checked before the
    // speed limit, so an expired form's one resend is not counted twice.
    const stampVerdict = checkFormVisitStamp(body._stamp);
    if (stampVerdict !== 'ok') {
      // The ids come from the sender: keep them to one short, safe line.
      const named = (value) => String(value || '').replace(/[^\w-]/g, '').slice(0, 64) || 'none';
      const which = `form ${named(body.crm_form_id || body.crmFormId)}, config ${named(crmConfigId)}`;
      if (stampVerdict === 'missing') {
        console.warn(`[crm form] unstamped form submission (${which})`);
      } else {
        console.warn(`[crm form] submission refused, ${stampVerdict} page-visit stamp (${which})`);
        // `stampExpired` lets a real form that sat open fetch a new one and resend.
        const flag = stampVerdict === 'expired' ? { stampExpired: true } : {};
        return sendOk(res, 200, flag, { message: 'Thank you!', ...flag }), true;
      }
    }
    // Speed limit (SC-963): over it, the same cheerful answer, and nothing is
    // written or emailed. The address first, so one flood stops here and does
    // not count against the form's hourly cap.
    if (!(await allowShared('crm.submit.ip', clientIp(req)))) {
      return sendOk(res, 200, {}, { message: 'Thank you!' }), true;
    }
    // This WRITES a contact row, so the project has to be a real one — on a
    // system host the body's projectId is otherwise an unverified claim.
    const bind = await resolvePublicProjectForRequest(req, body.projectId);
    if (!bind.ok) return sendErr(res, bind.status || 403, bind.error, { code: bind.code }), true;
    const scopedProjectId = bind.projectId;
    // No list id sent: take it from the form, looked up within this project. A
    // form from another project, or one with no list, saves nothing (SC-1025).
    let form = null;
    if (!crmConfigId) {
      form = await formForSubmission(submittedFormId, '', scopedProjectId);
      crmConfigId = String(form?.crmConfigId || '').trim();
      if (!crmConfigId) {
        return sendErr(res, 404, 'This form is not set up on this site', { code: 'NOT_FOUND' }), true;
      }
    }
    // The list id must be this site's own (SC-1018), whether the sender named it
    // or the form did. Nothing is saved or emailed otherwise.
    if (!(await configBelongsToProject(crmConfigId, scopedProjectId))) {
      return sendErr(res, 404, 'This form is not set up on this site', { code: 'NOT_FOUND' }), true;
    }
    const submittedEmail = String(body.email || '').trim().toLowerCase() || null;
    // A "Choose several" answer arrives as a list; store it as readable text.
    const submittedData = flattenSubmittedAnswers((body.data && typeof body.data === 'object') ? body.data : {});
    // Looked up first so the contact's source can name it (task 86bcx1858).
    if (!form) form = await formForSubmission(submittedFormId, crmConfigId, scopedProjectId);
    // Over the form's hourly cap the message is still SAVED, only no email goes
    // out: the cap counts every address together, so a bot can fill it, and a
    // real customer arriving then must not be lost. A submit naming no real
    // form is counted under the project, never under an id the sender chose.
    const emailsAllowed = await allowShared('crm.submit.form', `${scopedProjectId}:${form?.id || 'no-form'}`);
    let stored = true;
    let contactId = '';
    try {
      const created = await createContact({
        crmConfigId,
        email: submittedEmail,
        data: submittedData,
        source: contactSourceForForm(form, String(body.source || 'form')),
        tags: [],
      }, { projectId: scopedProjectId, userId: '' });
      contactId = String(created?.id || '');
      if (!contactId) {
        const noRow = new Error('The contact could not be saved.');
        noRow.reason = 'no contact id came back';
        throw noRow;
      }
    } catch (err) {
      if (err.code !== 'DUPLICATE_EMAIL') {
        // Not saved: say so BEFORE the submission row, the emails and the
        // success answer, so none of them claims a save that did not happen.
        console.error(`[crm form] contact NOT saved (project ${scopedProjectId}, form ${form?.id || 'none'}, config ${crmConfigId}): ${err.reason || err.message}`);
        return sendErr(res, 503, 'Your message could not be sent. Please try again in a moment.', { code: 'CONTACT_NOT_SAVED' }), true;
      }
      stored = false;
      const existing = await findContactByEmail(crmConfigId, submittedEmail, { projectId: scopedProjectId }).catch(() => null);
      contactId = String(existing?.id || '');
    }
    // The contact lands on the sales board, in the column this form names
    // (SC-1141). Never fails the visitor: the contact is already saved.
    if (contactId) {
      await dealsStore.dropCardForContact({
        crmConfigId,
        crmContactId: contactId,
        stageId: normalizeFormHandling(form?.handling).pipelineStageId,
        source: form?.name ? `the form "${form.name}"` : 'a form',
      }, { projectId: scopedProjectId, userId: form?.ownerUserId || '' });
      // A form can ask for a follow-up task too (SC-1142). Never fails the visitor either.
      await tasksStore.addAutomaticFollowUp({
        crmConfigId,
        crmContactId: contactId,
        title: `Follow up with ${submittedEmail || 'this contact'}`,
        days: normalizeFormHandling(form?.handling).followUpDays,
        source: form?.name ? `the form "${form.name}"` : 'a form',
      }, { projectId: scopedProjectId, userId: form?.ownerUserId || '' });
    }
    // Every submission is kept, a returning visitor's second message included.
    // Never fails the visitor — see recordPublicSubmission.
    await recordPublicSubmission({
      form,
      projectId: scopedProjectId,
      contactId,
      email: submittedEmail,
      data: submittedData,
      pageUrl: body.pageUrl,
    });

    // Notify the form's own alert list (task 86bcx188j), or else the project's
    // internal Contact Alert Email, if one is set on the Settings page. No form
    // id, or one that does not belong here, alerts exactly as before. Awaited
    // rather than fire-and-forget: on Vercel the lambda
    // freezes as soon as the response is sent, which silently kills in-flight
    // work (see docs — that is what truncated Header/Footer propagation).
    // Deliberately never fails the submission — the visitor's data is already
    // saved, so a mail problem must not show them an error.
    if (emailsAllowed) {
      await notifyContactAlertEmail({
        projectId: scopedProjectId,
        form,
        email: submittedEmail,
        data: submittedData,
        isDuplicate: !stored,
      });
    }

    // The form's OWN success message, and where it sends the visitor — not a
    // fixed sentence (task 86bcwy44f). No form id, or one that does not belong
    // here, answers exactly as before. `form` was looked up above, scoped to
    // this project, by formForSubmission.
    // The visitor's confirmation, when the form has one on (task 86bcx18bg).
    // Awaited for the same Vercel reason as the alert; never fails the submit.
    if (emailsAllowed) {
      await sendVisitorConfirmation({ projectId: scopedProjectId, form, email: submittedEmail, data: submittedData, ip: clientIp(req) });
    }
    // "Go to a page" is stored as the page's id and turned into its CURRENT
    // address here, so renaming the page moves the form with it (86bcxmq23).
    const target = await findFormRedirectPage(form, scopedProjectId);
    const outcome = submitSuccessResponse(form, target.page);
    return sendOk(res, 200, outcome, outcome), true;
  }

  if (pathname === '/api/crm/contacts' && method === 'GET') {
    const crmConfigId = String(urlObj.searchParams.get('configId') || '').trim();
    if (!crmConfigId) return sendErr(res, 400, 'configId is required', { code: 'VALIDATION_ERROR' }), true;
    const scope = requestScope(req);
    if (refuseWithoutProject(res, scope)) return true;
    // The config must be this project's; another project's id answers 404 (SC-1017).
    const config = await getConfig(crmConfigId, scope);
    if (!config) return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    // Ownership is proven above, so list by the CRM alone: older contacts saved
    // with a blank project_id would be hidden by a second project filter.
    const contacts = await listContacts(crmConfigId, null);
    return sendOk(res, 200, contacts, { contacts }, { total: contacts.length }), true;
  }

  if (pathname === '/api/crm/contacts' && method === 'POST') {
    const body = await parseJsonBody(req);
    const crmConfigId = String(body.crmConfigId || '').trim();
    if (!crmConfigId) return sendErr(res, 400, 'crmConfigId is required', { code: 'VALIDATION_ERROR' }), true;
    if (!(await configBelongsToProject(crmConfigId, requestScope(req).projectId))) {
      return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    }
    try {
      const created = await createContact({
        crmConfigId,
        email: String(body.email || '').trim().toLowerCase() || null,
        data: (body.data && typeof body.data === 'object') ? body.data : {},
        source: String(body.source || '').trim(),
        tags: Array.isArray(body.tags) ? body.tags : [],
      }, requestScope(req));
      if (!created) return sendErr(res, 500, 'Failed to create contact'), true;
      logActivity({ action: 'crm_contact.created', entityType: 'crm_contact', entityId: created.id, summary: `CRM contact added: ${created.email || created.id}` });
      return sendOk(res, 201, created, { contact: created }), true;
    } catch (err) {
      if (err.code === 'DUPLICATE_EMAIL') return sendErr(res, 409, err.message, { code: 'DUPLICATE_EMAIL' }), true;
      throw err;
    }
  }

  const contactMatch = pathname.match(/^\/api\/crm\/contacts\/([^/]+)$/);

  if (contactMatch && refuseWithoutProject(res, requestScope(req))) return true;

  if (contactMatch && method === 'GET') {
    const id = decodeURIComponent(contactMatch[1]);
    const contact = await getContact(id, requestScope(req));
    if (!contact) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    return sendOk(res, 200, contact, { contact }), true;
  }

  if (contactMatch && method === 'PUT') {
    const body = await parseJsonBody(req);
    const id = decodeURIComponent(contactMatch[1]);
    const patch = {};
    if (body.email !== undefined) patch.email = String(body.email || '').trim().toLowerCase() || null;
    if (body.data !== undefined) patch.data = (body.data && typeof body.data === 'object') ? body.data : {};
    if (body.source !== undefined) patch.source = String(body.source || '').trim();
    if (body.tags !== undefined) patch.tags = Array.isArray(body.tags) ? body.tags : [];
    const updated = await updateContact(id, patch, requestScope(req), { changedBy: String(req?.authUser?.email || '') });
    if (!updated) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    logActivity({ action: 'crm_contact.updated', entityType: 'crm_contact', entityId: id, summary: `CRM contact updated: ${updated.email || id}` });
    return sendOk(res, 200, updated, { contact: updated }), true;
  }

  if (contactMatch && method === 'DELETE') {
    const id = decodeURIComponent(contactMatch[1]);
    // deleteContact deletes by id alone, so prove the contact is this project's
    // first. Ownership runs through its CRM (as the list does), not the
    // contact's own project_id: older rows have a blank one (SC-1017).
    const owned = await getContact(id, null);
    const ownCrm = owned ? await getConfig(owned.crmConfigId, requestScope(req)) : null;
    if (!owned || !ownCrm) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    const deleted = await deleteContact(id, requestScope(req));
    if (!deleted) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    // The history goes with the person. A failure here is logged, not fatal: the contact is already gone.
    const notesGone = await deleteNotesForContact(id, requestScope(req));
    if (!notesGone.ok) console.error(`[crm] contact ${id} deleted but its history entries were not: ${notesGone.error}`);
    const changesGone = await deleteChangesForContact(id, requestScope(req));
    if (!changesGone.ok) console.error(`[crm] contact ${id} deleted but its change history was not: ${changesGone.error}`);
    const dealsGone = await dealsStore.deleteDealsForContact(id, requestScope(req));
    if (!dealsGone.ok) console.error(`[crm] contact ${id} deleted but its pipeline cards were not: ${dealsGone.error}`);
    const tasksGone = await tasksStore.deleteTasksForContact(id, requestScope(req));
    if (!tasksGone.ok) console.error(`[crm] contact ${id} deleted but its follow-up tasks were not: ${tasksGone.error}`);
    logActivity({ action: 'crm_contact.deleted', entityType: 'crm_contact', entityId: id, summary: `CRM contact deleted: ${id}` });
    return sendOk(res, 200, { deleted: true, id }, { deleted: true }), true;
  }

  // ── Contact timeline (SC-1140) ─────────────────────────────────────────────
  const timelineMatch = pathname.match(/^\/api\/crm\/contacts\/([^/]+)\/timeline$/);
  const timelineNoteMatch = pathname.match(/^\/api\/crm\/contacts\/([^/]+)\/timeline\/notes(?:\/([^/]+))?$/);
  if (timelineMatch || timelineNoteMatch) {
    const scope = requestScope(req);
    if (refuseWithoutProject(res, scope)) return true;
    const contactId = decodeURIComponent((timelineMatch || timelineNoteMatch)[1]);
    // Ownership runs through the contact's CRM, as the contact routes above do (SC-1017).
    const owned = await getContact(contactId, null);
    const ownCrm = owned ? await getConfig(owned.crmConfigId, scope) : null;
    if (!owned || !ownCrm) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;

    if (timelineMatch && method === 'GET') {
      const timeline = await loadTimeline(owned, scope);
      return sendOk(res, 200, timeline), true;
    }
    if (timelineNoteMatch && !timelineNoteMatch[2] && method === 'POST') {
      const body = await parseJsonBody(req);
      const saved = await addNote(contactId, body, { ...scope, userEmail: String(req?.authUser?.email || '') });
      if (!saved.ok) return sendErr(res, saved.status || 500, saved.error, { code: saved.status === 400 ? 'VALIDATION_ERROR' : 'SAVE_FAILED' }), true;
      return sendOk(res, 201, saved.data, { note: saved.data }), true;
    }
    if (timelineNoteMatch && timelineNoteMatch[2] && method === 'DELETE') {
      const gone = await deleteNote(contactId, decodeURIComponent(timelineNoteMatch[2]), scope);
      if (!gone.ok) return sendErr(res, gone.status || 500, gone.error, { code: gone.status === 404 ? 'NOT_FOUND' : 'SAVE_FAILED' }), true;
      return sendOk(res, 200, gone.data, gone.data), true;
    }
  }

  // ── Email a contact from the CRM (SC-1143) ────────────────────────────────
  const emailMatch = pathname.match(/^\/api\/crm\/contacts\/([^/]+)\/email$/);
  if (emailMatch && method === 'POST') {
    const scope = { ...requestScope(req), userEmail: String(req?.authUser?.email || '') };
    if (refuseWithoutProject(res, scope)) return true;
    if (checkSendLimit(req, res, 'crm.email.send')) return true;
    const contactId = decodeURIComponent(emailMatch[1]);
    const owned = await getContact(contactId, null);
    const ownCrm = owned ? await getConfig(owned.crmConfigId, scope) : null;
    if (!owned || !ownCrm) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    const body = await parseJsonBody(req);
    // {{firstName}}-style blanks are filled from the contact, so a template can be sent as it is.
    const values = contactEmail.contactValues(owned);
    const projectResult = await getPublicProjectById(scope.projectId).catch(() => null);
    const siteName = String(projectResult?.data?.name || '').trim();
    // A design from the Builder is looked up in THIS project and filled in here, never taken from the browser (SC-1169).
    const designId = String(body?.designId || '').trim();
    const design = designId ? await contactEmail.renderDesign({ designId, contact: owned, scope }) : null;
    if (design && !design.ok) return sendErr(res, design.status || 500, design.error, { code: design.status === 400 ? 'VALIDATION_ERROR' : design.status === 404 ? 'NOT_FOUND' : 'DESIGN_FAILED' }), true;
    const sent = await contactEmail.sendContactEmail({
      contact: owned,
      design: design ? design.data : undefined,
      subject: contactEmail.fillBlanks(body?.subject, values),
      body: contactEmail.fillBlanks(body?.body, values),
      scope,
      origin: getAppPublicOrigin(req),
      siteName,
    });
    if (!sent.ok) {
      const code = sent.unsubscribed ? 'UNSUBSCRIBED' : sent.notSetUp ? 'NOT_SET_UP' : sent.status === 400 ? 'VALIDATION_ERROR' : (sent.code || 'SEND_FAILED');
      return sendErr(res, sent.status || 500, sent.error, { code }), true;
    }
    logActivity({ action: 'crm_contact.emailed', entityType: 'crm_contact', entityId: contactId, summary: `CRM email sent to ${owned.email}` });
    return sendOk(res, 200, sent.data, sent.data), true;
  }

  // ── CRM Forms ────────────────────────────────────────────────────────────

  if (pathname === '/api/crm/forms' && method === 'GET') {
    const scope = requestScope(req);
    let crmConfigId = String(urlObj.searchParams.get('configId') || '').trim();
    if (!crmConfigId) {
      // Auto-resolve from project scope (e.g. builder module settings dropdown)
      const configs = await listConfigs(scope);
      crmConfigId = configs[0]?.id || '';
    }
    if (!crmConfigId) return sendOk(res, 200, [], { forms: [] }, { total: 0 }), true;
    const listed = await listForms(crmConfigId, scope);
    // A count that could not be read is null, never 0 (CLAUDE.md landmine 17).
    const counts = await countSubmissionsByForm(listed.map((f) => f.id), scope)
      .catch((err) => ({ ok: false, error: err?.message }));
    if (!counts.ok) console.error('[crm] Counting form submissions failed:', counts.error);
    const forms = listed.map((f) => ({ ...f, submissionCount: counts.ok ? (counts.data[f.id] ?? 0) : null }));
    return sendOk(res, 200, forms, { forms }, { total: forms.length }), true;
  }

  if (pathname === '/api/crm/forms' && method === 'POST') {
    const body = await parseJsonBody(req);
    const crmConfigId = String(body.crmConfigId || '').trim();
    const name = String(body.name || '').trim();
    if (!crmConfigId || !name) {
      return sendErr(res, 400, 'crmConfigId and name are required', { code: 'VALIDATION_ERROR' }), true;
    }
    if (!(await configBelongsToProject(crmConfigId, requestScope(req).projectId))) {
      return sendErr(res, 404, 'CRM not found', { code: 'NOT_FOUND' }), true;
    }
    const confirmProblem = confirmationSettingsProblem(body.handling, body.fields);
    if (confirmProblem) return sendErr(res, 400, confirmProblem, { code: 'VALIDATION_ERROR' }), true;
    const created = await createForm({
      crmConfigId,
      name,
      heading: String(body.heading || '').trim(),
      submitLabel: String(body.submitLabel || 'Submit').trim(),
      successMessage: String(body.successMessage || 'Thank you! Your information has been saved.').trim(),
      errorMessage: String(body.errorMessage || 'Something went wrong. Please try again.').trim(),
      accentColor: String(body.accentColor || '').trim(),
      styles: body.styles && typeof body.styles === 'object' && !Array.isArray(body.styles) ? body.styles : {},
      fields: Array.isArray(body.fields) ? body.fields : [],
      handling: body.handling !== undefined ? normalizeFormHandling(body.handling) : undefined,
    }, requestScope(req));
    if (!created) {
      const detail = getLastFormStoreError();
      return sendErr(
        res,
        500,
        detail || 'Failed to create CRM form. If styles were recently added, reload the Supabase API schema cache.',
        { code: 'CRM_FORM_SAVE_FAILED', details: detail ? [detail] : [] }
      ), true;
    }
    logActivity({ action: 'crm_form.created', entityType: 'crm_form', entityId: created.id, summary: `CRM form created: "${name}"` });
    return sendOk(res, 201, created, { form: created }), true;
  }

  const formMatch = pathname.match(/^\/api\/crm\/forms\/([^/]+)$/);

  if (formMatch && method === 'GET') {
    // Public — needed to render CRM forms on public landing pages
    const id = decodeURIComponent(formMatch[1]);
    const found = await getForm(id, { projectId: '', userId: '' });
    if (!found) return sendErr(res, 404, 'CRM form not found', { code: 'NOT_FOUND' }), true;
    // Anyone can read a form by id — a published page has to. The team's alert
    // addresses are not theirs to read, so a request with no signed-in user
    // gets only where the form sends visitors (task 86bcx188j). So does a
    // signed-in account from another project: only the owning project's
    // members and platform owners/admins get the full record.
    // "Go to a page" is resolved to the page's current address here too, and
    // the editor is told when that page has been deleted (task 86bcxmq23).
    const target = await findFormRedirectPage(found, found.projectId);
    // The list's id is internal too: a visitor's submit names the form and the
    // server works the list out from it (SC-1025).
    const { crmConfigId: _listId, ...publicFound } = found;
    const form = mayReadFullForm(req, found)
      ? { ...found, redirectPageMissing: target.missing }
      : { ...publicFound, handling: publicFormHandling(found.handling, target.page) };
    return sendOk(res, 200, form, { form }), true;
  }

  // GET /api/crm/forms/:id/submissions — admin only (not in the public
  // exemptions, which match /api/crm/forms/:id alone), within this project.
  const submissionsMatch = pathname.match(/^\/api\/crm\/forms\/([^/]+)\/submissions$/);
  if (submissionsMatch && method === 'GET') {
    const id = decodeURIComponent(submissionsMatch[1]);
    const scope = requestScope(req);
    const form = await getForm(id, scope);
    if (!form || (form.projectId && form.projectId !== scope.projectId)) {
      return sendErr(res, 404, 'CRM form not found', { code: 'NOT_FOUND' }), true;
    }
    const result = await listSubmissions(id, scope);
    if (!result.ok) {
      return sendErr(res, result.status || 500, `Could not read this form's submissions: ${result.error}`, { code: 'CRM_SUBMISSIONS_READ_FAILED' }), true;
    }
    return sendOk(res, 200, result.data, { submissions: result.data }, { total: result.data.length }), true;
  }

  if (formMatch && method === 'PUT') {
    const body = await parseJsonBody(req);
    const id = decodeURIComponent(formMatch[1]);
    const scope = requestScope(req);
    const existing = await getForm(id, scope);
    if (!existing) return sendErr(res, 404, 'CRM form not found', { code: 'NOT_FOUND' }), true;
    const patch = {};
    if (body.name !== undefined) patch.name = String(body.name || '').trim();
    if (body.heading !== undefined) patch.heading = String(body.heading || '').trim();
    if (body.submitLabel !== undefined) patch.submitLabel = String(body.submitLabel || '').trim();
    if (body.successMessage !== undefined) patch.successMessage = String(body.successMessage || '').trim();
    if (body.errorMessage !== undefined) patch.errorMessage = String(body.errorMessage || '').trim();
    if (body.accentColor !== undefined) patch.accentColor = String(body.accentColor || '').trim();
    if ('styles' in body && body.styles && typeof body.styles === 'object' && !Array.isArray(body.styles)) {
      patch.styles = body.styles;
    }
    // Only the keys the caller changed, merged onto the stored styles by the
    // store. The Builder's Form Appearance panel sends this, so its Padding or
    // Border change cannot carry a stale copy of every colour back with it.
    if (body.stylesPatch && typeof body.stylesPatch === 'object' && !Array.isArray(body.stylesPatch)) {
      patch.stylesPatch = body.stylesPatch;
    }
    // Only the question widths the caller changed ({ <key>: 'half'|'full' }),
    // applied to the stored questions by the store — the Builder panel's
    // counterpart of stylesPatch for fields (SC-860).
    if (body.fieldLayoutPatch && typeof body.fieldLayoutPatch === 'object' && !Array.isArray(body.fieldLayoutPatch)) {
      patch.fieldLayoutPatch = body.fieldLayoutPatch;
    }
    if (body.fields !== undefined) patch.fields = Array.isArray(body.fields) ? body.fields : [];
    // A save keeps every stored handling setting it does not send (SC-1141): the
    // form editor does not know the pipeline column, and the pipeline board sends
    // ONLY the column, so neither may wipe the other's settings.
    if (body.handling !== undefined) {
      const sent = body.handling && typeof body.handling === 'object' && !Array.isArray(body.handling) ? body.handling : {};
      patch.handling = normalizeFormHandling({ ...(existing.handling && typeof existing.handling === 'object' ? existing.handling : {}), ...sent });
    }
    if (patch.handling !== undefined || patch.fields !== undefined) {
      const confirmProblem = confirmationSettingsProblem(
        patch.handling !== undefined ? patch.handling : existing.handling,
        patch.fields !== undefined ? patch.fields : existing.fields
      );
      if (confirmProblem) return sendErr(res, 400, confirmProblem, { code: 'VALIDATION_ERROR' }), true;
    }
    const updated = await updateForm(id, patch, scope);
    if (!updated) {
      const detail = getLastFormStoreError();
      return sendErr(
        res,
        500,
        detail || 'Failed to update CRM form. If styles were recently added, reload the Supabase API schema cache.',
        { code: 'CRM_FORM_SAVE_FAILED', details: detail ? [detail] : [] }
      ), true;
    }
    logActivity({ action: 'crm_form.updated', entityType: 'crm_form', entityId: id, summary: `CRM form updated: "${updated.name}"` });
    return sendOk(res, 200, updated, { form: updated }), true;
  }

  if (formMatch && method === 'DELETE') {
    const id = decodeURIComponent(formMatch[1]);
    const scope = requestScope(req);
    // A form's submissions are only readable through the form, so deleting a
    // form that holds some would leave them in the database where nobody can
    // open them. Refuse instead, and say how many (SC-1088). A count that
    // could not be read refuses too: "could not tell" is not "none".
    const existingForm = await getForm(id, scope);
    if (!existingForm || (existingForm.projectId && existingForm.projectId !== scope.projectId)) {
      return sendErr(res, 404, 'CRM form not found', { code: 'NOT_FOUND' }), true;
    }
    if (!scope.projectId) {
      return sendErr(res, 400, 'Pick a project before deleting a form.', { code: 'PROJECT_REQUIRED' }), true;
    }
    const held = await countSubmissionsByForm([id], scope).catch((err) => ({ ok: false, error: err?.message }));
    if (!held.ok) {
      return sendErr(res, 503, `This form was not deleted, because its submissions could not be counted: ${held.error || 'unknown error'}. Try again in a moment.`, { code: 'CRM_SUBMISSIONS_COUNT_FAILED' }), true;
    }
    const submissionCount = held.data[id] ?? 0;
    if (submissionCount > 0) {
      const noun = submissionCount === 1 ? 'submission' : 'submissions';
      const withSubmissions = new URL(req.url, 'http://localhost').searchParams.get('withSubmissions') === '1';
      // The Submissions screen lists up to 500, which is also all it can
      // download, so a bigger pile is never deleted unseen.
      if (!withSubmissions || submissionCount > 500) {
        const how = submissionCount > 500
          ? 'It holds more than the 500 that can be downloaded at once, so it was not deleted.'
          : 'Download them from its Submissions screen first, then delete the form and its submissions together.';
        return sendErr(res, 409, `This form has ${submissionCount} ${noun}, and they can only be read through the form, so it was not deleted. ${how}`, { code: 'CRM_FORM_HAS_SUBMISSIONS', details: [`submissionCount: ${submissionCount}`] }), true;
      }
      const removed = await deleteSubmissionsByForm(id, scope);
      if (!removed.ok) {
        return sendErr(res, 503, `This form was not deleted, because its submissions could not be removed: ${removed.error}.`, { code: 'CRM_SUBMISSIONS_DELETE_FAILED' }), true;
      }
    }
    const deleted = await deleteForm(id, scope);
    if (!deleted) return sendErr(res, 404, 'CRM form not found', { code: 'NOT_FOUND' }), true;
    logActivity({ action: 'crm_form.deleted', entityType: 'crm_form', entityId: id, summary: `CRM form deleted: ${id}` });
    return sendOk(res, 200, { deleted: true, id }, { deleted: true }), true;
  }

  return false;
}

const manifest = {
  id: 'crm',
  label: 'CRM',
  prefixes: ['/api/crm'],
};

module.exports = { handle, manifest };
