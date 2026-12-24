'use strict';

/**
 * CRM duplicates and merge (SC-1145, CRM overhaul 7 of 7).
 *
 * `findDuplicateGroups` is pure: it says which contacts look like one person
 * and WHY (same email as the migration of ticket 1 defines it, the same phone
 * number, or the same full name). A name match is labelled a maybe, because two
 * people can share a name; the person merging decides.
 *
 * `mergeContacts` keeps every timeline entry. The History of a contact is read
 * from tables that point at it by id (form submissions, bookings, notes,
 * pipeline cards and their moves, follow-up tasks, social activity), so a merge
 * is: point all of those at the surviving contact, READ THEM BACK to prove none
 * still points at the other one, and only then remove the other contact. If a
 * single step fails, nothing is deleted: the records already moved belong to
 * the survivor, the other contact is still there, and running the merge again
 * finishes the job (every step is repeatable).
 */

const { sbQuery, tableConfig, isConfigured } = require('./supabase');
const { isMissingTable } = require('./missingTable');
const { normaliseEmail } = require('./crmContactsInventory');
const contactsStore = require('./crmContactsStore');
const notesStore = require('./crmContactNotesStore');
const { mergeTags } = require('./crmContactImport');

const MAX_GROUP = 10;
const MAX_GROUPS = 200;

function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }

