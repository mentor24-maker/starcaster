'use strict';

/**
 * CRM import (SC-1145, CRM overhaul 7 of 7): bring people in from a spreadsheet.
 *
 * Everything here that DECIDES is pure and tested without a database:
 *   parseCsv          the file's text -> rows
 *   suggestMapping    which column probably holds which field
 *   planImport        what each row would do: add, update, or skip WITH A REASON
 * `runImport` is the only part that writes, and it follows the plan exactly, so
 * the preview and the import can never disagree: both call planImport.
 *
 * "Same person" is ONE definition shared with the migration of ticket 1
 * (lib/crmContactsInventory.js normaliseEmail): the address, trimmed and
 * lower-cased. A row is never silently dropped or silently merged: every row of
 * the file ends up counted as added, updated or skipped, and a skip names its
 * line and why (landmine 17: an empty or short result must say why).
 */

const { normaliseEmail } = require('./crmContactsInventory');
const contactsStore = require('./crmContactsStore');

const MAX_ROWS = 2000;
const MAX_BYTES = 2_000_000;
const MAX_COLUMNS = 200;
const MAX_CELL = 2000;
const MAX_TAGS = 50;
const MAX_TAG_LEN = 60;
const SKIP_DETAIL_LIMIT = 200;
const BATCH = 100;

function text(v) { return String(v ?? '').trim(); }

/** The delimiter the first line uses most: comma, semicolon or tab. */
function detectDelimiter(firstLine) {
  let best = ',';
  let bestCount = 0;
  for (const d of [',', ';', '\t']) {
    let n = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === d && !inQuotes) n += 1;
    }
    if (n > bestCount) { best = d; bestCount = n; }
  }
  return best;
}

/**
 * Parse spreadsheet text (RFC 4180 quoting; commas, semicolons or tabs).
 * Returns { ok, headers, rows } where each row is an array of strings, or
 * { ok: false, error }. Blank lines are dropped; a quote left open is an
 * error, never a guess.
 */
function parseCsv(input) {
  let src = String(input ?? '');
  if (src.charCodeAt(0) === 0xFEFF) src = src.slice(1);
  if (Buffer.byteLength(src, 'utf8') > MAX_BYTES) {
    return { ok: false, error: `That file is larger than ${Math.round(MAX_BYTES / 1e6)} MB. Split it into smaller files and import them one at a time.` };
  }
  if (!src.trim()) return { ok: false, error: 'The file is empty.' };
  const delimiter = detectDelimiter(src.split(/\r\n|\n|\r/, 1)[0] || '');

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let wasQuoted = false;
  const endCell = () => { row.push(cell); cell = ''; wasQuoted = false; };
  const endRow = () => {
    endCell();
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '' && !wasQuoted) {
      inQuotes = true;
      wasQuoted = true;
    } else if (ch === delimiter) {
      endCell();
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i += 1;
      endRow();
    } else if (ch === '\n') {
      endRow();
    } else cell += ch;
  }
  if (inQuotes) return { ok: false, error: 'The file has a quote mark that is never closed, so the rows after it cannot be told apart. Open it in a spreadsheet and save it again as CSV.' };
  if (cell !== '' || row.length) endRow();

  if (!rows.length) return { ok: false, error: 'The file has no rows.' };
  const headers = rows[0].map(text);
  if (headers.length > MAX_COLUMNS) return { ok: false, error: `The file has ${headers.length} columns; at most ${MAX_COLUMNS} are read.` };
  if (headers.every((h) => !h)) return { ok: false, error: 'The first row of the file has no column names.' };
  const body = rows.slice(1);
  if (!body.length) return { ok: false, error: 'The file has a header row but no people under it.' };
  if (body.length > MAX_ROWS) return { ok: false, error: `The file has ${body.length} rows; at most ${MAX_ROWS} can be imported at once. Split it and import the pieces one at a time.` };
  return { ok: true, headers, rows: body.map((r) => r.map((c) => c.slice(0, MAX_CELL))), delimiter };
}

function keyOf(s) { return text(s).toLowerCase().replace(/[^a-z0-9]+/g, ''); }

/**
 * The fields a column can be matched to for this CRM: email, tags, then the
 * standard and custom fields it has set up. `[{ key, label }]`.
 */
