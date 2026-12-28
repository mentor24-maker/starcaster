'use strict';

/**
 * Activity items — the videos watched, sites visited, bookmarks and flagged
 * social profiles a project keeps for web outreach (SC-1133, slice 2 of 5), and
 * the tags on them. Tables: docs/SQL/activity_items_setup.sql
 * (`activity_items`, `activity_tags`, `activity_item_tags`).
 *
 * Every function returns the `{ ok, status, data }` envelope. List functions
 * take the limit FIRST (CLAUDE.md landmine 12b). Tenancy fails closed, like
 * lib/socialContactsStore.js: no project, or a table without both tenant
 * columns, is refused rather than answered unscoped.
 *
 * ── Rules this store keeps, each one a way a store like it has gone wrong ──
 *
 * - A refusal from the database is returned as a refusal. Nothing here writes a
 *   local file or answers 200 with the caller's own input (landmine 15).
 * - A repeat URL is an UPDATE of title and date seen, never a second row. The
 *   insert is `on_conflict=project_id,url` with `ignore-duplicates` (a row that
 *   already exists is left alone and not returned), and the repeats are then
 *   patched on their own, so a repeat can never rewrite the row's kind, notes,
 *   first-seen date or tags.
 * - Tags are the registry (`activity_tags`) and pairings (`activity_item_tags`),
 *   never comma-separated text.
 * - The tables are not trusted to cascade: an item's or a tag's pairings are
 *   deleted explicitly first, so a delete is correct whether or not the
 *   database's `on delete cascade` is in place.
 * - Every id that goes into a query string is a checked uuid, and every
 *   ``in.(...)`` list is cut into chunks, so a long list cannot overrun a URL.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { supportsProjectColumns, scopedListQuery, scopedIdQuery, scopedInsertRow } = require('./projectScope');
const { resolveLimit } = require('./storeLimit');
const { extractYoutubeVideoId, canonicalWatchUrl } = require('./youtubeVideoId');

const KINDS = Object.freeze(['video', 'site', 'bookmark', 'profile']);
// Where a video is in the YouTube Feed (Acquire › YouTube). Matches the check on the column.
const FEED_STATUSES = Object.freeze(['new', 'sent', 'skipped', 'unavailable']);
const FEED_VIEWS = Object.freeze(['bookmarked', 'watched', 'all']);
const MAX_BATCH = 200;          // items in one add
const MAX_PAGE = 200;           // rows in one list page
const DEFAULT_PAGE = 100;
const MAX_TAGS = 5000;
const MAX_TAGGED = 2000;        // items one tag may hold and still be filtered on
const MAX_IDS = 500;            // items tagged in one call
const MAX_TAG_REFS = 50;        // tags named in one add or remove list
const READ_PAGE = 1000;         // the most rows the database returns per read, whatever `limit=` asks (max_rows)
const CHUNK = 100;              // ids per in.(...) list
const PARALLEL = 10;            // repeat-URL patches in flight at once
const MAX_URL = 2048;
const MAX_TITLE = 500;
const MAX_TAG = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function names() {
  const config = tableConfig();
  return {
    items: config.activityItems || 'activity_items',
    tags: config.activityTags || 'activity_tags',
    pairs: config.activityItemTags || 'activity_item_tags',
    contacts: config.socialContacts || 'social_contacts',
  };
}
function refuse(error, status = 400) { return { ok: false, status, error }; }
function enc(value) { return encodeURIComponent(String(value)); }
function isUuid(value) { return UUID.test(String(value || '').trim()); }
function chunks(list, size = CHUNK) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
function dbMessage(res, fallback) {
  return `${res.error || fallback}`;
}

async function requireScope(scope) {
  const projectId = String(scope?.projectId || scope?.project_id || '').trim();
  if (!projectId) return refuse('No project is selected, so there is no activity list to read or change.');
  const { items, tags, pairs } = names();
  for (const table of [items, tags, pairs]) {
    if (!(await supportsProjectColumns(table))) {
      return refuse(
        `The ${table} table is not available with its project columns, so it cannot be read safely. `
        + 'Has docs/SQL/activity_items_setup.sql been applied to this database?',
        503
      );
    }
  }
  return { ok: true };
}

// ── Shapes ────────────────────────────────────────────────────────────────

function normalizeTag(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}
function tagKey(value) { return normalizeTag(value).toLowerCase(); }

function rowToTag(row) {
  if (!row) return null;
  return { id: row.id, tag: row.tag || '', createdAt: row.created_at || null };
}

function rowToItem(row, tags = [], linkedName = '') {
  return {
    id: row.id,
    kind: row.kind || '',
    url: row.url || '',
    title: row.title || '',
    source: row.source || '',
    channelName: row.channel_name || '',
    channelUrl: row.channel_url || '',
    notes: row.notes || '',
    linkedSocialContactId: row.linked_social_contact_id || null,
    linkedCrmContactId: row.linked_crm_contact_id || null,
    // The person's CURRENT name, read from the contact by id each time (landmine 19).
    linkedName,
    firstSeenAt: row.first_seen_at || null,
    lastSeenAt: row.last_seen_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    videoId: row.video_id || '',
    savedAt: row.saved_at || null,
    feedStatus: row.feed_status || 'new',
    tags,
  };
}

/**
 * One spelling of a URL, so the same page captured twice is one row: http(s)
 * only (a `javascript:` or `chrome://` address never becomes a link on the
 * screen), no #fragment, host lower-cased. Returns `{ ok, url }` or a reason.
 */
function normalizeUrl(value) {
  const text = String(value || '').trim();
  if (!text) return { ok: false, reason: 'no URL' };
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, reason: 'not a web address' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `only http and https addresses are kept, not ${parsed.protocol}` };
  }
  parsed.hash = '';
  const url = parsed.href;
  if (url.length > MAX_URL) return { ok: false, reason: `the address is longer than ${MAX_URL} characters` };
  return { ok: true, url };
}

const DEFAULT_TZ = 'America/Denver';

function validZone(tz) {
  const name = String(tz || '').trim() || DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return name;
  } catch {
    return null;
  }
}