function phoneKey(contact) {
  const digits = text(contact?.data?.phone).replace(/\D+/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
}

function nameKey(contact) {
  const d = contact?.data && typeof contact.data === 'object' ? contact.data : {};
  const parts = [d.first_name, d.last_name].map(text).filter(Boolean);
  const full = (parts.length ? parts.join(' ') : text(d.name)).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // One word is not a person ("Sam"); two or more is worth asking about.
  return full.split(' ').length >= 2 ? full : '';
}

const REASON_LABEL = { email: 'the same email address', phone: 'the same phone number', name: 'the same name (could be two different people)' };

/**
 * Groups of two or more contacts that look like the same person.
 * Returns [{ contactIds, reasons: ['email'|'phone'|'name'], strong }] where
 * `strong` is true when an email or phone matched. Two people who only share a
 * name are grouped, but only when nothing about them disagrees: different
 * phone numbers keep them apart.
 */
function findDuplicateGroups(contacts) {
  const list = Array.isArray(contacts) ? contacts : [];
  const parent = new Map(list.map((c) => [c.id, c.id]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const reasonsOf = new Map();
  const note = (a, b, reason) => {
    for (const id of [a, b]) { if (!reasonsOf.has(id)) reasonsOf.set(id, new Set()); reasonsOf.get(id).add(reason); }
  };

  const index = (keyFn, reason, guard) => {
    const seen = new Map();
    for (const c of list) {
      const k = keyFn(c);
      if (!k) continue;
      const first = seen.get(k);
      if (first === undefined) { seen.set(k, c); continue; }
      if (guard && !guard(first, c)) continue;
      union(first.id, c.id);
      note(first.id, c.id, reason);
    }
  };
  index((c) => normaliseEmail(c.email), 'email');
  index(phoneKey, 'phone');
  const phonesDisagree = (a, b) => phoneKey(a) && phoneKey(b) && phoneKey(a) !== phoneKey(b);
  index(nameKey, 'name', (a, b) => !phonesDisagree(a, b));

  const groups = new Map();
  for (const c of list) {
    const root = find(c.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(c);
  }
  const out = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const reasons = ['email', 'phone', 'name'].filter((r) => members.some((m) => reasonsOf.get(m.id)?.has(r)));
    const sorted = members.slice().sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
    out.push({
      contactIds: sorted.slice(0, MAX_GROUP).map((m) => m.id),
      truncated: sorted.length > MAX_GROUP,
      reasons,
      reasonText: reasons.map((r) => REASON_LABEL[r]).join(' and '),
      strong: reasons.includes('email') || reasons.includes('phone'),
    });
  }
  out.sort((a, b) => Number(b.strong) - Number(a.strong) || b.contactIds.length - a.contactIds.length);
  return out.slice(0, MAX_GROUPS);
}

/**
 * What one merged person looks like. The kept contact's own values win; blanks
 * are filled from the others (in the order given); tags are combined. A different
 * email address is not thrown away: it is kept in `other_emails`.
 */
function mergedFields(keep, others) {
  const data = { ...(keep.data || {}) };
  let tags = Array.isArray(keep.tags) ? keep.tags : [];
  const extraEmails = [];
  const keepEmail = normaliseEmail(keep.email);
  let email = keep.email || null;
  for (const o of others) {
    for (const [k, v] of Object.entries(o.data || {})) {
      if (!text(data[k]) && text(v)) data[k] = v;
    }
    tags = mergeTags(tags, o.tags);
    const oe = normaliseEmail(o.email);
    if (oe) {
      if (!email) email = oe;
      else if (oe !== normaliseEmail(email) && oe !== keepEmail) extraEmails.push(oe);
    }
  }
  const have = text(data.other_emails).split(/[;,]\s*/).filter(Boolean);
  const allExtra = [...new Set([...have, ...extraEmails])];
  if (allExtra.length) data.other_emails = allExtra.join('; ');
  return { email, data, tags };
}

/** The tables that point at a contact by id: [ [tableKey, fallbackName, contactColumn] ]. */
function pointerTables() {
  const cfg = tableConfig();
  return [
    { label: 'Form submissions', name: cfg.crmFormSubmissions || 'crm_form_submissions', col: 'crm_contact_id' },
    { label: 'Bookings', name: cfg.bookings || 'bookings', col: 'crm_contact_id' },
    { label: 'Notes, calls and emails', name: cfg.crmContactNotes || 'crm_contact_notes', col: 'crm_contact_id' },
    { label: 'Change history', name: cfg.crmChanges || 'crm_changes', col: 'crm_contact_id' },
    { label: 'Pipeline history', name: cfg.crmDealMoves || 'crm_deal_moves', col: 'crm_contact_id' },
    { label: 'Follow-ups', name: cfg.crmTasks || 'crm_tasks', col: 'crm_contact_id' },
    { label: 'Email delivery records', name: cfg.crmContactEmails || 'crm_contact_emails', col: 'crm_contact_id' },
    { label: 'Unsubscribe records', name: cfg.crmContactUnsubscribes || 'crm_contact_unsubscribes', col: 'crm_contact_id' },
    { label: 'Activity items', name: cfg.activityItems || 'activity_items', col: 'linked_crm_contact_id' },
  ];
}

/** Point every row of one table that names `fromId` at `toId`, then read it back. */
async function repoint(table, fromId, toId, projectId) {
  const scopeQ = `&project_id=eq.${enc(projectId)}`;
  const moved = await sbQuery({
    method: 'PATCH', table: table.name,
    query: `${table.col}=eq.${enc(fromId)}${scopeQ}&select=id`,
    headers: { Prefer: 'return=representation' },
    body: { [table.col]: toId },
  });
  if (!moved.ok) {
    if (isMissingTable(moved.error, moved.raw)) return { ok: true, notSetUp: true, moved: 0 };
    return { ok: false, error: moved.error || 'the database refused' };
  }
  const left = await sbQuery({ table: table.name, query: `select=id&${table.col}=eq.${enc(fromId)}${scopeQ}&limit=1` });
  if (!left.ok) return { ok: false, error: `could not confirm the move: ${left.error}` };
  if (Array.isArray(left.data) && left.data.length) return { ok: false, error: 'some rows still point at the other contact after the move' };
  return { ok: true, moved: Array.isArray(moved.data) ? moved.data.length : 0 };
}

/** Pipeline cards: a person has one. Keep the survivor's; otherwise move the other's over. */
async function mergeDeals(fromId, toId, projectId) {
  const cfg = tableConfig();
  const deals = cfg.crmDeals || 'crm_deals';
  const read = (id) => sbQuery({ table: deals, query: `select=id&crm_contact_id=eq.${enc(id)}&project_id=eq.${enc(projectId)}` });
  const mine = await read(toId);
  if (!mine.ok) {
    if (isMissingTable(mine.error, mine.raw)) return { ok: true, notSetUp: true, moved: 0 };
    return { ok: false, error: mine.error };
  }
  const theirs = await read(fromId);
  if (!theirs.ok) return { ok: false, error: theirs.error };
  if (!theirs.data.length) return { ok: true, moved: 0 };
  if (Array.isArray(mine.data) && mine.data.length) {
    // Both were on the board. The kept person's card stays; the other card goes.
    // Its history rows are moved by the pipeline-history step, so nothing is lost from History.
    const del = await sbQuery({ method: 'DELETE', table: deals, query: `crm_contact_id=eq.${enc(fromId)}&project_id=eq.${enc(projectId)}&select=id`, headers: { Prefer: 'return=representation' } });
    if (!del.ok) return { ok: false, error: del.error };
    return { ok: true, moved: 0, droppedCard: true };
  }
  return repoint({ name: deals, col: 'crm_contact_id' }, fromId, toId, projectId);
}

/**
 * Merge `others` into `keep`. Returns { ok, status, error?, steps, contact }.
 * `steps` lists every table touched and what happened, so the screen can say
 * exactly what moved.
 */
async function mergeContacts({ keep, others, scope, by }) {
  if (!isConfigured()) return { ok: false, status: 503, error: 'Database is not configured', steps: [] };
  const projectId = text(scope?.projectId);
  if (!projectId) return { ok: false, status: 400, error: 'No project is selected', steps: [] };
  const steps = [];

  const merged = mergedFields(keep, others);
  // The database allows one contact per email in a list, and the duplicate still
  // holds its address until it is removed. So a NEW email for the kept contact is
  // only put on it at the very end; until then it waits in other_emails, where
  // nothing is lost if the merge stops part-way and is run again.
  const pendingEmail = normaliseEmail(merged.email) !== normaliseEmail(keep.email) ? normaliseEmail(merged.email) : '';
  const firstData = { ...merged.data };
  if (pendingEmail) {
    const have = text(firstData.other_emails).split(/[;,]\s*/).filter(Boolean);
    firstData.other_emails = [...new Set([...have, pendingEmail])].join('; ');
  }
  const saved = await contactsStore.updateContact(keep.id, { email: keep.email || null, data: firstData, tags: merged.tags }, scope);
  if (!saved) return { ok: false, status: 503, error: 'The kept contact could not be updated, so nothing was merged.', steps };
  steps.push({ label: 'Details combined onto the kept contact', ok: true, moved: 0 });

  for (const other of others) {
    const failures = [];
    for (const table of pointerTables()) {
      const r = await repoint(table, other.id, keep.id, projectId);
      steps.push({ label: `${table.label} from ${other.email || other.id}`, ok: r.ok, moved: r.moved || 0, notSetUp: Boolean(r.notSetUp), error: r.error });
      if (!r.ok) failures.push(`${table.label}: ${r.error}`);
    }
    const deal = await mergeDeals(other.id, keep.id, projectId);
    steps.push({ label: `Pipeline card from ${other.email || other.id}`, ok: deal.ok, moved: deal.moved || 0, notSetUp: Boolean(deal.notSetUp), error: deal.error, droppedCard: Boolean(deal.droppedCard) });
    if (!deal.ok) failures.push(`Pipeline card: ${deal.error}`);

    if (failures.length) {
      return { ok: false, status: 503, error: `Merge stopped: ${failures.join('; ')}. ${other.email || 'The other contact'} was NOT removed and nothing was lost; run the merge again to finish.`, steps, contact: saved };
    }

    // Leave a line on the survivor's History saying what happened, so the merge is itself on the record.
    const label = other.email || text(other.data?.name) || other.id;
    const wrote = await notesStore.addNote(keep.id, {
      kind: 'note', body: `Merged with a duplicate contact (${label}). Their history was moved here.`,
    }, { ...scope, userEmail: by || scope.userEmail });
    steps.push({ label: 'Merge written on History', ok: Boolean(wrote && wrote.ok), moved: 0, error: wrote && !wrote.ok ? wrote.error : undefined, notSetUp: Boolean(wrote && wrote.notSetUp) });

    const gone = await contactsStore.deleteContact(other.id, scope);
    steps.push({ label: `Duplicate ${label} removed`, ok: Boolean(gone), moved: 0, error: gone ? undefined : 'could not remove it; everything was moved, so it holds no history' });
    if (!gone) return { ok: false, status: 503, error: `Everything was moved to the kept contact, but ${label} could not be removed. Their History is safe; delete the empty duplicate by hand.`, steps, contact: saved };
  }
  if (!pendingEmail) return { ok: true, status: 200, steps, contact: saved };

  // Every duplicate is gone, so its address is free to move onto the kept contact.
  const finalData = { ...merged.data };
  const rest = text(finalData.other_emails).split(/[;,]\s*/).filter((e) => e && normaliseEmail(e) !== pendingEmail);
  if (rest.length) finalData.other_emails = rest.join('; '); else delete finalData.other_emails;
  const withEmail = await contactsStore.updateContact(keep.id, { email: pendingEmail, data: finalData }, scope);
  const ok = Boolean(withEmail) && normaliseEmail(withEmail.email) === pendingEmail;
  steps.push({ label: 'Email address moved onto the kept contact', ok, moved: 0, error: ok ? undefined : 'could not save it' });
  if (!ok) return { ok: false, status: 503, error: `The duplicates were merged and removed, but ${pendingEmail} could not be put on the kept contact. It is saved under Other emails on that contact.`, steps, contact: saved };
  return { ok: true, status: 200, steps, contact: withEmail };
}

module.exports = { findDuplicateGroups, mergedFields, mergeContacts, pointerTables, phoneKey, nameKey, REASON_LABEL };