function importTargets(config) {
  const out = [{ key: 'email', label: 'Email' }, { key: 'tags', label: 'Tags' }];
  const seen = new Set(out.map((t) => t.key));
  const pretty = (k) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  for (const k of config?.standardFields || []) {
    if (typeof k !== 'string' || !k || seen.has(k)) continue;
    seen.add(k);
    out.push({ key: k, label: pretty(k) });
  }
  for (const f of config?.customFields || []) {
    if (!f || !f.key || f.key === '__crm_meta__' || seen.has(f.key)) continue;
    seen.add(f.key);
    out.push({ key: f.key, label: f.label || f.key });
  }
  return out;
}

const ALIASES = {
  email: ['email', 'emailaddress', 'e-mail', 'mail', 'emailaddr'],
  tags: ['tags', 'tag', 'labels', 'groups'],
  first_name: ['firstname', 'first', 'givenname', 'fname'],
  last_name: ['lastname', 'last', 'surname', 'familyname', 'lname'],
  name: ['name', 'fullname', 'contactname'],
  phone: ['phone', 'phonenumber', 'mobile', 'cell', 'telephone', 'tel'],
};

/** `{ [targetKey]: columnIndex }` for the columns whose heading says what they hold. Each column and field is used once. */
function suggestMapping(headers, targets) {
  const mapping = {};
  const used = new Set();
  const heads = headers.map(keyOf);
  for (const t of targets) {
    const wanted = new Set([keyOf(t.key), keyOf(t.label), ...(ALIASES[t.key] || []).map(keyOf)]);
    const idx = heads.findIndex((h, i) => h && !used.has(i) && wanted.has(h));
    if (idx >= 0) { mapping[t.key] = idx; used.add(idx); }
  }
  return mapping;
}

function splitTags(raw) {
  return text(raw).split(/[;|,]/).map(text).filter(Boolean).map((t) => t.slice(0, MAX_TAG_LEN));
}

function mergeTags(a, b) {
  const out = [];
  const seen = new Set();
  for (const t of [...(a || []), ...(b || [])]) {
    const k = text(t).toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(text(t));
  }
  return out.slice(0, MAX_TAGS);
}

/** Refuse a mapping that points at a column or a field that does not exist. */
function checkMapping(mapping, headers, targets) {
  if (!mapping || typeof mapping !== 'object') return { ok: false, error: 'Say which column holds each field.' };
  const keys = new Set(targets.map((t) => t.key));
  const clean = {};
  const usedCols = new Set();
  for (const [key, col] of Object.entries(mapping)) {
    if (col === '' || col === null || col === undefined || col === -1) continue;
    if (!keys.has(key)) return { ok: false, error: `"${key}" is not a field of this CRM list.` };
    const i = Number(col);
    if (!Number.isInteger(i) || i < 0 || i >= headers.length) return { ok: false, error: `The column chosen for "${key}" is not in the file.` };
    if (usedCols.has(i)) return { ok: false, error: `The column "${headers[i] || i + 1}" is chosen for two fields. Each column can fill only one.` };
    usedCols.add(i);
    clean[key] = i;
  }
  if (!Object.prototype.hasOwnProperty.call(clean, 'email')) {
    return { ok: false, error: 'Choose the column that holds the email address. People are matched by their email, so it cannot be skipped.' };
  }
  return { ok: true, mapping: clean };
}

/**
 * Decide, row by row, what an import would do.
 *   rows       parsed rows (arrays of strings, header excluded)
 *   mapping    { fieldKey: columnIndex }, already checked
 *   existing   this CRM's contacts (for "same person")
 *   options    { tag: string added to everyone, updateExisting: boolean (default true) }
 * Returns { adds, updates, skips, counts }. `adds` are { line, email, data, tags };
 * `updates` are { line, id, email, patch: { data, tags }, changed: [field labels] };
 * `skips` are { line, email, reason }. `line` is the row's line in the file
 * (the header is line 1), so the person can find it in their spreadsheet.
 */
