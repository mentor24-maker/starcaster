'use strict';

/**
 * CRM Find (SC-1144): loads what a filter needs (pipeline stages, bookings),
 * runs it, and applies bulk actions to the people it found. The matching
 * rules themselves are pure and live in lib/crmContactQuery.js.
 *
 * Every read that a filter DEPENDS on fails loudly: if the pipeline or the
 * bookings cannot be read, a "stage is Won" list must not quietly come back
 * empty or full (landmine 17). Reads the filter does not use cannot fail it.
 */

const contactsStore = require('./crmContactsStore');
const dealsStore = require('./crmDealsStore');
const bookingStore = require('./bookingStore');
const query = require('./crmContactQuery');
const timeline = require('./crmContactTimeline');

const MAX_BULK = 500;
const MAX_BULK_EMAIL = 100;
const BOOKINGS_PER_CALENDAR = 500;

function text(v) { return String(v ?? '').trim(); }

function usesField(filter, field) {
  return (filter?.rules || []).some((r) => r.field === field);
}

/** Last non-cancelled booking time per contact id and per visitor email (ms). */
async function loadLastBookings(scope) {
  const cals = await bookingStore.listCalendars(100, scope);
  if (!cals.ok) return { ok: false, error: `The booking calendars could not be read: ${cals.error}` };
  const last = new Map();
  let capped = false;
  for (const cal of cals.data || []) {
    const res = await bookingStore.listBookings(BOOKINGS_PER_CALENDAR, cal.id, {}, scope);
    if (!res.ok) return { ok: false, error: `The bookings of "${cal.name || cal.id}" could not be read: ${res.error}` };
    if ((res.data || []).length >= BOOKINGS_PER_CALENDAR) capped = true;
    for (const b of res.data || []) {
      if (b.status === 'cancelled') continue;
      const at = Date.parse(b.startsAt);
      if (!Number.isFinite(at)) continue;
      const keys = [];
      if (b.crmContactId) keys.push(`id:${b.crmContactId}`);
      if (b.visitorEmail) keys.push(`email:${text(b.visitorEmail).toLowerCase()}`);
      for (const k of keys) if (!last.has(k) || last.get(k) < at) last.set(k, at);
    }
  }
  return { ok: true, last, capped };
}

/**
 * Everything one Find screen needs for a CRM list: the contacts, the pipeline
 * columns, each person's column, and (only when the filter asks) bookings.
 * Returns { ok, status, error } on failure.
 */
async function loadFindData(configId, scope, filter = null) {
  const contacts = await contactsStore.listContactsChecked(configId, null);
  if (!contacts.ok) return { ok: false, status: 503, error: `The contacts could not be read: ${contacts.error}` };

  const stages = await dealsStore.listStages(configId, scope);
  const deals = stages.ok ? await dealsStore.listDeals(configId, scope) : stages;
  const pipelineOk = stages.ok && deals.ok;
  if (!pipelineOk && usesField(filter, 'stage')) {
    return { ok: false, status: 503, error: `The pipeline could not be read, so a list by pipeline stage cannot be answered: ${stages.ok ? deals.error : stages.error}` };
  }
  const stageByContact = new Map();
  if (pipelineOk) for (const d of deals.data) stageByContact.set(d.crmContactId, d.stageId);

  let lastBooking = null;
  let bookingsCapped = false;
  if (usesField(filter, 'booked')) {
    const b = await loadLastBookings(scope);
    if (!b.ok) return { ok: false, status: 503, error: b.error };
    lastBooking = b.last;
    bookingsCapped = b.capped;
  }
  return {
    ok: true,
    contacts: contacts.data,
    stages: pipelineOk ? stages.data : [],
    pipelineError: pipelineOk ? '' : (stages.ok ? deals.error : stages.error),
    ctx: { stageByContact, lastBooking, now: Date.now() },
    bookingsCapped,
  };
}

