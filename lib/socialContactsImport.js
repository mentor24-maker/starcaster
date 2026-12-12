'use strict';

/**
 * Reading a platform's connections export into DM-list contacts (SC-991).
 *
 * LinkedIn's `Connections.csv` starts with a few note lines before the header
 * row ("First Name,Last Name,URL,Email Address,Company,Position,Connected On"),
 * so the header is FOUND, not assumed to be line one. Any other CSV works if it
 * has a name column and a profile link or handle column.
 *
 * Pure: no database, no network. A row that cannot be used is skipped WITH its
 * reason, so the counts Dane sees add up to the rows in the file.
 */

const { parseCsv } = require('./acquire/SubstackSubscriberImport');

const PLATFORMS = Object.freeze(['LinkedIn', 'X', 'Bluesky', 'Facebook', 'Instagram', 'Substack', 'Other']);

const NAME_HEADERS = ['name', 'fullname', 'displayname', 'contactname', 'person'];
const FIRST_HEADERS = ['firstname', 'givenname'];
const LAST_HEADERS = ['lastname', 'surname', 'familyname'];
const LINK_HEADERS = ['url', 'profileurl', 'profilelink', 'link', 'profile', 'linkedinurl', 'weburl'];
const HANDLE_HEADERS = ['handle', 'username', 'screenname', 'user', 'userid'];
const HEADLINE_HEADERS = ['headline', 'position', 'title', 'jobtitle', 'bio', 'description'];
const COMPANY_HEADERS = ['company', 'organization', 'organisation', 'employer'];

const MAX_TEXT = 300;
const HEADER_SEARCH_ROWS = 25;

function headerKey(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function clip(value) {
  return String(value || '').trim().slice(0, MAX_TEXT);
}

function platformOrError(value) {
  const text = String(value || '').trim();
  const found = PLATFORMS.find((name) => name.toLowerCase() === text.toLowerCase());
  if (!found) return { ok: false, error: `platform must be one of ${PLATFORMS.join(', ')} — got ${JSON.stringify(text)}` };
  return { ok: true, value: found };
}

/** A profile link with the parts that vary stripped, so the same page is one key. */
function normalizeLink(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return '';
  }
  if (!url.hostname.includes('.')) return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  // Keep the query parameters that name a person (facebook.com/profile.php?id=123),
  // dropping only tracking ones, so two people on one path are two keys.
  const kept = [...url.searchParams.entries()]
    .filter(([k]) => !/^(utm(_|$)|fbclid$|gclid$|igshid$|igsh$|mibextid$|trk|originalSubdomain$|ref$|ref_)/i.test(k))
    .map(([k, v]) => `${k.toLowerCase()}=${v}`)
    .sort();
  const query = kept.length ? `?${kept.join('&')}` : '';
  return `${host}${url.pathname.replace(/\/+$/, '')}${query}`.toLowerCase();
}

function normalizeHandle(value) {
  return String(value || '').trim().replace(/^@+/, '').toLowerCase();
}

/** The address as it should be opened: https, or blank when unusable. */
function openableLink(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    return url.hostname.includes('.') ? url.toString() : '';
  } catch {
    return '';
  }
}

function columnIndex(keys, wanted) {
  for (const name of wanted) {
    const at = keys.indexOf(name);
    if (at !== -1) return at;
  }
  return -1;
}

/** Where the header row is, or -1. It needs a name column (or first+last). */
function findHeader(rows) {
  const limit = Math.min(rows.length, HEADER_SEARCH_ROWS);
  for (let i = 0; i < limit; i += 1) {
    const keys = rows[i].map(headerKey);
    const hasName = columnIndex(keys, NAME_HEADERS) !== -1
      || (columnIndex(keys, FIRST_HEADERS) !== -1 && columnIndex(keys, LAST_HEADERS) !== -1);
    if (hasName && keys.length >= 2) return i;
  }
  return -1;
}

/**
 * `{ ok, contacts: [{ name, headline, profileUrl, handle, identityKey }],
 *    skipped: [{ line, reason }], total }` or `{ ok: false, error }`.
 * Repeats inside the file are merged into the first (counted in `repeats`).
 */
function readContactsCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { ok: false, error: 'The file is empty — there are no rows to import.' };

  const headerAt = findHeader(rows);
  if (headerAt === -1) {
    // The widest row is the likeliest header; rows[0] can be a LinkedIn "Notes:" line.
    const widest = rows.slice(0, HEADER_SEARCH_ROWS).reduce((a, r) => (r.length > a.length ? r : a), rows[0]);
    const seen = widest.map((cell) => String(cell).trim()).filter(Boolean);
    return {
      ok: false,
      error: 'No name column was found, so nobody could be imported. '
        + `The columns found were: ${seen.length ? seen.join(', ') : '(none)'}. `
        + 'Expected one called Name (or First Name and Last Name).',
    };
  }

  const keys = rows[headerAt].map(headerKey);
  const nameAt = columnIndex(keys, NAME_HEADERS);
  const firstAt = columnIndex(keys, FIRST_HEADERS);
  const lastAt = columnIndex(keys, LAST_HEADERS);
  const linkAt = columnIndex(keys, LINK_HEADERS);
  const handleAt = columnIndex(keys, HANDLE_HEADERS);
  const headlineAt = columnIndex(keys, HEADLINE_HEADERS);
  const companyAt = columnIndex(keys, COMPANY_HEADERS);

  if (linkAt === -1 && handleAt === -1) {
    const seen = rows[headerAt].map((cell) => String(cell).trim()).filter(Boolean);
    return {
      ok: false,
      error: 'No profile link or handle column was found, so there is nothing to tell people apart by. '
        + `The columns found were: ${seen.join(', ')}. Expected one called URL (or Profile Link) or Handle.`,
    };
  }

  const cell = (row, at) => (at === -1 ? '' : String(row[at] ?? '').trim());
  const contacts = [];
  const skipped = [];
  const seenKeys = new Set();
  let repeats = 0;
  let total = 0;

  for (let i = headerAt + 1; i < rows.length; i += 1) {
    const row = rows[i];
    total += 1;
    const line = i + 1;
    const name = nameAt !== -1
      ? cell(row, nameAt)
      : [cell(row, firstAt), cell(row, lastAt)].filter(Boolean).join(' ');
    if (!name) {
      skipped.push({ line, reason: 'no name' });
      continue;
    }
    const rawLink = cell(row, linkAt);
    const profileUrl = openableLink(rawLink);
    const handle = normalizeHandle(cell(row, handleAt));
    const identityKey = normalizeLink(rawLink) || handle;
    if (!identityKey) {
      skipped.push({ line, reason: `no profile link or handle for ${name}` });
      continue;
    }
    if (seenKeys.has(identityKey)) {
      repeats += 1;
      continue;
    }
    seenKeys.add(identityKey);
    const headline = [cell(row, headlineAt), cell(row, companyAt)].filter(Boolean).join(' · ');
    contacts.push({
      name: clip(name),
      headline: clip(headline),
      profileUrl: profileUrl.slice(0, 2000),
      handle: clip(handle),
      identityKey: identityKey.slice(0, 500),
    });
  }

  return { ok: true, contacts, skipped, repeats, total };
}

module.exports = { PLATFORMS, platformOrError, readContactsCsv, normalizeLink, normalizeHandle };
