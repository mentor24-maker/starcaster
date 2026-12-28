'use strict';

/**
 * routes/contacts.js
 * Contacts (all types), segments, and campaigns.
 *
 * Phase 2: Uses ContactsStore.js for the unified contacts table.
 * Segments and campaigns still use store.js (unchanged).
 *
 * Contact type is passed as a query param: GET /api/contacts?type=lead
 * Defaults to returning ALL types when no type filter is given.
 */

const { sendOk, sendErr, parseJsonBody, getUrlObj } = require('./http');
const { resolvePublicProjectForRequest } = require('../lib/publicSiteHostBinding');
const {
  listContacts, getContact, createContact,
  updateContact, deleteContact, importContacts,
  listContactTypes, rowToContact,
  searchContactsInProject,
  searchContactsAcrossProjects,
  ALL_PROJECTS_SCOPE_ID,
  assignContactFromProject,
  assignContactToProjects,
  listContactMembershipProjectIds,
} = require('../lib/ContactsStore');
const { listProjectsForUser, addMemberToProject } = require('../lib/projectsStore');
const {
  listSegments, createSegment, updateSegment, deleteSegment,
  listCampaigns, createCampaign, updateCampaign, deleteCampaign,
  listCampaignEvents, insertCampaignEvents,
  rowToCampaign,
} = require('../lib/store');
const {
  listContactPersonas,
  createContactPersona,
  getContactPersonaById,
  updateContactPersona,
  deleteContactPersona,
  rowToContactPersona,
} = require('../lib/contactPersonasStore');
const { logActivity } = require('../lib/activityLog');
const { validate }    = require('../lib/validate');
const { doorFailureStatus } = require('../lib/aiDoorStatus');
const {
  createContactProjectInvitation,
  acceptContactProjectInvitation,
  reopenAcceptedContactProjectInvitation,
  listContactProjectInvitations,
} = require('../lib/contactProjectInvitationsStore');
const { sendEmail } = require('../lib/mailer');
const { clientIp, checkEndpointLimit } = require('../lib/rateLimiter');
const { allowShared } = require('../lib/sharedRateLimit');
const { checkFormVisitStamp } = require('../lib/formVisitStamp');
const { isValidEmail } = require('../lib/validate');
const { getAppPublicOrigin } = require('../lib/appOrigin');
const { escapeHtml, plainSubjectText } = require('../lib/inviteEmailText');

// ---------------------------------------------------------------------------
// ID generator
// ---------------------------------------------------------------------------

function nextId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function requestScope(req) {
  const projectIds = Array.isArray(req?.projectContext?.projects)
    ? req.projectContext.projects.map((project) => String(project?.id || '').trim()).filter(Boolean)
    : [];
  return {
    projectId: String(req?.projectContext?.project?.id || '').trim(),
    userId: String(req?.authUser?.id || '').trim(),
    projectIds,
  };
}

function userCanAccessProject(scope, projectId) {
  const pid = String(projectId || '').trim();
  if (!pid) return false;
  if (pid === scope.projectId) return true;
  return Array.isArray(scope.projectIds) && scope.projectIds.includes(pid);
}

// ---------------------------------------------------------------------------
// Validation schemas
// ---------------------------------------------------------------------------

const CONTACT_CREATE_SCHEMA = {
  contactType:  { type: 'string', required: false, enum: ['lead','prospect','subscriber','member','partner','other','team-admin','team-editor', ''], default: '' },
  contactClass: { type: 'string', required: false, enum: ['persona','personality','personnel'], default: 'persona' },
  entityType:   { type: 'string', required: false, enum: ['Human', 'Agent'], default: 'Human' },
  email:       { type: 'string', required: false, format: 'email', maxLength: 254 },
  firstName:   { type: 'string', required: false, maxLength: 100, default: '' },
  lastName:    { type: 'string', required: false, maxLength: 100, default: '' },
  company:     { type: 'string', required: false, maxLength: 200, default: '' },
  phone:       { type: 'string', required: false, maxLength: 50,  default: '' },
  city:        { type: 'string', required: false, maxLength: 100, default: '' },
  country:     { type: 'string', required: false, maxLength: 100, default: '' },
  tags:        { type: 'array',  required: false, items: { type: 'string' }, default: [] },
  website:     { type: 'string', required: false, maxLength: 500, default: '' },
  youtube:     { type: 'string', required: false, maxLength: 500, default: '' },
  instagram:   { type: 'string', required: false, maxLength: 500, default: '' },
  tiktok:      { type: 'string', required: false, maxLength: 500, default: '' },
  facebook:    { type: 'string', required: false, maxLength: 500, default: '' },
  x:           { type: 'string', required: false, maxLength: 500, default: '' },
  bluesky:     { type: 'string', required: false, maxLength: 500, default: '' },
  patreon:     { type: 'string', required: false, maxLength: 500, default: '' },
  linkedin:    { type: 'string', required: false, maxLength: 500, default: '' },
  // No default, unlike its neighbours: a default writes the column on EVERY
  // create, and until docs/SQL/people_add_substack_column.sql has run that
  // column does not exist, so every new contact would be refused. Written only
  // when a caller actually sends one.
  substack:    { type: 'string', required: false, maxLength: 500 },
  source:      { type: 'string', required: false, maxLength: 200, default: '' },
  status:      { type: 'string', required: false, maxLength: 100, default: '' },
  notes:       { type: 'string', required: false, default: '' },
  customFields:{ type: 'object', required: false, default: {} },
};

// Boxes on the Contacts edit form that a PUT may empty with an explicit null.
// Deliberately a list, not "every schema key": a field the form does not show
// (contactType, customFields, substack, ...) must not be wipeable this way.
const CONTACT_CLEARABLE_FIELDS = [
  'firstName', 'lastName', 'company', 'phone', 'city', 'country', 'website', 'youtube',
  'instagram', 'tiktok', 'facebook', 'x', 'bluesky', 'patreon', 'linkedin', 'tags', 'notes',
];

const CONTACT_UPDATE_SCHEMA = { ...CONTACT_CREATE_SCHEMA };
// Make all fields optional for updates
Object.keys(CONTACT_UPDATE_SCHEMA).forEach(k => {
  CONTACT_UPDATE_SCHEMA[k] = { ...CONTACT_UPDATE_SCHEMA[k], required: false };
  delete CONTACT_UPDATE_SCHEMA[k].default;
});

const CONTACT_IMPORT_SCHEMA = {
  contacts:     { type: 'array',  required: true },
  contactType:  { type: 'string', required: false, enum: ['lead','prospect','subscriber','member','partner','other','team-admin','team-editor', ''] },
  contactClass: { type: 'string', required: false, enum: ['persona','personality','personnel'] },
};

const SEGMENT_CREATE_SCHEMA = {
  name:         { type: 'string', required: true,  minLength: 1, maxLength: 200 },
  rules:        { type: 'array',  required: false, default: [] },
  definition:   { type: 'object', required: false },
  segment_type: { type: 'string', required: false, default: 'email_list' }
};

const SEGMENT_UPDATE_SCHEMA = {
  name:         { type: 'string', required: false, minLength: 1, maxLength: 200 },
  rules:        { type: 'array',  required: false },
  definition:   { type: 'object', required: false },
  segment_type: { type: 'string', required: false }
};

const { CAMPAIGN_CREATE_SCHEMA } = require('../lib/campaignRules');