function planImport({ rows, mapping, existing, options = {} }) {
  const extraTags = splitTags(options.tag);
  const updateExisting = options.updateExisting !== false;
  const byEmail = new Map();
  for (const c of existing || []) {
    const e = normaliseEmail(c.email);
    if (e && !byEmail.has(e)) byEmail.set(e, c);
  }
  const fields = Object.keys(mapping).filter((k) => k !== 'email' && k !== 'tags');
  const seenInFile = new Map();
  const adds = [];
  const updates = [];
  const skips = [];

  rows.forEach((r, i) => {
    const line = i + 2;
    const rawEmail = text(r[mapping.email]);
    const email = normaliseEmail(rawEmail);
    if (!rawEmail) { skips.push({ line, email: '', reason: 'no email address on this line' }); return; }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { skips.push({ line, email: rawEmail, reason: `"${rawEmail.slice(0, 80)}" is not an email address` }); return; }
    if (seenInFile.has(email)) { skips.push({ line, email, reason: `the same person as line ${seenInFile.get(email)} of this file` }); return; }
    seenInFile.set(email, line);

    const data = {};
    for (const k of fields) {
      const v = text(r[mapping[k]]);
      if (v) data[k] = v;
    }
    const tags = mergeTags(Object.prototype.hasOwnProperty.call(mapping, 'tags') ? splitTags(r[mapping.tags]) : [], extraTags);

    const found = byEmail.get(email);
    if (!found) { adds.push({ line, email, data, tags }); return; }
    if (!updateExisting) { skips.push({ line, email, reason: 'already in this CRM list (updating existing people is switched off)' }); return; }

    // An update only FILLS what is blank and adds tags. A value already on the person is theirs; a spreadsheet does not overwrite it.
    const have = found.data && typeof found.data === 'object' ? found.data : {};
    const nextData = { ...have };
    const changed = [];
    for (const [k, v] of Object.entries(data)) {
      if (!text(have[k])) { nextData[k] = v; changed.push(k); }
    }
    const nextTags = mergeTags(found.tags, tags);
    if (nextTags.length !== (found.tags || []).length) changed.push('tags');
    if (!changed.length) { skips.push({ line, email, reason: 'already in this CRM list with nothing new to add' }); return; }
    updates.push({ line, id: found.id, email, patch: { data: nextData, tags: nextTags }, changed });
  });

  return {
    adds, updates, skips,
    counts: { rows: rows.length, added: adds.length, updated: updates.length, skipped: skips.length },
  };
}

/** The first rows of a plan, as sentences for the preview. */
function previewOf(plan, labelOf = (k) => k) {
  return {
    counts: plan.counts,
    sampleAdds: plan.adds.slice(0, 5).map((a) => ({ line: a.line, email: a.email, fields: Object.keys(a.data).map(labelOf), tags: a.tags })),
    sampleUpdates: plan.updates.slice(0, 5).map((u) => ({ line: u.line, email: u.email, changed: u.changed.map(labelOf) })),
    skips: plan.skips.slice(0, SKIP_DETAIL_LIMIT),
    skipsHidden: Math.max(0, plan.skips.length - SKIP_DETAIL_LIMIT),
  };
}

/**
 * Write a plan. Each chunk of new people is saved with one request and READ
 * BACK (a chunk counts as added only for the ids the database returned); if a
 * chunk is refused, its people are tried one at a time so one bad row never
 * hides the rest. Returns what really happened, which can be less than the plan.
 */
async function runImport({ config, plan, scope, source }) {
  const added = [];
  const failed = [];
  for (let i = 0; i < plan.adds.length; i += BATCH) {
    const chunk = plan.adds.slice(i, i + BATCH);
    const inputs = chunk.map((a) => ({ crmConfigId: config.id, email: a.email, data: a.data, source, tags: a.tags }));
    let created = null;
    try {
      created = await contactsStore.createContacts(inputs, scope);
    } catch {
      created = null;
    }
    if (created) {
      const got = new Set(created.map((c) => c.email));
      for (const a of chunk) (got.has(a.email) ? added : failed).push(got.has(a.email) ? a : { ...a, reason: 'the database did not confirm it was saved' });
      continue;
    }
    for (const a of chunk) {
      try {
        await contactsStore.createContact({ crmConfigId: config.id, email: a.email, data: a.data, source, tags: a.tags }, scope);
        added.push(a);
      } catch (err) {
        failed.push({ ...a, reason: err.code === 'DUPLICATE_EMAIL' ? 'someone with this email was added a moment ago' : `could not be saved (${err.reason || err.message})` });
      }
    }
  }

  const updated = [];
  for (const u of plan.updates) {
    const saved = await contactsStore.updateContact(u.id, u.patch, scope);
    if (saved) updated.push(u); else failed.push({ ...u, reason: 'the existing contact could not be updated' });
  }
  return { added, updated, failed };
}

module.exports = {
  MAX_ROWS, MAX_BYTES, parseCsv, importTargets, suggestMapping, checkMapping, planImport, previewOf, runImport, splitTags, mergeTags,
};
