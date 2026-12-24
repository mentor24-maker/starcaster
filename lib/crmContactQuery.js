'use strict';

/**
 * CRM Find (SC-1144, CRM overhaul 6 of 7): the one place that decides which
 * contacts match a search and a set of conditions. Pure: it reads contacts and
 * a little context (pipeline stage, last booking) and answers; it never
 * touches the database, so a saved list that "updates itself" is just this
 * function run again on today's contacts.
 *
 * A filter looks like:
 *   { search: 'maria', match: 'all' | 'any',
 *     rules: [ { field, op, value } ] }
 *
 * Fields: `email`, `source`, `tags`, `stage` (pipeline column), `created`,
 * `booked`, or the key of any standard / custom field (read from contact.data).
 *
 * A rule that cannot be understood is REFUSED, never skipped: skipping one
 * widens the list silently, and a saved list that quietly includes everyone is
 * how an email goes to the wrong people (landmine 17: say why).
 */

const MAX_RULES = 20;
const MAX_VALUE = 200;
const DAY_MS = 86400000;

const TEXT_OPS = ['contains', 'not_contains', 'equals', 'not_equals', 'starts_with', 'is_empty', 'is_known'];
const TAG_OPS = ['has_tag', 'not_has_tag', 'is_empty', 'is_known'];
const STAGE_OPS = ['is', 'is_not', 'is_empty', 'is_known'];
const DATE_OPS = ['within_days', 'older_than_days'];
const BOOKED_OPS = ['within_days', 'is_empty', 'is_known'];
const NO_VALUE_OPS = ['is_empty', 'is_known'];

const BUILT_IN_FIELDS = {
  email: { label: 'Email', ops: TEXT_OPS },
  source: { label: 'Source', ops: TEXT_OPS },
  tags: { label: 'Tags', ops: TAG_OPS },
  stage: { label: 'Pipeline stage', ops: STAGE_OPS },
  created: { label: 'Added', ops: DATE_OPS },
  booked: { label: 'Last booking', ops: BOOKED_OPS },
};

const OP_WORDS = {
  contains: 'contains', not_contains: 'does not contain', equals: 'is', not_equals: 'is not',
  starts_with: 'starts with', is_empty: 'is empty', is_known: 'has a value',
  has_tag: 'has the tag', not_has_tag: 'does not have the tag',
  is: 'is', is_not: 'is not',
  within_days: 'is within the last (days)', older_than_days: 'is older than (days)',
};

function text(v) { return String(v ?? '').trim(); }
function lower(v) { return text(v).toLowerCase(); }

function opsFor(field) {
  const f = text(field);
  return BUILT_IN_FIELDS[f] ? BUILT_IN_FIELDS[f].ops : TEXT_OPS;
}

/** A field's plain name for a message: the built-in label, a configured label, or the key. */
function fieldLabel(field, fieldLabels = {}) {
  const f = text(field);
  if (BUILT_IN_FIELDS[f]) return BUILT_IN_FIELDS[f].label;
  return text(fieldLabels[f]) || f;
}

/**
 * Clean a filter that arrived from outside. Returns { ok: true, filter } or
 * { ok: false, error } naming the first rule that cannot be used.
 */
function normalizeFilter(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const search = text(raw.search).slice(0, MAX_VALUE);
  const match = raw.match === 'any' ? 'any' : 'all';
  const rawRules = raw.rules === undefined || raw.rules === null ? [] : raw.rules;
  if (!Array.isArray(rawRules)) return { ok: false, error: 'The conditions must be a list' };
  if (rawRules.length > MAX_RULES) return { ok: false, error: `A list can have at most ${MAX_RULES} conditions` };
  const rules = [];
  for (let i = 0; i < rawRules.length; i += 1) {
    const r = rawRules[i] && typeof rawRules[i] === 'object' ? rawRules[i] : {};
    const field = text(r.field);
    const op = text(r.op);
    const value = text(r.value).slice(0, MAX_VALUE);
    const n = i + 1;
    if (!field) return { ok: false, error: `Condition ${n}: choose what to look at` };
    if (!opsFor(field).includes(op)) return { ok: false, error: `Condition ${n}: "${op || 'nothing'}" is not something you can ask of ${fieldLabel(field)}` };
    if (!NO_VALUE_OPS.includes(op) && !value) return { ok: false, error: `Condition ${n}: ${fieldLabel(field)} ${OP_WORDS[op] || op} … needs a value` };
    if (DATE_OPS.includes(op) || (field === 'booked' && op === 'within_days')) {
      const days = Number(value);
      if (!Number.isInteger(days) || days < 0 || days > 3650) return { ok: false, error: `Condition ${n}: the number of days must be a whole number from 0 to 3650 (got "${value}")` };
    }
    rules.push({ field, op, value: NO_VALUE_OPS.includes(op) ? '' : value });
  }
  return { ok: true, filter: { search, match, rules } };
}