const CAMPAIGN_UPDATE_SCHEMA = {
  name:      { type: 'string', required: false, minLength: 1, maxLength: 200 },
  subject:   { type: 'string', required: false, minLength: 1, maxLength: 500 },
  content:   { type: 'string', required: false, minLength: 1 },
  segmentId: { type: 'string', required: false },
  status:    { type: 'string', required: false, maxLength: 100 },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * A contact's Substack: the `substack` column first, the old
 * custom_fields.substack second, for rows the column copy has not reached.
 */
function substackValue(contact) {
  return contact?.substack
    || contact?.customFields?.substack
    || contact?.custom_fields?.substack
    || '';
}

function segmentFieldValue(contact, key) {
  const field = String(key || '').trim();
  if (field === 'substack') return String(substackValue(contact)).trim();
  if (field === 'social') {
    return [
      contact?.youtube,
      contact?.instagram,
      contact?.tiktok,
      contact?.facebook,
      contact?.x,
      contact?.bluesky,
      contact?.patreon,
      contact?.linkedin,
      substackValue(contact),
      contact?.customFields?.medium || contact?.custom_fields?.medium,
    ]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(' | ');
  }
  if (field === 'forms') {
    const customForms = contact?.customFields?.forms ?? contact?.custom_fields?.forms;
    return customForms == null ? '' : String(customForms);
  }
  if (field === 'content') {
    const customContent = contact?.customFields?.content ?? contact?.custom_fields?.content;
    return customContent == null ? '' : String(customContent);
  }
  if (field === 'meetings') {
    const customMeetings = contact?.customFields?.meetings ?? contact?.custom_fields?.meetings;
    return customMeetings == null ? '' : String(customMeetings);
  }
  const camel = field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  const custom = (contact && typeof contact.customFields === 'object' && contact.customFields) || {};
  const raw = (
    contact?.[field] !== undefined ? contact[field]
    : contact?.[camel] !== undefined ? contact[camel]
    : custom[field]
  );
  if (Array.isArray(raw)) return raw.join(', ');
  return raw == null ? '' : String(raw);
}

function socialUsername(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!/^https?:\/\//i.test(text)) {
    return text.replace(/^@+/, '').toLowerCase();
  }
  try {
    const parsed = new URL(text);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('substack.com')) {
      return host.replace(/\.substack\.com$/, '').replace(/^www\./, '').toLowerCase();
    }
    const parts = parsed.pathname.split('/').map((part) => part.trim()).filter(Boolean);
    const last = parts.length ? parts[parts.length - 1] : '';
    return last.replace(/^@+/, '').toLowerCase();
  } catch {
    return text.replace(/^@+/, '').toLowerCase();
  }
}

function isEngagementField(field) {
  return String(field || '').startsWith('engagement_');
}

