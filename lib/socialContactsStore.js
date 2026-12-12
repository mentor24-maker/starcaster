'use strict';

/**
 * Social contacts — the people Dane is connected to on each platform, and
 * whether he ticked each one for a direct message (SC-991, "DM list").
 * Table: docs/SQL/social_contacts_setup.sql.
 *
 * Every function returns the `{ ok, status, data }` envelope. List functions
 * take the limit FIRST (CLAUDE.md landmine 12b). Tenancy fails closed, like
 * lib/substackMinerStore.js: no project, or a table without both tenant
 * columns, is refused rather than answered unscoped.
 *
 * Importing NEVER overwrites: a person already here (same project, platform
 * and profile link/handle) is left exactly as it was, ticks included. That is
 * `on_conflict` with `ignore-duplicates` — NOT merge-duplicates, which would
 * rewrite the row (landmine 15 is about the opposite need).
 */

const { sbQuery, tableConfig } = require('./supabase');
const { supportsProjectColumns, scopedListQuery, scopedIdQuery, scopedInsertRow } = require('./projectScope');
const { resolveLimit } = require('./storeLimit');
const { PLATFORMS, platformOrError, readContactsCsv } = require('./socialContactsImport');

const MAX_CSV_LENGTH = 4 * 1024 * 1024;
const BATCH = 200;
const PAGE = 1000;
const MAX_ROWS = 50000;

function table() { return tableConfig().socialContacts; }
function refuse(error, status = 400) { return { ok: false, status, error }; }

async function requireScope(scope) {
  const projectId = String(scope?.projectId || scope?.project_id || '').trim();
  if (!projectId) return refuse('No project is selected, so there is no DM list to read or change.');
  if (!(await supportsProjectColumns(table()))) {
    return refuse(
      `The ${table()} table is not available with its project columns, so it cannot be read safely. `
      + 'Has docs/SQL/social_contacts_setup.sql been applied to this database?',
      503
    );
  }
  return { ok: true };
}

function rowToContact(row) {
  return {
    id: row.id,
    platform: row.platform || '',
    name: row.name || '',
    headline: row.headline || '',
    profileUrl: row.profile_url || '',
    handle: row.handle || '',
    selected: row.selected === true,
    details: row.details && typeof row.details === 'object' ? row.details : {},
    createdAt: row.created_at || null,
  };
}

/** Everyone in the project, paged past the database's per-request cap. */
async function listContacts(limit = MAX_ROWS, scope = null) {
  const bounded = resolveLimit(limit, { fallback: MAX_ROWS, max: MAX_ROWS });
  if (!bounded.ok) return refuse(bounded.error);
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;

  const out = [];
  while (out.length < bounded.limit) {
    const size = Math.min(PAGE, bounded.limit - out.length);
    const query = await scopedListQuery(
      table(),
      `select=*&order=name.asc,id.asc&limit=${size}&offset=${out.length}`,
      scope
    );
    const res = await sbQuery({ method: 'GET', table: table(), query });
    if (!res.ok) return res;
    const rows = Array.isArray(res.data) ? res.data : [];
    out.push(...rows);
    if (rows.length < size) break;
  }
  return { ok: true, status: 200, data: out.map(rowToContact) };
}

/** Tick or untick one person; the answer is the row read back from the database. */
async function setSelected(id, selected, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  if (typeof selected !== 'boolean') return refuse('selected must be true or false');
  const cleanId = String(id || '').trim();
  if (!cleanId) return refuse('A contact id is required');
  const query = await scopedIdQuery(table(), `id=eq.${encodeURIComponent(cleanId)}&select=*`, scope);
  const res = await sbQuery({
    method: 'PATCH', table: table(), query,
    headers: { Prefer: 'return=representation' },
    body: { selected, updated_at: new Date().toISOString() },
  });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return refuse('That person is not in this project\'s DM list.', 404);
  return { ok: true, status: 200, data: rowToContact(row) };
}

/**
 * Read `csv` for `platform` and add everyone not already here.
 * Answer: `{ added, alreadyHad, repeatsInFile, skipped: [{line, reason}], total }`.
 */
async function importContacts({ platform, csv } = {}, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const checked = platformOrError(platform);
  if (!checked.ok) return refuse(checked.error);
  if (typeof csv !== 'string' || !csv.trim()) return refuse('csv must be the text of the file');
  if (csv.length > MAX_CSV_LENGTH) return refuse('The file is larger than 4 MB — split it and import the parts.');

  const read = readContactsCsv(csv);
  if (!read.ok) return refuse(read.error);

  let added = 0;
  for (let i = 0; i < read.contacts.length; i += BATCH) {
    const rows = [];
    for (const person of read.contacts.slice(i, i + BATCH)) {
      rows.push(await scopedInsertRow(table(), {
        platform: checked.value,
        name: person.name,
        headline: person.headline,
        profile_url: person.profileUrl,
        handle: person.handle,
        identity_key: person.identityKey,
        selected: false,
        details: {},
      }, scope));
    }
    const res = await sbQuery({
      method: 'POST', table: table(),
      query: 'on_conflict=project_id,platform,identity_key&select=id',
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: rows,
    });
    if (!res.ok) {
      return {
        ...res,
        error: `${res.error || 'The database refused the import'} (${added} of ${read.contacts.length} people had been added before it stopped; importing the same file again is safe.)`,
      };
    }
    added += Array.isArray(res.data) ? res.data.length : 0;
  }

  return {
    ok: true,
    status: 200,
    data: {
      platform: checked.value,
      total: read.total,
      added,
      alreadyHad: read.contacts.length - added,
      repeatsInFile: read.repeats,
      skipped: read.skipped,
    },
  };
}

module.exports = { PLATFORMS, listContacts, setSelected, importContacts };