/** The labels a "nobody matches" message needs: field keys to names, stage ids to names. */
function labelsFor(config, stages) {
  const fieldLabels = {};
  for (const f of config?.customFields || []) if (f.key) fieldLabels[f.key] = f.label || f.key;
  const stageNames = {};
  for (const s of stages || []) stageNames[s.id] = s.name;
  return { fieldLabels, stageNames };
}

/** The columns a person can be filtered on: built-in ones, then this CRM's own fields. */
function filterFields(config, stages) {
  const out = Object.entries(query.BUILT_IN_FIELDS).map(([key, f]) => ({ key, label: f.label, ops: f.ops, kind: key }));
  const seen = new Set(out.map((f) => f.key));
  const pretty = (k) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const std = (config?.standardFields || []).filter((k) => typeof k === 'string' && k && k !== 'email' && k !== 'tags');
  for (const key of std) {
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: pretty(key), ops: query.TEXT_OPS, kind: 'text' });
  }
  for (const f of config?.customFields || []) {
    if (!f.key || seen.has(f.key)) continue;
    seen.add(f.key);
    out.push({ key: f.key, label: f.label || f.key, ops: query.TEXT_OPS, kind: 'text', options: f.options || [] });
  }
  return out;
}

function rowFor(contact, ctx, stageNames) {
  const stageId = (ctx.stageByContact && ctx.stageByContact.get(contact.id)) || '';
  return {
    id: contact.id,
    label: query.contactLabel(contact),
    email: contact.email || '',
    phone: text(contact.data?.phone),
    source: contact.source || '',
    tags: Array.isArray(contact.tags) ? contact.tags : [],
    stageId,
    stageName: stageId ? (stageNames[stageId] || '') : '',
    createdAt: contact.createdAt || '',
  };
}

/** Run a filter against a CRM list: { ok, rows, total, explanation, ... } or { ok: false, status, error }. */
async function findContacts(config, scope, filterInput) {
  const normalized = query.normalizeFilter(filterInput);
  if (!normalized.ok) return { ok: false, status: 400, error: normalized.error };
  const data = await loadFindData(config.id, scope, normalized.filter);
  if (!data.ok) return data;
  const labels = labelsFor(config, data.stages);
  const result = query.runFilter(data.contacts, normalized.filter, data.ctx, labels);
  if (!result.ok) return { ok: false, status: 400, error: result.error };
  return {
    ok: true,
    status: 200,
    filter: result.filter,
    total: data.contacts.length,
    matched: result.matches.length,
    explanation: result.explanation,
    rows: result.matches.map((c) => rowFor(c, data.ctx, labels.stageNames)),
    stages: data.stages,
    pipelineError: data.pipelineError,
    notes: data.bookingsCapped ? [`Only each calendar's first ${BOOKINGS_PER_CALENDAR} bookings were read, so "last booking" may miss older ones.`] : [],
    tags: query.tagCounts(data.contacts),
    contacts: result.matches,
  };
}

/**
 * Apply one action to a set of contacts of one CRM list. Each person is
 * handled on their own and reported on their own: a failure for one never
 * hides, and never stops, the rest.
 * action: add_tag | remove_tag | move_stage | email
 */