function slugifyEngagementToken(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function engagementMetricCount(contact, field, metricToken) {
  const custom = (contact && typeof contact.customFields === 'object' && contact.customFields)
    || (contact && typeof contact.custom_fields === 'object' && contact.custom_fields)
    || {};
  const base = String(field || '').replace(/^engagement_/, '');
  const metric = slugifyEngagementToken(metricToken);
  const directKeys = [`${base}_${metric}`, `engagement_${base}_${metric}`];
  for (const key of directKeys) {
    const raw = custom[key];
    if (raw != null && raw !== '') {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : 0;
    }
  }
  const nestedDirect = custom?.[base]?.[metric];
  if (nestedDirect != null && nestedDirect !== '') {
    const parsed = Number(nestedDirect);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const nestedEngagement = custom?.engagement?.[base]?.[metric];
  if (nestedEngagement != null && nestedEngagement !== '') {
    const parsed = Number(nestedEngagement);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function countMatchesBucket(count, bucket) {
  const n = Number(count) || 0;
  switch (String(bucket || '')) {
    case '0': return n === 0;
    case '1': return n === 1;
    case '2-5': return n >= 2 && n <= 5;
    case '6-10': return n >= 6 && n <= 10;
    case '10+': return n > 10;
    default: return false;
  }
}

function contactMatchesDefinitionFilters(contact, definition) {
  const filters = definition && typeof definition.filters === 'object' ? definition.filters : null;
  if (!filters) return null;
  const logicMode = String(definition?.logicMode || 'all').toLowerCase() === 'any' ? 'any' : 'all';
  const fallbackJoiner = logicMode === 'any' ? ' OR ' : ' AND ';
  const clauses = Array.isArray(definition?.clauses) && definition.clauses.length
    ? definition.clauses
        .map((clause, index) => ({
          id: String(clause?.id || '').trim().toUpperCase() || String.fromCharCode(65 + (index % 26)),
          field: String(clause?.field || '').trim(),
          mode: String(clause?.mode || 'contains').toLowerCase(),
          value: String(clause?.value || '').trim(),
        }))
        .filter((clause) => clause.field && (clause.mode === 'is_empty' || clause.mode === 'is_known' || clause.value))
    : Object.entries(filters)
        .map(([field, config], index) => {
          const mode = String(config?.mode || 'contains').toLowerCase();
          const value = String(config?.value || '').trim();
          if (mode === 'is_empty' || mode === 'is_known') return { id: String.fromCharCode(65 + (index % 26)), field, mode, value: '' };
          if (!value) return null;
          return { id: String.fromCharCode(65 + (index % 26)), field, mode, value };
        })
        .filter(Boolean);

  if (!clauses.length) return true;

  const clauseResults = {};
  clauses.forEach(({ id, field, mode, value }) => {
    if (isEngagementField(field)) {
      clauseResults[id] = countMatchesBucket(engagementMetricCount(contact, field, mode), value);
      return;
    }
    const rawValue = String(segmentFieldValue(contact, field) || '').trim();
    const haystack = ['youtube', 'instagram', 'tiktok', 'facebook', 'x', 'bluesky', 'patreon', 'linkedin', 'substack', 'medium']
      .includes(String(field || '').trim().toLowerCase())
      ? socialUsername(rawValue)
      : rawValue.toLowerCase();
    const needle = String(value || '').trim().toLowerCase();

    if (mode === 'is_empty') {
      clauseResults[id] = !rawValue;
      return;
    }
    if (mode === 'is_known') {
      clauseResults[id] = Boolean(rawValue);
      return;
    }
    if (mode === 'starts_with') {
      clauseResults[id] = haystack.startsWith(needle);
      return;
    }
    if (mode === 'ends_with') {
      clauseResults[id] = haystack.endsWith(needle);
      return;
    }
    if (mode === 'equals') {
      clauseResults[id] = haystack === needle;
      return;
    }
    clauseResults[id] = haystack.includes(needle);
  });

  const tokens = Array.isArray(definition?.logicTokens) && definition.logicTokens.length
    ? definition.logicTokens.map((token) => String(token || '').toUpperCase().trim()).filter(Boolean)
    : (String(definition?.logic || '').trim() || clauses.map((clause) => clause.id).join(fallbackJoiner))
        .toUpperCase().replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;

  const validIds = new Set(clauses.map((clause) => clause.id));
  const precedence = { OR: 1, AND: 2 };
  const output = [];
  const ops = [];
  let expectOperand = true;

  for (const token of tokens) {
    if (validIds.has(token)) {
      if (!expectOperand) return false;
      output.push(token);
      expectOperand = false;
      continue;
    }
    if (token === '(') {
      if (!expectOperand) return false;
      ops.push(token);
      continue;
    }
    if (token === ')') {
      if (expectOperand) return false;
      while (ops.length && ops[ops.length - 1] !== '(') output.push(ops.pop());
      if (!ops.length) return false;
      ops.pop();
      continue;
    }
    if (token === 'AND' || token === 'OR') {
      if (expectOperand) return false;
      while (ops.length && precedence[ops[ops.length - 1]] >= precedence[token]) output.push(ops.pop());
      ops.push(token);
      expectOperand = true;
      continue;
    }
    return false;
  }
  if (expectOperand) return false;
  while (ops.length) {
    const op = ops.pop();
    if (op === '(') return false;
    output.push(op);
  }

  const stack = [];
  for (const token of output) {
    if (validIds.has(token)) {
      stack.push(Boolean(clauseResults[token]));
      continue;
    }
    const right = stack.pop();
    const left = stack.pop();
    if (left === undefined || right === undefined) return false;
    stack.push(token === 'AND' ? (left && right) : (left || right));
  }

  return stack.length === 1 ? Boolean(stack[0]) : false;
}

function contactMatchesSegment(contact, segment) {
  const definitionMatch = contactMatchesDefinitionFilters(contact, segment?.definition);
  if (definitionMatch !== null) return definitionMatch;

  const rules = Array.isArray(segment.rules) ? segment.rules : [];
  if (!rules.length) return true;
  return rules.every((rule) => {
    const field  = String(rule.field    || '').toLowerCase();
    const op     = String(rule.operator || '').toLowerCase();
    const value  = String(rule.value    || '').toLowerCase();
    const source = String(segmentFieldValue(contact, field) || '').toLowerCase();
    if (op === 'contains') return source.includes(value);
    if (op === 'starts_with') return source.startsWith(value);
    if (op === 'ends_with')   return source.endsWith(value);
    if (op === 'is_empty')    return !source.trim();
    if (op === 'is_known')    return Boolean(source.trim());
    if (op === 'equals')      return source === value;
    return false;
  });
}

function computeCampaignStats(campaign, events = []) {
  const sent       = campaign.sentCount || 0;
  const openCount  = events.filter(e => (e.campaign_id || e.campaignId) === campaign.id && e.type === 'open').length;
  const clickCount = events.filter(e => (e.campaign_id || e.campaignId) === campaign.id && e.type === 'click').length;
  return {
    sent,
    opens:     openCount,
    clicks:    clickCount,
    openRate:  sent ? Number(((openCount  / sent) * 100).toFixed(1)) : 0,
    clickRate: sent ? Number(((clickCount / sent) * 100).toFixed(1)) : 0,
  };
}

function cleanSegmentRules(rules) {
  return (Array.isArray(rules) ? rules : [])
    .map(r => ({
      field:    String(r.field    || '').trim(),
      operator: String(r.operator || '').trim(),
      value:    String(r.value    || '').trim(),
    }))
    .filter((r) => {
      if (!r.field || !r.operator) return false;
      if (r.operator === 'is_known' || r.operator === 'is_empty') return true;
      return Boolean(r.value);
    });
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

async function handleContacts(req, res, pathname, method) {
  const urlObj = getUrlObj(req);

  // POST /api/contact — public landing-page form submission (no auth required)
  if (pathname === '/api/contact' && method === 'POST') {
    const body = await parseJsonBody(req);

    // Honeypot: reject bots that fill the hidden companyWebsite field
    if (String(body.companyWebsite || '').trim()) {
      return sendOk(res, 200, {}, { message: 'Thanks. Your information has been saved.' }), true;
    }

    // Page-visit stamp, same rule as POST /api/crm/contact-submit. A forged or
    // too-fast one gets the cheerful answer and nothing is written; an expired
    // one lets the form fetch a new stamp and resend. This form's own page
    // always sends one, so a missing stamp is a script, not an old embed.
    const stampVerdict = checkFormVisitStamp(body._stamp);
    if (stampVerdict !== 'ok') {
      console.warn(`[contact form] submission not saved, ${stampVerdict} page-visit stamp`);
      if (stampVerdict === 'missing') {
        return sendErr(res, 400, 'Please reload the page and try again.', { code: 'STAMP_REQUIRED' }), true;
      }
      const flag = stampVerdict === 'expired' ? { stampExpired: true } : {};
      return sendOk(res, 200, flag, { message: 'Thanks. Your information has been saved.', ...flag }), true;
    }
    // Shared speed limit (the same one the newer form address uses).
    if (!(await allowShared('crm.submit.ip', clientIp(req)))) {
      return sendOk(res, 200, {}, { message: 'Thanks. Your information has been saved.' }), true;
    }

    const email = normalizeEmail(body.email || '');
    if (!email) {
      return sendErr(res, 400, 'Email is required.', { code: 'VALIDATION_ERROR' }), true;
    }
    if (!isValidEmail(email)) {
      return sendErr(res, 400, 'Please enter a valid email address.', { code: 'VALIDATION_ERROR' }), true;
    }

    const firstName = String(body.firstName || '').trim().slice(0, 100);
    const lastName  = String(body.lastName  || '').trim().slice(0, 100);
    const phone     = String(body.phone     || '').trim().slice(0, 50);
    const formMode  = String(body.formMode  || '').trim().slice(0, 50);
    // This WRITES a lead, so the project has to be a real one — on a system
    // host the body's projectId is otherwise an unverified claim.
    const bind = await resolvePublicProjectForRequest(req, body.projectId);
    if (!bind.ok) return sendErr(res, bind.status || 403, bind.error, { code: bind.code }), true;
    const projectId = bind.projectId;
    const scope = { projectId, userId: '' };

    const result = await createContact({
      id: nextId('contact'),
      email,
      first_name: firstName,
      last_name: lastName,
      phone,
      contact_type: 'lead',
      source: formMode ? `form:${formMode}` : 'form',
    }, scope, { keepExistingPerson: true });

    if (!result.ok) {
      const isDupe = result.status === 409 || String(result.error).toLowerCase().includes('unique') || String(result.error).toLowerCase().includes('already');
      if (isDupe) {
        return sendOk(res, 200, {}, { message: 'Thanks. Your information has been saved.' }), true;
      }
      return sendErr(res, result.status || 500, result.error || 'Failed to save your information.'), true;
    }

    logActivity({
      action: 'contact.created',
      entityType: 'contact',
      entityId: nextId('ev'),
      summary: `Form lead captured: ${email}`,
      meta: { formMode, projectId },
    });

    return sendOk(res, 200, {}, { message: 'Thanks. Your information has been saved.' }), true;
  }

  if (pathname === '/api/contact-personas' && method === 'GET') {
    const typeObj = {};
    const typeParam = urlObj.searchParams.get('type');
    if (typeParam) typeObj.type = typeParam.trim();
    const result = await listContactPersonas(requestScope(req), typeObj);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const personas = (Array.isArray(result.data) ? result.data : []).map(rowToContactPersona);
    return sendOk(res, 200, personas, { personas }, { total: personas.length }), true;
  }

  if (pathname === '/api/contact-personas/mashup' && method === 'POST') {
    if (checkEndpointLimit(req, res, 'ai.contactPersona')) return true;
    const body = await parseJsonBody(req);
    const contactIds = Array.isArray(body.contactIds) ? body.contactIds : [];
    const personaName = String(body.personaName || '').trim();
    const topicFocus = String(body.topicFocus || '').trim();
    const tagsRaw = Array.isArray(body.tags) ? body.tags : String(body.tags || '').trim();

    if (!personaName || !contactIds.length) {
      return sendErr(res, 400, 'Persona name and target contacts are required', { code: 'VALIDATION_ERROR' }), true;
    }

    // Step 1: Securely extract Contacts matrix natively
    const conRes = await listContacts({ scope: requestScope(req) });
    if (!conRes.ok) return sendErr(res, conRes.status || 500, conRes.error), true;
    
    const targets = (Array.isArray(conRes.data) ? conRes.data : []).filter(c => contactIds.includes(String(c.id)));
    if (!targets.length) {
      return sendErr(res, 404, 'No matching contacts found for synthesis natively.', { code: 'NOT_FOUND' }), true;
    }

    // Step 2: Assemble Context Payload securely
    const contextLines = [];
    const { sbQuery, tableConfig } = require('../lib/supabase');
    
    for (let i = 0; i < targets.length; i++) {
        const c = targets[i];
        let transcriptBlock = "";
        
        // Match YouTube handle cleanly
        const ytHandle = String(c.youtube || '').split('/').pop().replace(/^@/, '').toLowerCase().trim();
        if (ytHandle) {
             // Only this project's own harvested transcripts, never another project's.
             const transcriptQuery = await require('../lib/projectScope').scopedListQuery(
               tableConfig().acquireYoutubeDetails,
               `channel_name=ilike.*${encodeURIComponent(ytHandle)}*&select=title,result_json&limit=5`,
               requestScope(req)
             );
             const res = await sbQuery({ 
               method: 'GET', 
               table: tableConfig().acquireYoutubeDetails, 
               query: transcriptQuery 
             });
             
             if (res.ok && Array.isArray(res.data)) {
                 const videos = res.data
                     .filter(row => row.result_json?.video?.transcript)
                     .map(row => `\t* Transcript [${row.title}]: ${String(row.result_json.video.transcript).slice(0, 8000)}...`);
                 if (videos.length) {
                     transcriptBlock = `\n\tAcquired YouTube Transcripts:\n${videos.join('\n')}`;
                 }
             }
        }

        contextLines.push(`--- Contact ${i+1} ---\nName: ${c.first_name} ${c.last_name}\nCompany: ${c.company}\nNotes: ${c.notes}\nEngagement Map: YT=${c.youtube} X=${c.x} LINKEDIN=${c.linkedin}\nCustom Matrix: ${JSON.stringify(c.custom_fields || {})}${transcriptBlock}`);
    }
    
    const contextDump = contextLines.join('\n\n');

    // Step 3: Trigger Vertex AI Inference natively
    const prompt = `You are an AI Synthesizer mapping a Hybrid Persona Voice.
Analyze the following CRM contact profiles which represent several distinct experts.
Synthesize their collective conversational style, backgrounds, and notes into a unified "Voice Guideline Matrix" defining Tone, Pacing, Lexicon, and core themes. 
The hybrid persona designation is "${personaName}". Focus Synthesis Topic: "${topicFocus || 'Holistic analysis'}".

Output solely the Voice Guidelines overview in highly professional markdown plain text. Do not output JSON. Do not output anything else.

RAW CONTACT MATRIX:
${contextDump}`;

    // Through the AI door (lib/aiClient.js generate, SC-847): the first
    // provider on Settings › APIs › AI provider that can pay answers. Plain
    // prose, not JSON: this endpoint wants the markdown guidelines themselves.
    // Until then it asked Gemini by name, which forced a JSON reply.
    const aiClient = require('../lib/aiClient');
    const systemPrompt = "You are a master communications architect and Voice Synthesizer.";
    const aiRes = await aiClient.generate({
      feature: 'contact_persona_synthesis',
      tier: 'strong',
      system: systemPrompt,
      messages: prompt,
      maxTokens: 8192,
      timeoutMs: 60000,
      scope: requestScope(req),
    });
    if (!aiRes.ok) return sendErr(res, doorFailureStatus(aiRes), `Persona synthesis failed: ${aiRes.error}`), true;
    const synthesizedVoice = aiRes.text;

    // Step 4: Inject Synthesized Persona Securely
    const payload = { persona: personaName, description: synthesizedVoice || 'Synthesis Failed.' };
    if ((Array.isArray(tagsRaw) && tagsRaw.length) || (!Array.isArray(tagsRaw) && tagsRaw)) {
      payload.tags = tagsRaw;
    }
    const createRes = await createContactPersona(payload, requestScope(req));
    
    if (!createRes.ok) return sendErr(res, createRes.status || 500, createRes.error), true;
    const created = Array.isArray(createRes.data) ? createRes.data[0] : createRes.data;
    
    logActivity({
      action: 'contact_persona.mashed', entityType: 'contact_persona', entityId: created.id,
      summary: `Persona Synthesis executed natively mapping ${targets.length} subjects.`
    });

    return sendOk(res, 201, rowToContactPersona(created), { persona: rowToContactPersona(created) }), true;
  }

  if (pathname === '/api/contact-personas' && method === 'POST') {
    const body = await parseJsonBody(req);
    const persona = String(body.persona || '').trim();
    const type = String(body.type || '').trim();
    const description = String(body.description || '').trim();
    if (!persona) return sendErr(res, 400, 'Persona name is required', { code: 'VALIDATION_ERROR' }), true;
    const payload = { persona, description };
    if (type) payload.type = type;
    const tags = Array.isArray(body.tags) ? body.tags : String(body.tags || '').trim();
    if ((Array.isArray(tags) && tags.length) || (!Array.isArray(tags) && tags)) {
      payload.tags = tags;
    }
    if (String(body.parentPersonaId || body.parent_persona_id || '').trim()) {
      payload.parentPersonaId = Number(body.parentPersonaId || body.parent_persona_id || 0) || null;
    }
    const result = await createContactPersona(payload, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const created = Array.isArray(result.data) ? result.data[0] : result.data;
    return sendOk(res, 201, rowToContactPersona(created), { persona: rowToContactPersona(created) }), true;
  }

  const personaMatch = pathname.match(/^\/api\/contact-personas\/(\d+)\/?$/);
  if (personaMatch && method === 'GET') {
    const result = await getContactPersonaById(Number(personaMatch[1]), requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!row) return sendErr(res, 404, 'Persona not found', { code: 'NOT_FOUND' }), true;
    return sendOk(res, 200, rowToContactPersona(row), { persona: rowToContactPersona(row) }), true;
  }

  if (personaMatch && method === 'PATCH') {
    const body = await parseJsonBody(req);
    const payload = {};
    if ('persona' in body) payload.persona = String(body.persona || '').trim();
    if ('type' in body) payload.type = String(body.type || '').trim();
    if ('description' in body) payload.description = String(body.description || '').trim();
    if ('tags' in body) {
      const tags = Array.isArray(body.tags) ? body.tags : String(body.tags || '').trim();
      if ((Array.isArray(tags) && tags.length) || (!Array.isArray(tags) && tags)) {
        payload.tags = tags;
      }
    }
    if (('parentPersonaId' in body || 'parent_persona_id' in body) && String(body.parentPersonaId || body.parent_persona_id || '').trim()) {
      payload.parentPersonaId = Number(body.parentPersonaId || body.parent_persona_id || 0) || null;
    }
    if ('persona' in payload && !payload.persona) {
      return sendErr(res, 400, 'Persona name is required', { code: 'VALIDATION_ERROR' }), true;
    }
    const result = await updateContactPersona(Number(personaMatch[1]), payload, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const updated = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!updated) return sendErr(res, 404, 'Persona not found', { code: 'NOT_FOUND' }), true;
    return sendOk(res, 200, rowToContactPersona(updated), { persona: rowToContactPersona(updated) }), true;
  }

  if (personaMatch && method === 'DELETE') {
    const result = await deleteContactPersona(Number(personaMatch[1]), requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const deleted = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!deleted) return sendErr(res, 404, 'Persona not found', { code: 'NOT_FOUND' }), true;
    return sendOk(res, 200, rowToContactPersona(deleted), { persona: rowToContactPersona(deleted) }), true;
  }

  // GET /api/contacts/search-in-project — search contacts in another project the user can access
  if (pathname === '/api/contacts/search-in-project' && method === 'GET') {
    const scope = requestScope(req);
    const projectId = String(urlObj.searchParams.get('projectId') || '').trim();
    const q = String(urlObj.searchParams.get('q') || '').trim();
    if (!projectId) return sendErr(res, 400, 'projectId is required', { code: 'VALIDATION_ERROR' }), true;

    let result;
    if (projectId === ALL_PROJECTS_SCOPE_ID) {
      result = await searchContactsAcrossProjects(q, { limit: 50, userScope: scope });
    } else {
      if (!userCanAccessProject(scope, projectId)) {
        return sendErr(res, 403, 'Project not found or access denied', { code: 'FORBIDDEN' }), true;
      }
      result = await searchContactsInProject(projectId, q, { limit: 50, userScope: scope });
    }
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const contacts = (Array.isArray(result.data) ? result.data : []).map(rowToContact);
    return sendOk(res, 200, contacts, { contacts }, { total: contacts.length }), true;
  }

  // POST /api/contacts/assign-from-project — link person into active project (membership row)
  if (pathname === '/api/contacts/assign-from-project' && method === 'POST') {
    const scope = requestScope(req);
    if (!scope.projectId) {
      return sendErr(res, 400, 'Active project is required', { code: 'NO_PROJECT' }), true;
    }
    const body = await parseJsonBody(req);
    const sourceContactId = String(body?.sourceContactId || body?.contactId || '').trim();
    const sourceProjectId = String(body?.sourceProjectId || body?.projectId || '').trim();
    if (!sourceContactId || !sourceProjectId) {
      return sendErr(res, 400, 'sourceContactId and sourceProjectId are required', { code: 'VALIDATION_ERROR' }), true;
    }
    if (sourceProjectId !== '__legacy__' && !userCanAccessProject(scope, sourceProjectId)) {
      return sendErr(res, 403, 'Project not found or access denied', { code: 'FORBIDDEN' }), true;
    }
    if (sourceProjectId !== '__legacy__' && sourceProjectId === scope.projectId) {
      return sendErr(res, 400, 'Choose a project other than the active project', { code: 'VALIDATION_ERROR' }), true;
    }
    if (sourceProjectId === ALL_PROJECTS_SCOPE_ID) {
      return sendErr(res, 400, 'Select a contact from a specific source project', { code: 'VALIDATION_ERROR' }), true;
    }
    const result = await assignContactFromProject({
      sourceContactId,
      sourceProjectId,
      newId: nextId('contact'),
      targetScope: scope,
      contactType: String(body?.contactType || '').trim() || undefined,
      contactClass: String(body?.contactClass || '').trim() || undefined,
    });
    if (!result.ok) {
      const isDupe = result.status === 409 || String(result.error).toLowerCase().includes('unique');
      return sendErr(res, isDupe ? 409 : result.status || 500, result.error,
        { code: isDupe ? 'DUPLICATE_EMAIL' : 'DB_ERROR' }), true;
    }
    const created = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!created) return sendErr(res, 500, 'Contact could not be assigned'), true;
    logActivity({
      action: 'contact.assigned_from_project',
      entityType: 'contact',
      entityId: created.id,
      summary: `Contact assigned from project ${sourceProjectId}: ${created.email || created.id}`,
      meta: { sourceProjectId, sourceContactId },
    });
    const contact = rowToContact(created);
    return sendOk(res, 201, contact, { contact }), true;
  }

  // GET /api/contacts — list, optionally filtered by type or class
  if (pathname === '/api/contacts' && method === 'GET') {
    const contactType = urlObj.searchParams.get('type') || undefined;
    const contactClass = urlObj.searchParams.get('class') || undefined;
    const result = await listContacts({ contactType, contactClass, scope: requestScope(req) });
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const contacts = (Array.isArray(result.data) ? result.data : []).map(rowToContact);
    return sendOk(res, 200, contacts, { contacts }, { total: contacts.length }), true;
  }

  // GET /api/contacts/types — list all contact types
  if (pathname === '/api/contacts/types' && method === 'GET') {
    const result = await listContactTypes();
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { types: result.data }), true;
  }

  // POST /api/contacts — create a contact
  if (pathname === '/api/contacts' && method === 'POST') {
    const body = await parseJsonBody(req);
    const v    = validate(CONTACT_CREATE_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;

    // Email is optional, but a contact needs SOMETHING to be found by (SC-1168).
    const hasIdentity = ['firstName', 'lastName', 'company', 'email']
      .some((k) => String(v.data[k] || '').trim());
    if (!hasIdentity) {
      return sendErr(res, 400, 'Enter a first name, last name, company or email for this contact.',
        { code: 'VALIDATION_ERROR' }), true;
    }

    // Email is optional but must be valid if provided
    const email = v.data.email ? normalizeEmail(v.data.email) : null;

    const result = await createContact({
      id:           nextId('contact'),
      project_id:   requestScope(req).project_id,
      contact_type: String(v.data.contactType || '').trim() || null,
      contact_class: String(v.data.contactClass || '').trim() || 'persona',
      email,
      ...v.data,
    }, requestScope(req));

    if (!result.ok) {
      const isDupe = result.status === 409 || String(result.error).toLowerCase().includes('unique');
      return sendErr(res, isDupe ? 409 : result.status || 500, result.error,
        { code: isDupe ? 'DUPLICATE_EMAIL' : 'DB_ERROR' }), true;
    }

    const created = Array.isArray(result.data) ? result.data[0] : result.data;
    logActivity({
      action: 'contact.created', entityType: 'contact', entityId: created.id,
      summary: `Contact added: ${email || created.id}`,
      meta: { contactType: v.data.contactType || '', contactClass: v.data.contactClass || 'persona' },
    });
    const contact = rowToContact(created);
    return sendOk(res, 201, contact, { contact }), true;
  }

  const contactMembershipsMatch = pathname.match(/^\/api\/contacts\/([^/]+)\/project-memberships$/);
  if (contactMembershipsMatch && method === 'GET') {
    const scope = requestScope(req);
    const contactId = decodeURIComponent(contactMembershipsMatch[1]);
    const result = await listContactMembershipProjectIds(contactId, scope);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const projectIds = Array.isArray(result.data) ? result.data : [];
    return sendOk(res, 200, projectIds, { projectIds }, { total: projectIds.length }), true;
  }

  // GET /api/contacts/:id/project-invitations — list pending invitations for a contact
  const contactInvitationsMatch = pathname.match(/^\/api\/contacts\/([^/]+)\/project-invitations$/);
  if (contactInvitationsMatch && method === 'GET') {
    const contactId = decodeURIComponent(contactInvitationsMatch[1]);
    const result = await listContactProjectInvitations(contactId);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    return sendOk(res, 200, result.data, { invitations: result.data }), true;
  }

  // POST /api/contacts/:id/invite-to-project — send a project invitation email to a contact
  const contactInviteMatch = pathname.match(/^\/api\/contacts\/([^/]+)\/invite-to-project$/);
  if (contactInviteMatch && method === 'POST') {
    const scope     = requestScope(req);
    const contactId = decodeURIComponent(contactInviteMatch[1]);
    const body      = await parseJsonBody(req);
    const projectId = String(body?.projectId || '').trim();

    if (!projectId) return sendErr(res, 400, 'projectId is required', { code: 'VALIDATION_ERROR' }), true;
    if (!userCanAccessProject(scope, projectId)) {
      return sendErr(res, 403, 'Project not found or access denied', { code: 'FORBIDDEN' }), true;
    }

    const contactRes = await getContact(contactId, scope);
    if (!contactRes.ok) return sendErr(res, contactRes.status || 404, contactRes.error), true;
    const contact = rowToContact(contactRes.data);
    if (!contact?.email) {
      return sendErr(res, 400, 'Contact must have an email address to receive an invitation.', { code: 'NO_EMAIL' }), true;
    }

    // One account can only send so many of these an hour: each goes out from
    // our own verified sender.
    if (!(await allowShared('contacts.invite.user', scope.userId || clientIp(req), { memoryFallback: true }))) {
      return sendErr(res, 429, 'You have sent a lot of invitations in the last hour. Try again later.', { code: 'RATE_LIMITED' }), true;
    }

    const projectsRes = await listProjectsForUser(scope.userId);
    const project = (Array.isArray(projectsRes.data) ? projectsRes.data : []).find((p) => p.id === projectId);
    const projectName = String(project?.name || 'a Starcaster project');

    const createRes = await createContactProjectInvitation({
      contactId,
      projectId,
      email: contact.email,
      invitedByUserId: scope.userId,
    });
    if (!createRes.ok) return sendErr(res, createRes.status || 500, createRes.error), true;

    const { invitation, rawToken } = createRes.data;
    const origin      = getAppPublicOrigin(req);
    const appOrigin   = String(origin || '').replace(/\/+$/, '');
    const inviteUrl   = `${appOrigin}/#project-invite=${encodeURIComponent(rawToken)}`;
    const logoUrl     = `${appOrigin}/images/logo_starcaster_600x200.png`;
    const contactName = escapeHtml([contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.email);
    const safeProjectName = escapeHtml(projectName);

    const html = `
      <div style="background-color:#f3f4f6; padding:24px 16px;">
        <div style="font-family:Arial,sans-serif; line-height:1.6; color:#111827; max-width:600px; margin:0 auto; border:1px solid #000; border-radius:20px; overflow:hidden; background:#ffffff;">
          <div style="background:#000; padding:0; line-height:0;">
            <img src="${logoUrl}" alt="Starcaster" style="display:block; width:100%; height:auto; margin:0; padding:0;" />
          </div>
          <div style="padding:2rem 2.5rem;">
            <h2 style="margin:0 0 1rem; text-align:center;">You're invited to ${safeProjectName}</h2>
            <p>Hi ${contactName},</p>
            <p>You've been invited to access <strong>${safeProjectName}</strong> on Starcaster.</p>
            <p style="margin:2rem 0; text-align:center;">
              <a href="${escapeHtml(inviteUrl)}" style="display:inline-block; padding:12px 32px; background:#0b3d7a; color:#fff; text-decoration:none; border-radius:6px; font-weight:600;">Accept Invitation</a>
            </p>
            <p style="font-size:0.9rem; color:#4b5563;">Or copy this link:<br><a href="${escapeHtml(inviteUrl)}">${escapeHtml(inviteUrl)}</a></p>
            <p style="font-size:0.85rem; color:#6b7280; margin-bottom:0;">This invitation expires in 7 days. If you did not expect this, you can ignore it.</p>
          </div>
        </div>
      </div>
    `.trim();

    const mail = await sendEmail({
      to: contact.email,
      subject: `You're invited to ${plainSubjectText(projectName)} on Starcaster`,
      html,
    });
    if (!mail.ok) {
      return sendErr(res, mail.status || 500, mail.error, { code: 'EMAIL_FAILED' }), true;
    }

    logActivity({
      action: 'contact.project_invitation_sent',
      entityType: 'contact',
      entityId: contactId,
      summary: `Project invitation sent to ${contact.email} for project ${projectName}`,
      meta: { projectId, invitationId: invitation.id },
    });

    return sendOk(res, 200, { invitation, emailed: true, email: contact.email }, { invitation }), true;
  }

  // POST /api/contacts/assign-to-projects — add membership(s) to selected projects
  if (pathname === '/api/contacts/assign-to-projects' && method === 'POST') {
    const scope = requestScope(req);
    const body = await parseJsonBody(req);
    const contactIds = Array.isArray(body?.contactIds)
      ? body.contactIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [String(body?.contactId || '').trim()].filter(Boolean);
    const projectIds = Array.isArray(body?.projectIds)
      ? body.projectIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [];
    if (!contactIds.length) {
      return sendErr(res, 400, 'contactIds is required', { code: 'VALIDATION_ERROR' }), true;
    }
    if (!projectIds.length) {
      return sendErr(res, 400, 'projectIds is required', { code: 'VALIDATION_ERROR' }), true;
    }
    for (const pid of projectIds) {
      if (!userCanAccessProject(scope, pid)) {
        return sendErr(res, 403, 'Project not found or access denied', { code: 'FORBIDDEN' }), true;
      }
    }

    const allAdded = [];
    const allSkipped = [];
    const errors = [];

    for (const contactId of contactIds) {
      const result = await assignContactToProjects({
        contactId,
        projectIds,
        userScope: scope,
        contactType: String(body?.contactType || '').trim() || undefined,
        contactClass: String(body?.contactClass || '').trim() || undefined,
      });
      if (!result.ok) {
        errors.push({ contactId, error: result.error, status: result.status });
        continue;
      }
      const payload = result.data || {};
      if (Array.isArray(payload.added)) allAdded.push(...payload.added.map((row) => ({ ...row, sourceContactId: contactId })));
      if (Array.isArray(payload.skipped)) allSkipped.push(...payload.skipped.map((row) => ({ ...row, sourceContactId: contactId })));
    }

    if (!allAdded.length && errors.length) {
      return sendErr(res, errors[0].status || 500, errors[0].error, { code: 'ASSIGN_FAILED', details: errors }), true;
    }

    logActivity({
      action: 'contact.assigned_to_projects',
      entityType: 'contact',
      entityId: contactIds[0],
      summary: `Contact assigned to ${allAdded.length} project membership(s)`,
      meta: { contactIds, projectIds, added: allAdded.length, skipped: allSkipped.length },
    });
    return sendOk(res, 201, { added: allAdded, skipped: allSkipped, errors }, {
      added: allAdded,
      skipped: allSkipped,
      errors,
    }), true;
  }

  // POST /api/contacts/accept-project-invite — accept a contact-project invitation token after login
  // No project context required; user just needs to be authenticated.
  if (pathname === '/api/contacts/accept-project-invite' && method === 'POST') {
    const body  = await parseJsonBody(req);
    const token = String(body?.token || '').trim();
    if (!token) return sendErr(res, 400, 'token is required', { code: 'VALIDATION_ERROR' }), true;

    const userEmail = String(req?.authUser?.email || '').trim().toLowerCase();
    const userId    = String(req?.authUser?.id    || '').trim();
    if (!userId) return sendErr(res, 401, 'Sign in to accept this invitation', { code: 'AUTH_REQUIRED' }), true;
    const result = await acceptContactProjectInvitation(token, userEmail);
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;

    // Put the link back to pending so the person can try again. Says whether it worked:
    // a stranded link must not be reported as retryable.
    const reopen = async () => {
      try {
        const r = await reopenAcceptedContactProjectInvitation(result.data?.invitation?.id);
        if (r && r.ok === false) {
          console.error('[accept-project-invite] could not reopen invitation', result.data?.invitation?.id, r.error || r.status);
          return false;
        }
        return true;
      } catch (err) {
        console.error('[accept-project-invite] could not reopen invitation', result.data?.invitation?.id, err?.message || err);
        return false;
      }
    };

    // Grant the accepting user membership in the invited project so they can switch to it
    const grantedProjectId = String(result.data?.projectId || '').trim();
    if (!grantedProjectId) {
      await reopen();
      return sendErr(res, 400, 'Could not join the project from this invitation', { code: 'INVITE_JOIN_FAILED' }), true;
    }
    const joined = await addMemberToProject(grantedProjectId, userId, 'member').catch((err) => ({
      ok: false, status: 500, error: String(err?.message || err),
    }));
    if (!joined?.ok) {
      const reopened = await reopen();
      const msg = reopened
        ? 'Could not add you to the project. Try the invitation link again.'
        : 'Could not add you to the project, and the invitation link could not be reset. Ask for a new invitation.';
      return sendErr(res, joined?.status || 500, msg, { code: 'INVITE_JOIN_FAILED' }), true;
    }

    return sendOk(res, 200, result.data, { projectId: result.data.projectId }), true;
  }

  // GET /api/contacts/:id
  const contactMatch = pathname.match(/^\/api\/contacts\/([^/]+)$/);
  if (contactMatch && method === 'GET') {
    const result = await getContact(decodeURIComponent(contactMatch[1]), requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const contact = rowToContact(result.data);
    return sendOk(res, 200, contact, { contact }), true;
  }

  // PUT /api/contacts/:id — update a contact
  if (contactMatch && method === 'PUT') {
    const body = await parseJsonBody(req);
    const v    = validate(CONTACT_UPDATE_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;

    // validate() drops empty values. An explicit null means "clear the email";
    // a blank string still changes nothing, as before (SC-1168).
    if (body && body.email === null) v.data.email = null;
    // The same for the other boxes on the edit form (SC-1170): an explicit null
    // empties the value; a blank string or a missing key still changes nothing.
    if (body) {
      for (const key of CONTACT_CLEARABLE_FIELDS) {
        if (body[key] === null) v.data[key] = key === 'tags' ? [] : '';
      }
    }

    const id     = decodeURIComponent(contactMatch[1]);

    // A contact needs SOMETHING to be found by, the same rule create and clone
    // apply. Judge the contact AS IT WOULD BE after the save (stored values
    // with this edit laid over them), not the edit alone: an edit that only
    // clears the phone is fine. Only checked when the edit touches one of the
    // four, so a legacy contact with none can still have its phone changed.
    const IDENTITY_KEYS = ['firstName', 'lastName', 'company', 'email'];
    if (IDENTITY_KEYS.some((k) => k in v.data)) {
      const current = await getContact(id, requestScope(req));
      if (!current.ok) return sendErr(res, current.status || 500, current.error), true;
      const row = Array.isArray(current.data) ? current.data[0] : current.data;
      if (row) {
        const stored = rowToContact(row);
        const after = IDENTITY_KEYS.some((k) => String((k in v.data ? v.data[k] : stored[k]) ?? '').trim());
        if (!after) {
          return sendErr(res, 400, 'Enter a first name, last name, company or email for this contact.',
            { code: 'VALIDATION_ERROR' }), true;
        }
      }
    }

    const result = await updateContact(id, v.data, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const updated = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!updated) return sendErr(res, 404, 'Contact not found', { code: 'NOT_FOUND' }), true;
    logActivity({
      action: 'contact.updated', entityType: 'contact', entityId: id,
      summary: `Contact updated: ${updated.email || id}`,
    });
    return sendOk(res, 201, rowToContact(result.data), { 
      contact: rowToContact(result.data) 
    }, { 
      contactType: v.data.contactType || '',
      contactClass: v.data.contactClass || 'persona'
    }), true;
  }

  // DELETE /api/contacts/:id
  if (contactMatch && method === 'DELETE') {
    const id     = decodeURIComponent(contactMatch[1]);
    const result = await deleteContact(id, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    logActivity({
      action: 'contact.deleted', entityType: 'contact', entityId: id,
      summary: `Contact deleted: ${id}`,
    });
    return sendOk(res, 200, { deleted: true, id }, { deleted: true }), true;
  }

  // POST /api/contacts/import
  if (pathname === '/api/contacts/import' && method === 'POST') {
    const body = await parseJsonBody(req);
    const v    = validate(CONTACT_IMPORT_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;

    const rows = v.data.contacts.map(row => ({ ...row, id: nextId('contact') }));
    const result = await importContacts(rows, { defaultType: v.data.contactType || null, defaultClass: v.data.contactClass || 'persona', scope: requestScope(req) });
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;

    const imported = result.data?.imported || 0;
    logActivity({
      action: 'contact.imported', entityType: 'contact',
      summary: `${imported} contact${imported !== 1 ? 's' : ''} imported`,
      meta: { count: imported, contactType: v.data.contactType || '', contactClass: v.data.contactClass || 'persona' },
    });
    return sendOk(res, 201, { imported }, { imported }, { total: imported }), true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Segments (unchanged from previous version)
// ---------------------------------------------------------------------------

async function handleSegments(req, res, pathname, method) {
  if (pathname === '/api/segments' && method === 'GET') {
    const scope = requestScope(req);
    const [segRes, conRes] = await Promise.all([listSegments(scope), listContacts({ scope })]);
    if (!segRes.ok) return sendErr(res, segRes.status || 500, segRes.error), true;
    const contacts = conRes.ok && Array.isArray(conRes.data) ? conRes.data.map(rowToContact) : [];
    const segments = (Array.isArray(segRes.data) ? segRes.data : []).map(seg => ({
      ...seg,
      audienceSize: seg.segment_type === 'youtube_comments' ? 'Dynamic' : contacts.filter(c => contactMatchesSegment(c, seg)).length,
    }));
    return sendOk(res, 200, segments, { segments }, { total: segments.length }), true;
  }

  const audienceMatch = pathname.match(/^\/api\/segments\/([^/]+)\/audience$/);
  if (audienceMatch && method === 'GET') {
    const segmentId = audienceMatch[1];
    const segRes = await listSegments(requestScope(req));
    if (!segRes.ok) return sendErr(res, segRes.status || 500, segRes.error), true;
    const segment = (Array.isArray(segRes.data) ? segRes.data : []).find(s => s.id === segmentId);
    if (!segment) return sendErr(res, 404, 'Segment not found', { code: 'NOT_FOUND' }), true;

    if (segment.segment_type === 'youtube_comments') {
      let queryStr = '';
      if (Array.isArray(segment.rules)) {
        const parts = [];
        for (const rule of segment.rules) {
          if (rule.field === 'comments_campaign' && rule.value) parts.push(`campaign_id=eq.${encodeURIComponent(rule.value)}`);
          if (rule.field === 'comments_topic' && rule.value) parts.push(`topic=eq.${encodeURIComponent(rule.value)}`);
          if (rule.field === 'comments_score' && rule.value) parts.push(`score=gte.${encodeURIComponent(rule.value)}`);
          if (rule.field === 'comments_text' && rule.value) parts.push(`text=ilike.*${encodeURIComponent(rule.value)}*`);
        }
        queryStr = parts.join('&');
      }
      
      const commentsStore = require('../lib/acquire/YoutubeCommentsStore');
      const audienceRes = await commentsStore.listContactableComments(queryStr, requestScope(req));
      if (!audienceRes.ok) return sendErr(res, audienceRes.status || 500, audienceRes.error), true;
      const audience = Array.isArray(audienceRes.data) ? audienceRes.data : [];
      return sendOk(res, 200, audience, { audience }, { total: audience.length }), true;
    } else {
      // standard email list contacts
      const scope = requestScope(req);
      const conRes = await listContacts({ scope });
      if (!conRes.ok) return sendErr(res, conRes.status || 500, conRes.error), true;
      const contacts = conRes.ok && Array.isArray(conRes.data) ? conRes.data.map(rowToContact) : [];
      const audience = contacts.filter(c => contactMatchesSegment(c, segment));
      return sendOk(res, 200, audience, { audience }, { total: audience.length }), true;
    }
  }

  if (pathname === '/api/segments' && method === 'POST') {
    const body = await parseJsonBody(req);
    const v    = validate(SEGMENT_CREATE_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;
    const result = await createSegment({
      id: nextId('segment'), name: v.data.name,
      rules: cleanSegmentRules(v.data.rules), definition: v.data.definition ?? null,
      segment_type: v.data.segment_type || 'email_list'
    }, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const created = Array.isArray(result.data) ? result.data[0] : result.data;
    logActivity({ action: 'segment.created', entityType: 'segment', entityId: created.id, summary: `Segment created: "${v.data.name}"` });
    return sendOk(res, 201, created, { segment: created }), true;
  }

  const segmentMatch = pathname.match(/^\/api\/segments\/([^/]+)$/);

  if (segmentMatch && method === 'PUT') {
    const body = await parseJsonBody(req);
    const v    = validate(SEGMENT_UPDATE_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;
    const id   = decodeURIComponent(segmentMatch[1]);
    const patch = {};
    if (v.data.name       !== undefined) patch.name       = v.data.name;
    if (v.data.rules      !== undefined) patch.rules      = cleanSegmentRules(v.data.rules);
    if (v.data.definition !== undefined) patch.definition = v.data.definition ?? null;
    if (v.data.segment_type !== undefined) patch.segment_type = v.data.segment_type;
    const result = await updateSegment(id, patch, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const updated = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!updated) return sendErr(res, 404, 'Segment not found', { code: 'NOT_FOUND' }), true;
    logActivity({ action: 'segment.updated', entityType: 'segment', entityId: id, summary: `Segment updated: "${updated.name || id}"` });
    return sendOk(res, 200, updated, { segment: updated }), true;
  }

  if (segmentMatch && method === 'DELETE') {
    const id     = decodeURIComponent(segmentMatch[1]);
    const result = await deleteSegment(id, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    logActivity({ action: 'segment.deleted', entityType: 'segment', entityId: id, summary: `Segment deleted: ${id}` });
    return sendOk(res, 200, { deleted: true, segmentId: id }, { deleted: true }), true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Campaigns (unchanged from previous version)
// ---------------------------------------------------------------------------

async function handleCampaigns(req, res, pathname, method) {
  if (pathname === '/api/campaigns' && method === 'GET') {
    const result = await listCampaigns(requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const campaigns = (Array.isArray(result.data) ? result.data : []).map(rowToCampaign);
    await Promise.all(campaigns.map(async (c) => {
      const evRes = await listCampaignEvents(c.id);
      c.stats = computeCampaignStats(c, evRes.ok && Array.isArray(evRes.data) ? evRes.data : []);
    }));
    return sendOk(res, 200, campaigns, { campaigns }, { total: campaigns.length }), true;
  }

  if (pathname === '/api/campaigns' && method === 'POST') {
    const body = await parseJsonBody(req);
    const v    = validate(CAMPAIGN_CREATE_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;
    const result = await createCampaign({ id: nextId('campaign'), ...v.data, segmentId: v.data.segmentId || null }, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const created  = Array.isArray(result.data) ? result.data[0] : result.data;
    const campaign = rowToCampaign(created);
    logActivity({ action: 'campaign.created', entityType: 'campaign', entityId: created.id, summary: `Campaign created: "${v.data.name}"` });
    return sendOk(res, 201, campaign, { campaign }), true;
  }

  const campaignMatch = pathname.match(/^\/api\/campaigns\/([^/]+)$/);
  if (campaignMatch && method === 'PATCH') {
    const campaignId = campaignMatch[1];
    const body = await parseJsonBody(req);
    const v = validate(CAMPAIGN_UPDATE_SCHEMA, body);
    if (!v.ok) return sendErr(res, 400, v.errors[0], { code: 'VALIDATION_ERROR', details: v.errors }), true;
    const patch = {};
    if (Object.prototype.hasOwnProperty.call(v.data, 'name')) patch.name = v.data.name;
    if (Object.prototype.hasOwnProperty.call(v.data, 'subject')) patch.subject = v.data.subject;
    if (Object.prototype.hasOwnProperty.call(v.data, 'content')) patch.content = v.data.content;
    if (Object.prototype.hasOwnProperty.call(v.data, 'segmentId')) patch.segment_id = v.data.segmentId || null;
    if (Object.prototype.hasOwnProperty.call(v.data, 'status')) patch.status = v.data.status;
    const result = await updateCampaign(campaignId, patch, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    const updated = Array.isArray(result.data) ? result.data[0] : result.data;
    const campaign = rowToCampaign(updated);
    logActivity({ action: 'campaign.updated', entityType: 'campaign', entityId: campaignId, summary: `Campaign updated: "${campaign.name}"` });
    return sendOk(res, 200, campaign, { campaign }), true;
  }

  if (campaignMatch && method === 'DELETE') {
    const campaignId = campaignMatch[1];
    const result = await deleteCampaign(campaignId, requestScope(req));
    if (!result.ok) return sendErr(res, result.status || 500, result.error), true;
    logActivity({ action: 'campaign.deleted', entityType: 'campaign', entityId: campaignId, summary: `Campaign deleted: ${campaignId}` });
    return sendOk(res, 200, { ok: true }, { ok: true }), true;
  }

  const sendMatch = pathname.match(/^\/api\/campaigns\/([^/]+)\/send$/);
  if (sendMatch && method === 'POST') {
    const campaignId = sendMatch[1];
    const scope = requestScope(req);
    const [campRes, segRes, conRes] = await Promise.all([listCampaigns(scope), listSegments(scope), listContacts({ scope })]);
    if (!campRes.ok) return sendErr(res, campRes.status || 500, campRes.error), true;
    const campaigns  = (Array.isArray(campRes.data) ? campRes.data : []).map(rowToCampaign);
    const campaign   = campaigns.find(c => c.id === campaignId);
    if (!campaign) return sendErr(res, 404, 'Campaign not found', { code: 'NOT_FOUND' }), true;
    const segments   = segRes.ok && Array.isArray(segRes.data) ? segRes.data : [];
    const contacts   = conRes.ok && Array.isArray(conRes.data) ? conRes.data.map(rowToContact) : [];
    const segment    = campaign.segmentId ? segments.find(s => s.id === campaign.segmentId) : null;
    const recipients = contacts.filter(c => !segment || contactMatchesSegment(c, segment));
    await updateCampaign(campaignId, { status: 'sent', sent_count: recipients.length, last_sent_at: new Date().toISOString() }, requestScope(req));
    const newEvents  = [];
    recipients.forEach(r => {
      if (Math.random() < 0.45) newEvents.push({ id: nextId('event'), campaignId, contactId: r.id, type: 'open' });
      if (Math.random() < 0.09) newEvents.push({ id: nextId('event'), campaignId, contactId: r.id, type: 'click' });
    });
    await insertCampaignEvents(newEvents);
    const stats  = computeCampaignStats({ ...campaign, sentCount: recipients.length }, newEvents);
    const payload = { message: 'Campaign send simulated', recipients: recipients.length, stats };
    logActivity({ action: 'campaign.sent', entityType: 'campaign', entityId: campaignId, summary: `Campaign "${campaign.name}" sent to ${recipients.length} recipients`, meta: stats });
    return sendOk(res, 200, payload, payload), true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function handle(req, res, pathname, method) {
  if (await handleContacts(req, res, pathname, method)) return true;
  if (await handleSegments(req, res, pathname, method)) return true;
  if (await handleCampaigns(req, res, pathname, method)) return true;
  return false;
}

const manifest = {
  id:       'contacts',
  label:    'Contacts, Segments & Campaigns',
  prefixes: ['/api/contacts', '/api/contact-personas', '/api/segments', '/api/campaigns'],
};

module.exports = { handle, manifest, segmentFieldValue, CONTACT_CREATE_SCHEMA };