/** The text a contact holds for a field; tags come back as a list, never joined. */
function fieldValue(contact, field) {
  if (field === 'email') return text(contact.email);
  if (field === 'source') return text(contact.source);
  const d = contact.data && typeof contact.data === 'object' ? contact.data : {};
  const v = d[field];
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  return text(v);
}

function tagsOf(contact) {
  return (Array.isArray(contact.tags) ? contact.tags : []).map(lower).filter(Boolean);
}

/** A contact's display name, the same order the pipeline and follow-ups screens use. */
function contactLabel(contact) {
  const d = contact?.data && typeof contact.data === 'object' ? contact.data : {};
  const name = [d.first_name, d.last_name].map(text).filter(Boolean).join(' ');
  return name || text(d.name) || text(contact?.email) || 'Unnamed contact';
}

function lastBookingOf(contact, ctx) {
  const map = ctx && ctx.lastBooking;
  if (!map) return 0;
  const byId = map.get ? map.get(`id:${contact.id}`) : 0;
  const byEmail = map.get && contact.email ? map.get(`email:${lower(contact.email)}`) : 0;
  return Math.max(Number(byId) || 0, Number(byEmail) || 0);
}

function ruleMatches(contact, rule, ctx) {
  const { field, op } = rule;
  const want = lower(rule.value);
  const now = (ctx && ctx.now) || Date.now();

  if (field === 'tags') {
    const tags = tagsOf(contact);
    if (op === 'has_tag') return tags.includes(want);
    if (op === 'not_has_tag') return !tags.includes(want);
    if (op === 'is_empty') return tags.length === 0;
    return tags.length > 0;
  }
  if (field === 'stage') {
    const stageId = (ctx && ctx.stageByContact && ctx.stageByContact.get(contact.id)) || '';
    if (op === 'is') return stageId !== '' && stageId === text(rule.value);
    if (op === 'is_not') return stageId !== text(rule.value);
    if (op === 'is_empty') return stageId === '';
    return stageId !== '';
  }
  if (field === 'created') {
    const at = Date.parse(contact.createdAt || '');
    if (!Number.isFinite(at)) return false; // an unreadable date is in no window
    const days = Number(rule.value);
    return op === 'within_days' ? at >= now - days * DAY_MS : at < now - days * DAY_MS;
  }
  if (field === 'booked') {
    const last = lastBookingOf(contact, ctx);
    if (op === 'is_empty') return last === 0;
    if (op === 'is_known') return last > 0;
    return last > 0 && last >= now - Number(rule.value) * DAY_MS;
  }
  const have = lower(fieldValue(contact, field));
  switch (op) {
    case 'contains': return have.includes(want);
    case 'not_contains': return !have.includes(want);
    case 'equals': return have === want;
    case 'not_equals': return have !== want;
    case 'starts_with': return have.startsWith(want);
    case 'is_empty': return have === '';
    case 'is_known': return have !== '';
    default: return false;
  }
}

/** Does the free-text search appear in the name, email, source, tags or any field? */
function searchMatches(contact, term) {
  const q = lower(term);
  if (!q) return true;
  const d = contact.data && typeof contact.data === 'object' ? contact.data : {};
  const hay = [contactLabel(contact), contact.email, contact.source, ...tagsOf(contact),
    ...Object.values(d).map((v) => (Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? '' : String(v ?? '')))]
    .map(lower).join('\n');
  return hay.includes(q);
}