async function applyBulk({ config, scope, contacts, action, tag, stageId, send }) {
  const results = [];
  const done = (c, ok, detail = '') => results.push({ id: c.id, label: query.contactLabel(c), ok, detail });

  if (action === 'add_tag' || action === 'remove_tag') {
    const t = text(tag);
    if (!t) return { ok: false, status: 400, error: 'Say which tag' };
    for (const c of contacts) {
      const next = action === 'add_tag' ? query.withTag(c.tags, t) : query.withoutTag(c.tags, t);
      const same = next.length === (c.tags || []).length && next.every((x, i) => x === (c.tags || [])[i]);
      if (same) { done(c, true, action === 'add_tag' ? 'already tagged' : 'did not have it'); continue; }
      const saved = await contactsStore.updateContact(c.id, { tags: next }, scope);
      if (saved) done(c, true); else done(c, false, 'the contact could not be saved');
    }
  } else if (action === 'move_stage') {
    const stages = await dealsStore.listStages(config.id, scope);
    if (!stages.ok) return { ok: false, status: stages.status || 503, error: `The pipeline could not be read: ${stages.error}` };
    if (!stages.data.some((s) => s.id === text(stageId))) return { ok: false, status: 400, error: 'That pipeline column does not exist' };
    const deals = await dealsStore.listDeals(config.id, scope);
    if (!deals.ok) return { ok: false, status: deals.status || 503, error: `The pipeline cards could not be read: ${deals.error}` };
    const dealOf = new Map(deals.data.map((d) => [d.crmContactId, d]));
    for (const c of contacts) {
      const existing = dealOf.get(c.id);
      const r = existing
        ? await dealsStore.moveDeal(existing.id, stageId, scope)
        : await dealsStore.createDeal({ crmConfigId: config.id, crmContactId: c.id, stageId, note: 'Added from Find' }, scope);
      if (!r.ok) done(c, false, r.error);
      else done(c, true, r.unchanged ? 'already in that column' : (existing ? '' : 'added to the pipeline'));
    }
  } else if (action === 'email') {
    if (contacts.length > MAX_BULK_EMAIL) return { ok: false, status: 400, error: `At most ${MAX_BULK_EMAIL} people can be emailed at once; this list has ${contacts.length}. Narrow it first.` };
    for (const c of contacts) {
      const r = await send(c);
      if (r.ok) done(c, true, r.data && r.data.logged === false ? 'sent, but not written to History' : '');
      else done(c, false, r.unsubscribed ? 'has unsubscribed' : r.error);
    }
  } else {
    return { ok: false, status: 400, error: 'That action is not one this screen knows' };
  }
  const failed = results.filter((r) => !r.ok).length;
  return { ok: true, status: 200, results, succeeded: results.length - failed, failed };
}

const EXPORT_CONCURRENCY = 4;

/** The columns the export adds after the built-in ones: every standard and custom field except phone, which has its own. */
function exportColumns(config, stages) {
  return filterFields(config, stages)
    .filter((f) => f.kind === 'text' && f.key !== 'phone')
    .map((f) => ({ key: f.key, label: f.label }));
}

/**
 * What the spreadsheet needs that a Find row does not carry (SC-1156): each
 * person's own field values and the date of their newest History entry.
 * `lastActivity` is '' when History is genuinely empty; `unread` names the
 * places History could not be read, so the file never says "none" for a
 * person whose History simply failed to load.
 * Returns { ok, columns, people: { [id]: { values, lastActivity, unread } } }.
 */
async function exportDetails({ config, scope, contacts, stages }) {
  const columns = exportColumns(config, stages);
  const people = {};
  let next = 0;
  async function worker() {
    while (next < contacts.length) {
      const c = contacts[next++];
      const values = {};
      for (const col of columns) values[col.key] = query.fieldValue(c, col.key);
      let lastActivity = '';
      let unread = [];
      try {
        const tl = await timeline.loadTimeline(c, scope);
        unread = tl.sources.filter((s) => !s.ok && !s.skipped).map((s) => s.label);
        const newest = tl.events.map((e) => Date.parse(e.at)).filter(Number.isFinite).sort((a, b) => b - a)[0];
        if (newest) lastActivity = new Date(newest).toISOString();
      } catch (e) {
        unread = ['History'];
      }
      people[c.id] = { values, lastActivity, unread };
    }
  }
  await Promise.all(Array.from({ length: Math.min(EXPORT_CONCURRENCY, contacts.length) }, worker));
  return { ok: true, columns, people };
}

module.exports = { exportDetails, exportColumns, MAX_BULK, MAX_BULK_EMAIL, loadFindData, findContacts, applyBulk, filterFields, labelsFor };