/** How many ms the zone is ahead of UTC at this instant (negative for Denver). */
function zoneOffsetMs(instant, tz) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(instant));
  const n = (type) => Number(parts.find((p) => p.type === type).value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(instant / 1000) * 1000;
}

/** The instant a calendar day (YYYY-MM-DD) begins in the given zone. */
function startOfDayIn(dateText, tz) {
  const [y, m, d] = dateText.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let result = guess - zoneOffsetMs(guess, tz);
  result = guess - zoneOffsetMs(result, tz);
  return result;
}

function nextDay(dateText) {
  const [y, m, d] = dateText.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

function readDate(value) {
  if (value === undefined || value === null || value === '') return { ok: true, iso: null };
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return { ok: false };
  return { ok: true, iso: when.toISOString() };
}

// ── Tags ──────────────────────────────────────────────────────────────────

/**
 * Read every row a query matches, a page at a time. The database answers at most
 * READ_PAGE rows per read no matter what `limit=` says, so a single read of a big
 * table is quietly cut short. Stops early once more than `maxRows` have come back,
 * so a caller can tell "too many" from "exactly that many". `query` needs a
 * stable `order=` so the pages do not overlap.
 */
async function readPaged(table, query, scope, maxRows = Infinity) {
  const rows = [];
  for (let offset = 0; ; offset += READ_PAGE) {
    const paged = await scopedListQuery(table, `${query}&limit=${READ_PAGE}&offset=${offset}`, scope);
    const res = await sbQuery({ method: 'GET', table, query: paged });
    if (!res.ok) {
      if (res.status === 416 && offset > 0) break; // a page past the end is the end
      return res;
    }
    const got = Array.isArray(res.data) ? res.data : [];
    rows.push(...got);
    if (got.length < READ_PAGE || rows.length > maxRows) break;
  }
  return { ok: true, status: 200, data: rows };
}

async function readAllTags(scope) {
  const { tags } = names();
  return readPaged(tags, 'select=*&order=tag.asc,id.asc', scope);
}

/** Every tag in the project, A to Z. */
async function listTags(limit = MAX_TAGS, scope = null) {
  const bounded = resolveLimit(limit, { fallback: MAX_TAGS, max: MAX_TAGS });
  if (!bounded.ok) return refuse(bounded.error);
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const res = await readAllTags(scope);
  if (!res.ok) return res;
  const rows = (Array.isArray(res.data) ? res.data : []).slice(0, bounded.limit);
  return { ok: true, status: 200, data: rows.map(rowToTag) };
}

function checkTagName(input) {
  const tag = normalizeTag(input);
  if (!tag) return { error: 'A tag needs a name' };
  if (tag.length > MAX_TAG) return { error: `A tag may be at most ${MAX_TAG} characters` };
  return { tag };
}

function isDuplicate(res) {
  if (!res || res.ok) return false;
  const text = String(res.error || '').toLowerCase();
  return res.status === 409 || text.includes('duplicate key');
}

/**
 * Add a tag. A name the project already has returns the existing row
 * (`existed: true`): in the tag picker "add" and "reuse" are one action.
 */
async function createTag(input, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const checked = checkTagName(input && (input.tag ?? input.name));
  if (checked.error) return refuse(checked.error);
  const { tags } = names();

  const look = async () => {
    const all = await readAllTags(scope);
    if (!all.ok) return all;
    const hit = (Array.isArray(all.data) ? all.data : []).find((row) => tagKey(row.tag) === tagKey(checked.tag));
    return { ok: true, row: hit || null };
  };

  const before = await look();
  if (!before.ok) return before;
  if (before.row) return { ok: true, status: 200, data: rowToTag(before.row), existed: true };

  const row = await scopedInsertRow(tags, { tag: checked.tag }, scope);
  const res = await sbQuery({
    method: 'POST', table: tags, query: 'select=*',
    headers: { Prefer: 'return=representation' }, body: [row],
  });
  if (!res.ok) {
    // Two people adding the same tag in the same second: the loser's refusal is
    // answered with the row that won. Only a DUPLICATE refusal gets this.
    if (isDuplicate(res)) {
      const after = await look();
      if (after.ok && after.row) return { ok: true, status: 200, data: rowToTag(after.row), existed: true };
    }
    return res;
  }
  const made = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!made) return refuse('The database did not return the tag it was asked to save.', 502);
  return { ok: true, status: 201, data: rowToTag(made), existed: false };
}

async function renameTag(id, input, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  if (!isUuid(id)) return refuse('A valid tag id is required');
  const checked = checkTagName(input && (input.tag ?? input.name));
  if (checked.error) return refuse(checked.error);
  const { tags } = names();

  const all = await readAllTags(scope);
  if (!all.ok) return all;
  const rows = Array.isArray(all.data) ? all.data : [];
  if (!rows.some((row) => row.id === id)) return refuse('That tag is not in this project.', 404);
  const clash = rows.find((row) => row.id !== id && tagKey(row.tag) === tagKey(checked.tag));
  if (clash) return refuse(`This project already has a tag called "${clash.tag}".`, 409);

  const query = await scopedIdQuery(tags, `id=eq.${id}&select=*`, scope);
  const res = await sbQuery({
    method: 'PATCH', table: tags, query,
    headers: { Prefer: 'return=representation' }, body: { tag: checked.tag },
  });
  if (!res.ok) {
    if (isDuplicate(res)) return refuse(`This project already has a tag called "${checked.tag}".`, 409);
    return res;
  }
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return refuse('That tag is not in this project.', 404);
  return { ok: true, status: 200, data: rowToTag(row) };
}