/** One rule written out for people: `Tags has the tag "junior tennis"`. */
function describeRule(rule, fieldLabels = {}, stageNames = {}) {
  const label = fieldLabel(rule.field, fieldLabels);
  const op = OP_WORDS[rule.op] || rule.op;
  if (NO_VALUE_OPS.includes(rule.op)) return `${label} ${op}`;
  const shown = rule.field === 'stage' ? (stageNames[rule.value] || rule.value) : rule.value;
  return `${label} ${op} "${shown}"`;
}

function matchesFilter(contact, filter, ctx) {
  if (!searchMatches(contact, filter.search)) return false;
  if (!filter.rules.length) return true;
  return filter.match === 'any'
    ? filter.rules.some((r) => ruleMatches(contact, r, ctx))
    : filter.rules.every((r) => ruleMatches(contact, r, ctx));
}

/**
 * Run a filter over contacts.
 * Returns { ok, matches, explanation } — `explanation` is '' when somebody
 * matched, and otherwise names the search or condition that found nobody, or
 * says that each condition finds people but no one fits all of them.
 */
function runFilter(contacts, input, ctx = {}, labels = {}) {
  const normalized = normalizeFilter(input);
  if (!normalized.ok) return { ok: false, error: normalized.error, matches: [], explanation: '' };
  const filter = normalized.filter;
  const all = Array.isArray(contacts) ? contacts : [];
  const matches = all.filter((c) => matchesFilter(c, filter, ctx));
  return { ok: true, filter, matches, explanation: matches.length ? '' : explainEmpty(all, filter, ctx, labels) };
}

function explainEmpty(all, filter, ctx, labels) {
  if (!all.length) return 'This CRM list has no contacts yet.';
  const fieldLabels = labels.fieldLabels || {};
  const stageNames = labels.stageNames || {};
  const parts = [];
  if (filter.search && !all.some((c) => searchMatches(c, filter.search))) {
    parts.push(`No contact's name, email, source, tags or fields contain "${filter.search}".`);
  }
  const base = filter.search ? all.filter((c) => searchMatches(c, filter.search)) : all;
  const dead = filter.rules.filter((r) => !base.some((c) => ruleMatches(c, r, ctx)));
  dead.forEach((r) => parts.push(`Nobody matches: ${describeRule(r, fieldLabels, stageNames)}.`));
  if (!parts.length) {
    if (filter.rules.length > 1 && filter.match === 'all') {
      parts.push('Each condition finds somebody, but no one fits all of them. Try "any" instead of "all", or remove one condition.');
    } else if (filter.search && filter.rules.length) {
      parts.push(`"${filter.search}" finds ${base.length}, but none of them fit the conditions.`);
    } else {
      parts.push('Nobody matches.');
    }
  }
  return parts.join(' ');
}

/** Every tag in use, with how many contacts carry it, most used first. */
function tagCounts(contacts) {
  const counts = new Map();
  for (const c of contacts || []) {
    for (const raw of Array.isArray(c.tags) ? c.tags : []) {
      const tag = text(raw);
      if (!tag) continue;
      const key = tag.toLowerCase();
      const row = counts.get(key) || { tag, count: 0 };
      row.count += 1;
      counts.set(key, row);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Add a tag to a tag list unless it is there (any capitalisation). */
function withTag(tags, tag) {
  const list = Array.isArray(tags) ? tags.map(text).filter(Boolean) : [];
  const t = text(tag);
  if (!t || list.some((x) => x.toLowerCase() === t.toLowerCase())) return list;
  return [...list, t];
}
function withoutTag(tags, tag) {
  const t = lower(tag);
  return (Array.isArray(tags) ? tags : []).map(text).filter((x) => x && x.toLowerCase() !== t);
}

module.exports = {
  MAX_RULES, BUILT_IN_FIELDS, TEXT_OPS, OP_WORDS,
  normalizeFilter, runFilter, ruleMatches, searchMatches, describeRule, fieldLabel, opsFor,
  contactLabel, tagCounts, withTag, withoutTag, fieldValue,
};