/** Remove a tag from the registry AND from every item that carried it. */
async function deleteTag(id, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  if (!isUuid(id)) return refuse('A valid tag id is required');
  const { tags, pairs } = names();

  const lookup = await scopedIdQuery(tags, `id=eq.${id}&select=id`, scope);
  const found = await sbQuery({ method: 'GET', table: tags, query: lookup });
  if (!found.ok) return found;
  if (!(Array.isArray(found.data) && found.data.length)) return refuse('That tag is not in this project.', 404);

  const pairQuery = await scopedListQuery(pairs, `tag_id=eq.${id}&select=id`, scope);
  const unpaired = await sbQuery({
    method: 'DELETE', table: pairs, query: pairQuery, headers: { Prefer: 'return=representation' },
  });
  if (!unpaired.ok) return unpaired;

  const query = await scopedIdQuery(tags, `id=eq.${id}&select=*`, scope);
  const res = await sbQuery({
    method: 'DELETE', table: tags, query, headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return refuse('That tag is not in this project.', 404);
  return {
    ok: true, status: 200,
    data: { ...rowToTag(row), removedFromItems: Array.isArray(unpaired.data) ? unpaired.data.length : 0 },
  };
}

// ── Reading items ─────────────────────────────────────────────────────────

/** The pairings for these items, as `Map<itemId, tag[]>` (tags A to Z). */
async function tagsByItem(itemIds, scope) {
  const { pairs } = names();
  const all = await readAllTags(scope);
  if (!all.ok) return all;
  const byId = new Map((Array.isArray(all.data) ? all.data : []).map((row) => [row.id, row]));
  const map = new Map(itemIds.map((id) => [id, []]));
  for (const part of chunks(itemIds)) {
    const res = await readPaged(pairs, `select=item_id,tag_id&item_id=in.(${part.join(',')})&order=id.asc`, scope);
    if (!res.ok) return res;
    for (const pair of Array.isArray(res.data) ? res.data : []) {
      const tag = byId.get(pair.tag_id);
      if (tag && map.has(pair.item_id)) map.get(pair.item_id).push(rowToTag(tag));
    }
  }
  for (const list of map.values()) list.sort((a, b) => a.tag.localeCompare(b.tag));
  return { ok: true, map };
}

function readFilters(filters) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const out = { fragments: [], ors: [] };

  const kind = String(f.kind || '').trim().toLowerCase();
  if (kind) {
    if (!KINDS.includes(kind)) return { error: `kind must be one of ${KINDS.join(', ')}` };
    out.fragments.push(`kind=eq.${kind}`);
  }

  // "Date seen" is the last time the item was seen. A date with no time ("to":
  // "2026-12-31") includes that whole day.
  // A bare date is a day in the operator's time zone (America/Denver unless the
  // caller sends `tz`), not a UTC day: 11:30 PM Mountain on the 31st is still the 31st.
  const tz = validZone(f.tz);
  if (!tz) return { error: 'tz is not a time zone' };
  const bare = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '').trim());
  // In the Bookmarked view the table shows (and sorts by) the SAVED date, so From and To
  // filter on it too; every other view filters on the date last seen.
  const dateColumn = String(f.feed || '').trim().toLowerCase() === 'bookmarked' ? 'saved_at' : 'last_seen_at';
  const from = readDate(bare(f.from) ? null : f.from);
  if (!from.ok) return { error: 'from is not a date' };
  if (bare(f.from)) {
    const day = String(f.from).trim();
    if (Number.isNaN(Date.parse(day))) return { error: 'from is not a date' };
    out.fragments.push(`${dateColumn}=gte.${enc(new Date(startOfDayIn(day, tz)).toISOString())}`);
  } else if (from.iso) out.fragments.push(`${dateColumn}=gte.${enc(from.iso)}`);
  const to = readDate(bare(f.to) ? null : f.to);
  if (!to.ok) return { error: 'to is not a date' };
  if (bare(f.to)) {
    const day = String(f.to).trim();
    if (Number.isNaN(Date.parse(day))) return { error: 'to is not a date' };
    out.fragments.push(`${dateColumn}=lt.${enc(new Date(startOfDayIn(nextDay(day), tz)).toISOString())}`);
  } else if (to.iso) out.fragments.push(`${dateColumn}=lte.${enc(to.iso)}`);

  // Characters that mean something inside a PostgREST filter, or in LIKE, are
  // dropped from what was typed: a search must not be able to rewrite the query.
  const q = String(f.q || '').replace(/[,()*%\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (q) out.ors.push(`(title.ilike.*${enc(q)}*,url.ilike.*${enc(q)}*)`);

  // The YouTube Feed's views. `feed`: bookmarked (saved_at set, newest saved first),
  // watched (never bookmarked) or all. `status`: one or more of the four feed statuses.
  const feed = String(f.feed || '').trim().toLowerCase();
  if (feed) {
    if (!FEED_VIEWS.includes(feed)) return { error: `feed must be one of ${FEED_VIEWS.join(', ')}` };
    if (feed === 'bookmarked') out.fragments.push('saved_at=not.is.null');
    if (feed === 'watched') out.fragments.push('saved_at=is.null');
  }
  const wantedStatuses = String(f.status || '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (wantedStatuses.some((v) => !FEED_STATUSES.includes(v))) {
    return { error: `status must be one or more of ${FEED_STATUSES.join(', ')}` };
  }
  if (wantedStatuses.length) out.fragments.push(`feed_status=in.(${[...new Set(wantedStatuses)].join(',')})`);
  out.bySaved = feed === 'bookmarked';

  out.tag = String(f.tag || '').trim();
  return out;
}

/** A tag named by id or by name; `null` when the project has no such tag. */
async function resolveTag(ref, scope) {
  const all = await readAllTags(scope);
  if (!all.ok) return all;
  const rows = Array.isArray(all.data) ? all.data : [];
  const hit = isUuid(ref)
    ? rows.find((row) => row.id === ref.toLowerCase() || row.id === ref)
    : rows.find((row) => tagKey(row.tag) === tagKey(ref));
  return { ok: true, row: hit || null };
}

/**
 * One page of the project's items, newest first.
 *
 * `filters`: `{ kind, from, to, tag, q, offset, pageSize }`. `tag` is a tag id
 * or its name. Answer: `{ items, total, offset, pageSize, hasMore, notice? }`.
 * An empty answer says why in `notice` when it can (landmine 17).
 */
async function listItems(limit = DEFAULT_PAGE, scope = null, filters = {}) {
  const bounded = resolveLimit(limit, { fallback: DEFAULT_PAGE, max: MAX_PAGE });
  if (!bounded.ok) return refuse(bounded.error);
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const read = readFilters(filters);
  if (read.error) return refuse(read.error);
  const offset = Math.max(0, Math.floor(Number(filters?.offset) || 0));
  const pageSize = bounded.limit;
  const { items: table, pairs } = names();
  const base = ['select=*', ...read.fragments, ...read.ors.map((tree) => `or=${tree}`)];
  const order = read.bySaved ? 'order=saved_at.desc,id.desc' : 'order=last_seen_at.desc,id.desc';
  const sortKey = read.bySaved ? 'saved_at' : 'last_seen_at';

  let rows = [];
  let total = 0;
  let notice = '';

  if (read.tag) {
    const tag = await resolveTag(read.tag, scope);
    if (!tag.ok) return tag;
    if (!tag.row) {
      return {
        ok: true, status: 200,
        data: { items: [], total: 0, offset, pageSize, hasMore: false, notice: `This project has no tag "${read.tag}".` },
      };
    }
    // Which items carry the tag, then those items under the other filters.
    const paired = await readPaged(pairs, `select=item_id&tag_id=eq.${tag.row.id}&order=id.asc`, scope, MAX_TAGGED);
    if (!paired.ok) return paired;
    const ids = (Array.isArray(paired.data) ? paired.data : []).map((pair) => pair.item_id);
    if (ids.length > MAX_TAGGED) {
      return refuse(
        `The tag "${tag.row.tag}" is on more than ${MAX_TAGGED} items, which is too many to filter by tag alone. `
        + 'Take the tag off some items first.'
      );
    }
    const found = [];
    for (const part of chunks(ids)) {
      const query = await scopedListQuery(
        table, [...base, `id=in.(${part.join(',')})`, `limit=${CHUNK}`].join('&'), scope
      );
      const res = await sbQuery({ method: 'GET', table, query });
      if (!res.ok) return res;
      found.push(...(Array.isArray(res.data) ? res.data : []));
    }
    found.sort((a, b) => (Date.parse(b[sortKey]) - Date.parse(a[sortKey]))
      || String(b.id).localeCompare(String(a.id)));
    total = found.length;
    rows = found.slice(offset, offset + pageSize);
    if (!total) {
      notice = `No items carry the tag "${tag.row.tag}"${read.fragments.length || read.ors.length ? ' within those filters' : ''}.`;
    } else if (!rows.length) {
      notice = `There are no more items: this list has ${total}, and the page asked for starts after them.`;
    }
  } else {
    const query = await scopedListQuery(
      table, [...base, order, `limit=${pageSize}`, `offset=${offset}`].join('&'), scope
    );
    let res = await sbQuery({ method: 'GET', table, query, headers: { Prefer: 'count=exact' } });
    if (!res.ok && res.status === 416 && offset > 0) {
      // A page past the end (items deleted, or a filter narrowed the list, between
      // two pages): PostgREST answers 416. That is an empty page, not a failure.
      // Read the real total from the first row's page instead.
      const first = await scopedListQuery(
        table, [...base, order, 'limit=1', 'offset=0'].join('&'), scope
      );
      res = await sbQuery({ method: 'GET', table, query: first, headers: { Prefer: 'count=exact' } });
      if (!res.ok) return res;
      res = { ...res, data: [] };
    } else if (!res.ok) {
      return res;
    }
    rows = Array.isArray(res.data) ? res.data : [];
    if (typeof res.count !== 'number') {
      return refuse('The database did not say how many items match, so the page cannot be trusted.', 502);
    }
    total = res.count;
    if (!total) {
      notice = read.fragments.length || read.ors.length
        ? 'No items match those filters.'
        : 'This project has no activity items yet.';
    } else if (!rows.length) {
      notice = `There are no more items: this list has ${total}, and the page asked for starts after them.`;
    }
  }

  const withTags = await tagsByItem(rows.map((row) => row.id), scope);
  if (!withTags.ok) return withTags;
  const people = await contactNames(rows, scope);
  // A failed name lookup must not take the whole list down: the items are fine,
  // only the linked names are unknown. Say so rather than showing nothing.
  if (!people.ok) {
    const why = dbMessage(people, 'the database refused');
    notice = [notice, `The linked people's names could not be read (${why}), so they are shown without names.`]
      .filter(Boolean).join(' ');
  }
  return {
    ok: true, status: 200,
    data: {
      items: rows.map((row) => {
        const item = rowToItem(
          row, withTags.map.get(row.id) || [],
          people.ok ? people.map.get(row.linked_social_contact_id) || '' : ''
        );
        // Missing means the person is gone; a person with a blank name is not missing.
        if (people.ok && row.linked_social_contact_id) item.linkedMissing = !people.map.has(row.linked_social_contact_id);
        return item;
      }),
      total, offset, pageSize,
      hasMore: offset + rows.length < total,
      ...(notice ? { notice } : {}),
    },
  };
}

// ── Adding, editing, deleting ─────────────────────────────────────────────

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * Read one captured item. A reason comes back for anything refused, so the
 * caller can say WHICH item and WHY rather than "some failed".
 */
function readItem(input, now) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { reason: 'not an object' };
  let url = normalizeUrl(input.url);
  if (!url.ok) return { reason: url.reason };
  const kind = String(input.kind || '').trim().toLowerCase();
  if (!KINDS.includes(kind)) return { reason: `kind must be one of ${KINDS.join(', ')}` };
  // One video is one row, however it was linked (&t=, &list=, youtu.be, m., /shorts/):
  // a video is stored under its plain watch address, with its YouTube id beside it.
  let videoId = '';
  if (kind === 'video') {
    videoId = extractYoutubeVideoId(url.url);
    if (videoId) url = { ok: true, url: canonicalWatchUrl(url.url) };
  }
  const saved = readDate(input.savedAt ?? input.saved_at);
  if (!saved.ok) return { reason: 'savedAt is not a date' };
  const seen = readDate(input.seenAt ?? input.lastSeenAt);
  if (!seen.ok) return { reason: 'seenAt is not a date' };
  // The channel link is shown as a link, so it gets the same http(s)-only rule;
  // blank is fine, and anything else is dropped rather than saved.
  const channel = normalizeUrl(input.channelUrl);
  // linkedCrmContactId is deliberately NOT read from a caller: nothing checks it
  // against this project's CRM contacts yet, so any text (or another project's
  // id) would be saved. The column stays; a checked link can add it later.
  const social = String(input.linkedSocialContactId || '').trim();
  if (social && !isUuid(social)) return { reason: 'linkedSocialContactId is not a valid id' };
  return {
    item: {
      kind,
      url: url.url,
      title: cleanText(input.title, MAX_TITLE),
      source: cleanText(input.source, 100),
      channelName: cleanText(input.channelName, 200),
      channelUrl: channel.ok ? channel.url : '',
      linkedSocialContactId: social.toLowerCase(),
      videoId,
      savedAt: saved.iso,
      seenAt: seen.iso || now,
    },
  };
}

/**
 * Which of these social contact ids belong to THIS project, as a Set. An id from
 * the caller is never trusted: a link to another project's person would read
 * that person's name back on this project's screen.
 */
async function knownContactIds(ids, scope) {
  const { contacts } = names();
  if (!(await supportsProjectColumns(contacts))) {
    return refuse(
      `The ${contacts} table is not available with its project columns, so people cannot be linked safely. `
      + 'Has docs/SQL/social_contacts_setup.sql been applied to this database?',
      503
    );
  }
  const found = new Set();
  for (const part of chunks([...new Set(ids)])) {
    const query = await scopedListQuery(contacts, `select=id&id=in.(${part.join(',')})&limit=${CHUNK}`, scope);
    const res = await sbQuery({ method: 'GET', table: contacts, query });
    if (!res.ok) return res;
    for (const row of Array.isArray(res.data) ? res.data : []) found.add(String(row.id).toLowerCase());
  }
  return { ok: true, found };
}

/** `Map<contactId, name>` for the people these rows link to. */
async function contactNames(rows, scope) {
  const ids = [...new Set(rows.map((r) => r.linked_social_contact_id).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return { ok: true, map };
  const { contacts } = names();
  if (!(await supportsProjectColumns(contacts))) {
    return refuse(`The ${contacts} table is not available with its project columns, so names cannot be read.`, 503);
  }
  for (const part of chunks(ids)) {
    const query = await scopedListQuery(contacts, `select=id,name&id=in.(${part.join(',')})&limit=${CHUNK}`, scope);
    const res = await sbQuery({ method: 'GET', table: contacts, query });
    if (!res.ok) return res;
    for (const row of Array.isArray(res.data) ? res.data : []) map.set(row.id, row.name || '');
  }
  return { ok: true, map };
}

/**
 * The ids of this project's people already flagged, so the DM list can show
 * "Flagged". Answer: `{ socialContactIds: [...] }`.
 */
async function flaggedContacts(scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const { items: table } = names();
  const res = await readPaged(
    table, 'select=linked_social_contact_id&linked_social_contact_id=not.is.null&order=id.asc', scope
  );
  if (!res.ok) return res;
  const ids = [...new Set((Array.isArray(res.data) ? res.data : []).map((r) => r.linked_social_contact_id))];
  return { ok: true, status: 200, data: { socialContactIds: ids } };
}

/**
 * `byId: Map<videoId, url>` — the videos in this batch that the project already holds.
 * Rows kept before videos were stored by their id (a youtu.be, &t= or /shorts/ address,
 * no video_id) are found by the id inside their address, and the video's kind may be
 * "bookmark" or "site" when Phoebe first saw the link as one of those.
 */
async function existingVideos(items, scope) {
  const { items: table } = names();
  const ids = [...new Set(items.map((item) => item.videoId).filter(Boolean))];
  const byId = new Map();
  const remember = (id, url, isPlain) => {
    if (!id) return;
    // Prefer the plain watch address when the project holds both.
    if (!byId.has(id) || isPlain) byId.set(id, url);
  };
  for (const part of chunks(ids, 20)) {
    const query = await scopedListQuery(
      table,
      `select=url,video_id,kind&kind=in.(video,bookmark,site)&or=(${part.map((id) => `video_id.eq.${enc(id)},url.ilike.*${enc(id)}*`).join(',')})&limit=${CHUNK * 5}`,
      scope
    );
    const res = await sbQuery({ method: 'GET', table, query });
    if (!res.ok) return res;
    for (const row of Array.isArray(res.data) ? res.data : []) {
      const id = row.video_id || extractYoutubeVideoId(row.url);
      if (!part.includes(id)) continue;
      remember(id, row.url, row.url === canonicalWatchUrl(row.url));
    }
  }
  return { ok: true, byId };
}

/**
 * Add a batch. A URL the project already has is updated (title, and the date it
 * was last seen) and never duplicated.
 *
 * Answer: `{ total, added, updated, unchanged, linked, repeatsInBatch, refused: [{ index, url, reason }] }`.
 * `unchanged` is a repeat that was OLDER than what the row already holds, so it
 * is left alone rather than moving the date backwards.
 */
async function addItems(input, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const list = Array.isArray(input) ? input : null;
  if (!list) return refuse('items must be a list');
  if (!list.length) return refuse('items is empty — there is nothing to add');
  if (list.length > MAX_BATCH) return refuse(`Add at most ${MAX_BATCH} items at a time; this was ${list.length}.`);
  const { items: table } = names();
  const now = new Date().toISOString();

  const refused = [];
  const byUrl = new Map();
  let repeatsInBatch = 0;
  const reads = list.map((raw) => readItem(raw, now));
  const linkIds = reads.map((r) => r.item && r.item.linkedSocialContactId).filter(Boolean);
  let known = new Set();
  if (linkIds.length) {
    const check = await knownContactIds(linkIds, scope);
    if (!check.ok) return check;
    known = check.found;
  }
  list.forEach((raw, index) => {
    const read = reads[index];
    if (read.item && read.item.linkedSocialContactId && !known.has(read.item.linkedSocialContactId)) {
      read.item = null;
      read.reason = 'linkedSocialContactId is not a person in this project';
    }
    if (!read.item) {
      refused.push({ index, url: String(raw && raw.url ? raw.url : '').slice(0, 200), reason: read.reason });
      return;
    }
    const earlier = byUrl.get(read.item.url);
    if (!earlier) { byUrl.set(read.item.url, read.item); return; }
    repeatsInBatch += 1;
    // The same address twice in one batch: the later sighting supplies the date,
    // and a blank title never replaces a real one.
    if (Date.parse(read.item.seenAt) >= Date.parse(earlier.seenAt)) {
      byUrl.set(read.item.url, {
        ...earlier, ...read.item,
        kind: (earlier.kind === 'video' || read.item.kind === 'video') ? 'video' : earlier.kind,
        title: read.item.title || earlier.title,
        source: read.item.source || earlier.source,
        channelName: read.item.channelName || earlier.channelName,
        channelUrl: read.item.channelUrl || earlier.channelUrl,
        linkedSocialContactId: read.item.linkedSocialContactId || earlier.linkedSocialContactId,
        videoId: read.item.videoId || earlier.videoId,
        savedAt: earlier.savedAt || read.item.savedAt,
      });
    } else {
      for (const key of ['title', 'source', 'channelName', 'channelUrl', 'linkedSocialContactId', 'videoId', 'savedAt']) {
        if (!earlier[key] && read.item[key]) earlier[key] = read.item[key];
      }
      // A video and a bookmark for one address: it is a video, whichever came first.
      if (read.item.kind === 'video') earlier.kind = 'video';
    }
  });

  const wanted = [...byUrl.values()];
  const insertedUrls = new Set();
  let added = 0;

  // A video this project already holds under another address (a row kept before
  // videos were stored by their id) is a repeat of that row, not a second one.
  const holding = await existingVideos(wanted, scope);
  if (!holding.ok) return holding;
  for (const item of wanted) {
    const held = item.videoId ? holding.byId.get(item.videoId) : null;
    if (held && held !== item.url) item.repeatOf = held;
  }

  for (const part of chunks(wanted.filter((item) => !item.repeatOf))) {
    const rows = [];
    // One insert takes one set of columns: PostgREST refuses a batch whose rows name
    // different ones ("All object keys must match"). So the Feed columns go on every
    // row of a batch that has any video or bookmark, and on none of any other batch.
    const withFeed = part.some((item) => item.videoId || item.savedAt);
    for (const item of part) {
      rows.push(await scopedInsertRow(table, {
        kind: item.kind,
        url: item.url,
        title: item.title,
        source: item.source,
        channel_name: item.channelName,
        channel_url: item.channelUrl,
        linked_social_contact_id: item.linkedSocialContactId || null,
        first_seen_at: item.seenAt,
        last_seen_at: item.seenAt,
        // Only written when the batch has something to write, so a database that has not
        // been given the Feed columns yet still takes every other kind of item.
        ...(withFeed ? { video_id: item.videoId || null, saved_at: item.savedAt || null } : {}),
      }, scope));
    }
    const res = await sbQuery({
      method: 'POST', table,
      query: 'on_conflict=project_id,url&select=url',
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: rows,
    });
    if (!res.ok) {
      return {
        ...res,
        error: `${dbMessage(res, 'The database refused the items')} (${added} of ${wanted.length} items had been added before it stopped; sending the same batch again is safe.)`,
      };
    }
    for (const row of Array.isArray(res.data) ? res.data : []) {
      insertedUrls.add(row.url);
      added += 1;
    }
  }

  // Whatever the insert skipped already existed: refresh title and date seen.
  const repeats = wanted.filter((item) => !insertedUrls.has(item.url));
  let updated = 0;
  let unchanged = 0;
  let linked = 0;
  for (const group of chunks(repeats, PARALLEL)) {
    const results = await Promise.all(group.map(async (item) => {
      const at = item.repeatOf || item.url;
      const patch = { last_seen_at: item.seenAt, updated_at: now };
      if (item.title) patch.title = item.title;
      if (item.channelName) patch.channel_name = item.channelName;
      if (item.channelUrl) patch.channel_url = item.channelUrl;
      // Older sightings never move the date backwards.
      const query = await scopedIdQuery(
        table, `url=eq.${enc(at)}&last_seen_at=lte.${enc(item.seenAt)}&select=id`, scope
      );
      const dated = await sbQuery({ method: 'PATCH', table, query, headers: { Prefer: 'return=representation' }, body: patch });
      if (!dated.ok) return { dated, item };
      // Bookmarked after it was only watched: SET the date, but only on a row that has none.
      // Never cleared, never moved, whatever the repeat says about the sighting date, and the
      // row's status, notes and tags are not touched at all.
      // A link first held as a "bookmark" or "site" and now sent as a video becomes a video, so the
      // Feed (which lists videos) shows it. Profiles are left alone: they are people's pages.
      if (item.kind === 'video' && item.videoId) {
        const kindQuery = await scopedIdQuery(table, `url=eq.${enc(at)}&kind=in.(bookmark,site)&select=id`, scope);
        const changed = await sbQuery({ method: 'PATCH', table, query: kindQuery, headers: { Prefer: 'return=representation' }, body: { kind: 'video' } });
        if (!changed.ok) return { dated: changed, item };
      }
      for (const [column, value] of [['saved_at', item.savedAt], ['video_id', item.videoId]]) {
        if (!value) continue;
        const fillQuery = await scopedIdQuery(table, `url=eq.${enc(at)}&${column}=is.null&select=id`, scope);
        const filled = await sbQuery({ method: 'PATCH', table, query: fillQuery, headers: { Prefer: 'return=representation' }, body: { [column]: value } });
        if (!filled.ok) return { dated: filled, item };
      }
      if (!item.linkedSocialContactId) return { dated, item };
      // The link is its own write with NO date guard: a repeat that is older than
      // the row (or a clock running ahead) must still be linked, or the caller is
      // told "flagged" while nothing was saved.
      // Only an unlinked row, or one already linked to this same person, may be
      // linked: a shared profile URL must not move another person's flag.
      const who = enc(item.linkedSocialContactId);
      const linkQuery = await scopedIdQuery(
        table,
        `url=eq.${enc(at)}&or=(linked_social_contact_id.is.null,linked_social_contact_id.eq.${who})&select=id`,
        scope
      );
      // A flag makes the row a profile, even if Phoebe first saw the URL as a site.
      const link = await sbQuery({
        method: 'PATCH', table, query: linkQuery, headers: { Prefer: 'return=representation' },
        body: { linked_social_contact_id: item.linkedSocialContactId, kind: 'profile', updated_at: now },
      });
      return { dated, link, item };
    }));
    for (const { dated: res, link, item } of results) {
      if (res.ok && link) {
        if (!link.ok) {
          return {
            ...link,
            error: `${dbMessage(link, 'The database refused a link')} (${added} added and ${updated} updated before it stopped; sending the same batch again is safe.)`,
          };
        }
        if (Array.isArray(link.data) && link.data.length) linked += 1;
        else if (item && item.url) {
          refused.push({ index: list.findIndex((r) => r && readItem(r, now).item?.url === item.url), url: item.url.slice(0, 200), reason: 'this address is already linked to a different person' });
        }
      }
      if (!res.ok) {
        return {
          ...res,
          error: `${dbMessage(res, 'The database refused an update')} (${added} added and ${updated} updated before it stopped; sending the same batch again is safe.)`,
        };
      }
      if (Array.isArray(res.data) && res.data.length) updated += 1;
      else unchanged += 1;
    }
  }

  return {
    ok: true, status: 200,
    data: {
      total: list.length, added, updated, unchanged, linked, repeatsInBatch, refused,
      // Where a repeat actually landed: { address sent: address held } for a video the
      // project already held under an older address. Callers that tag afterwards use it.
      heldAt: Object.fromEntries(wanted.filter((item) => item.repeatOf).map((item) => [item.url, item.repeatOf])),
    },
  };
}

/**
 * The ids of this project's items at these addresses (already normalized), as
 * `{ url: id }`. Used by callers that add a batch and then tag it.
 */
async function idsByUrl(urls, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const { items: table } = names();
  const map = {};
  for (const part of chunks([...new Set(urls)], PARALLEL)) {
    // One exact-match read per address: an address may hold commas or brackets,
    // which an in.(...) list would need quoting for.
    const results = await Promise.all(part.map(async (u) => {
      const query = await scopedListQuery(table, `select=id,url&url=eq.${enc(u)}&limit=1`, scope);
      return sbQuery({ method: 'GET', table, query });
    }));
    for (const res of results) {
      if (!res.ok) return res;
      for (const row of Array.isArray(res.data) ? res.data : []) map[row.url] = row.id;
    }
  }
  return { ok: true, status: 200, data: map };
}

/** Change an item's title and/or notes. Answer: the row read back. */
async function updateItem(id, input, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  if (!isUuid(id)) return refuse('A valid item id is required');
  const body = input && typeof input === 'object' ? input : {};
  const patch = {};
  if (body.title !== undefined) {
    const title = cleanText(body.title, MAX_TITLE);
    if (!title) return refuse('An item needs a title');
    patch.title = title;
  }
  if (body.notes !== undefined) patch.notes = String(body.notes ?? '').trim().slice(0, 5000);
  if (!Object.keys(patch).length) return refuse('Send a title or notes to change');
  patch.updated_at = new Date().toISOString();

  const { items: table } = names();
  const query = await scopedIdQuery(table, `id=eq.${id}&select=*`, scope);
  const res = await sbQuery({
    method: 'PATCH', table, query, headers: { Prefer: 'return=representation' }, body: patch,
  });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return refuse('That item is not in this project.', 404);
  const withTags = await tagsByItem([row.id], scope);
  if (!withTags.ok) return withTags;
  return { ok: true, status: 200, data: rowToItem(row, withTags.map.get(row.id) || []) };
}

/**
 * Move videos through the YouTube Feed: `{ itemIds, status }`, status one of
 * new, sent, skipped, unavailable. Only this project's videos are touched; the
 * answer is each row read back, so the screen shows what the database holds.
 * Answer: `{ changed, notFound, items: [{ id, feedStatus }] }`.
 */
async function setFeedStatus(input, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const body = input && typeof input === 'object' ? input : {};
  const status = String(body.status || '').trim().toLowerCase();
  if (!FEED_STATUSES.includes(status)) return refuse(`status must be one of ${FEED_STATUSES.join(', ')}`);
  const itemIds = [...new Set((Array.isArray(body.itemIds) ? body.itemIds : []).map((id) => String(id || '').trim().toLowerCase()))];
  if (!itemIds.length) return refuse('itemIds must list at least one item');
  if (itemIds.length > MAX_IDS) return refuse(`Change at most ${MAX_IDS} items at a time; this was ${itemIds.length}.`);
  if (itemIds.some((id) => !isUuid(id))) return refuse('itemIds holds a value that is not an item id');
  const { items: table } = names();
  const items = [];
  for (const part of chunks(itemIds)) {
    const query = await scopedIdQuery(table, `id=in.(${part.join(',')})&kind=eq.video&select=id,feed_status`, scope);
    const res = await sbQuery({
      method: 'PATCH', table, query, headers: { Prefer: 'return=representation' },
      body: { feed_status: status, updated_at: new Date().toISOString() },
    });
    if (!res.ok) {
      return { ...res, error: `${dbMessage(res, 'The database refused the change')} (${items.length} videos had been changed before it stopped; trying again is safe.)` };
    }
    for (const row of Array.isArray(res.data) ? res.data : []) items.push({ id: row.id, feedStatus: row.feed_status });
  }
  const done = new Set(items.map((i) => i.id));
  const notFound = itemIds.filter((id) => !done.has(id));
  if (!items.length) return refuse('None of those videos are in this project.', 404);
  return { ok: true, status: 200, data: { changed: items.length, notFound, items } };
}

/** Delete an item and its tag pairings. */
async function deleteItem(id, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  if (!isUuid(id)) return refuse('A valid item id is required');
  const { items: table, pairs } = names();

  const lookup = await scopedIdQuery(table, `id=eq.${id}&select=id`, scope);
  const found = await sbQuery({ method: 'GET', table, query: lookup });
  if (!found.ok) return found;
  if (!(Array.isArray(found.data) && found.data.length)) return refuse('That item is not in this project.', 404);

  const pairQuery = await scopedListQuery(pairs, `item_id=eq.${id}&select=id`, scope);
  const unpaired = await sbQuery({ method: 'DELETE', table: pairs, query: pairQuery });
  if (!unpaired.ok) return unpaired;

  const query = await scopedIdQuery(table, `id=eq.${id}&select=*`, scope);
  const res = await sbQuery({ method: 'DELETE', table, query, headers: { Prefer: 'return=representation' } });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return refuse('That item is not in this project.', 404);
  return { ok: true, status: 200, data: { id: row.id, url: row.url || '' } };
}

// ── Tagging items ─────────────────────────────────────────────────────────

/**
 * Put tags on, and take tags off, one or many items.
 *
 * `{ itemIds, add: [tag], remove: [tag] }`, each tag a tag id or a tag name. A
 * name that does not exist yet is CREATED when adding, and is ignored (and
 * reported in `unknownTags`) when removing. Items from another project are
 * reported in `notFound` and never touched.
 *
 * Answer: `{ tagged, alreadyTagged, untagged, notFound, unknownTags, items }`,
 * where `items` is each touched item read back with its tags.
 */
async function changeTags(input, scope = null) {
  const gate = await requireScope(scope);
  if (!gate.ok) return gate;
  const body = input && typeof input === 'object' ? input : {};
  const itemIds = [...new Set((Array.isArray(body.itemIds) ? body.itemIds : []).map((id) => String(id || '').trim().toLowerCase()))];
  if (!itemIds.length) return refuse('itemIds must list at least one item');
  if (itemIds.length > MAX_IDS) return refuse(`Tag at most ${MAX_IDS} items at a time; this was ${itemIds.length}.`);
  if (itemIds.some((id) => !isUuid(id))) return refuse('itemIds holds a value that is not an item id');
  const add = Array.isArray(body.add) ? body.add : [];
  const remove = Array.isArray(body.remove) ? body.remove : [];
  if (!add.length && !remove.length) return refuse('Name at least one tag to add or remove');
  if (add.length > MAX_TAG_REFS || remove.length > MAX_TAG_REFS) {
    return refuse(`Name at most ${MAX_TAG_REFS} tags to add and ${MAX_TAG_REFS} to remove in one call.`);
  }
  const { items: table, pairs } = names();

  // Which of these items really are this project's.
  const mine = new Set();
  for (const part of chunks(itemIds)) {
    const query = await scopedListQuery(table, `select=id&id=in.(${part.join(',')})&limit=${CHUNK}`, scope);
    const res = await sbQuery({ method: 'GET', table, query });
    if (!res.ok) return res;
    for (const row of Array.isArray(res.data) ? res.data : []) mine.add(row.id);
  }
  const ids = itemIds.filter((id) => mine.has(id));
  const notFound = itemIds.filter((id) => !mine.has(id));
  if (!ids.length) return refuse('None of those items are in this project.', 404);

  // Check every name before creating anything, so a refusal leaves no stray tag.
  for (const ref of add) {
    if (!isUuid(ref)) {
      const checked = checkTagName(ref);
      if (checked.error) return refuse(checked.error);
    }
  }
  const unknownTags = [];
  const addIds = [];
  for (const ref of add) {
    if (isUuid(ref)) {
      const hit = await resolveTag(String(ref), scope);
      if (!hit.ok) return hit;
      if (!hit.row) { unknownTags.push(String(ref)); continue; }
      addIds.push(hit.row.id);
    } else {
      const made = await createTag({ tag: ref }, scope);
      if (!made.ok) return made;
      addIds.push(made.data.id);
    }
  }
  const removeIds = [];
  for (const ref of remove) {
    const hit = await resolveTag(String(ref ?? ''), scope);
    if (!hit.ok) return hit;
    if (!hit.row) { unknownTags.push(String(ref)); continue; }
    removeIds.push(hit.row.id);
  }

  let tagged = 0;
  let alreadyTagged = 0;
  for (const tagId of [...new Set(addIds)]) {
    for (const part of chunks(ids)) {
      const rows = [];
      for (const itemId of part) rows.push(await scopedInsertRow(pairs, { item_id: itemId, tag_id: tagId }, scope));
      const res = await sbQuery({
        method: 'POST', table: pairs,
        query: 'on_conflict=item_id,tag_id&select=item_id',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: rows,
      });
      if (!res.ok) {
        return { ...res, error: `${dbMessage(res, 'The database refused the tags')} (${tagged} tags had been added before it stopped; trying again is safe.)` };
      }
      const made = Array.isArray(res.data) ? res.data.length : 0;
      tagged += made;
      alreadyTagged += part.length - made;
    }
  }

  let untagged = 0;
  for (const tagId of [...new Set(removeIds)]) {
    for (const part of chunks(ids)) {
      const query = await scopedListQuery(pairs, `tag_id=eq.${tagId}&item_id=in.(${part.join(',')})&select=id`, scope);
      const res = await sbQuery({ method: 'DELETE', table: pairs, query, headers: { Prefer: 'return=representation' } });
      if (!res.ok) return res;
      untagged += Array.isArray(res.data) ? res.data.length : 0;
    }
  }

  // Read the items back: the answer is what the database holds, not what was sent.
  const back = await tagsByItem(ids, scope);
  if (!back.ok) return back;
  return {
    ok: true, status: 200,
    data: {
      tagged, alreadyTagged, untagged, notFound, unknownTags,
      items: ids.map((id) => ({ id, tags: back.map.get(id) || [] })),
    },
  };
}

module.exports = {
  KINDS,
  MAX_BATCH,
  MAX_TAG_REFS,
  normalizeTag,
  normalizeUrl,
  listItems,
  addItems,
  setFeedStatus,
  FEED_STATUSES,
  updateItem,
  deleteItem,
  listTags,
  createTag,
  renameTag,
  deleteTag,
  changeTags,
  idsByUrl,
  flaggedContacts,
  checkTagName,
};
