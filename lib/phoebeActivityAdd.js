'use strict';

/**
 * The body of Phoebe's `project.activity.add` ability (SC-1135), kept out of
 * routes/phoebeDoor.js so that file stays under its 400-line cap. The store owns
 * de-duplication by URL and the batch limit; this adds the optional tag names,
 * after the items exist, and words every refusal for Phoebe.
 *
 * `savedAt` on a video (SC-1185) marks it bookmarked; it passes straight through to
 * the store, which sets it on a repeat but never clears it and never resets the
 * video's Feed status, notes or tags.
 *
 * `store` is passed in (the route's swappable dependency) so tests can run the
 * real store against a fake database.
 */

const { canonicalWatchUrl } = require('./youtubeVideoId');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG_CHUNK = 500;

// The only 400s the store writes for people; anything else may carry raw
// database text and is replaced by a fixed sentence.
const STORE_REFUSAL = /^(No project is selected|items must be a list|items is empty|Add at most \d+ items)/;
// The store's own closing sentence when a batch stopped part-way.
const PROGRESS = /\((\d+ (?:of \d+ items had been added|added and \d+ updated) before it stopped; sending the same batch again is safe\.)\)\s*$/;

function notSaved(added) {
  const text = String(added?.error || '');
  if (Number(added?.status) === 400 && STORE_REFUSAL.test(text)) {
    return { ok: false, status: 400, message: text, code: 'ACTIVITY_NOT_SAVED' };
  }
  const progress = PROGRESS.exec(text);
  const message = progress ? `The items were not all saved: ${progress[1]}` : 'The items were not saved';
  return { ok: false, status: 502, message, code: 'ACTIVITY_NOT_SAVED' };
}

async function addActivity(store, scope, body) {
  const bad = (status, message, code) => ({ ok: false, status, message, code });
  const items = Array.isArray(body?.items) ? body.items : null;
  if (!items || !items.length) return bad(400, 'Send a JSON body like { "items": [{ "kind": "video", "url": "https://...", "title": "...", "source": "youtube" }] }', 'ITEMS_REQUIRED');
  if (items.length > store.MAX_BATCH) return bad(400, `Send at most ${store.MAX_BATCH} items in one call; this was ${items.length}. Nothing was written.`, 'BATCH_TOO_LARGE');

  // Tag names are checked before anything is written, so a bad name leaves nothing behind.
  const wanted = new Map(); // index -> { url, names: [{ key, name }] }
  const distinct = new Set();
  for (const [i, item] of items.entries()) {
    if (!item || typeof item !== 'object' || item.tags === undefined) continue;
    if (!Array.isArray(item.tags)) return bad(400, `Item ${i}: tags must be a list of names. Nothing was written.`, 'TAGS_INVALID');
    // A video is stored under its plain watch address (SC-1185), so tags look it up there.
    const normalized = store.normalizeUrl(item.url);
    const watch = String(item.kind || '').trim().toLowerCase() === 'video' && normalized.ok
      ? canonicalWatchUrl(normalized.url) : '';
    const url = watch ? { ok: true, url: watch } : normalized;
    const names = [];
    for (const raw of item.tags) {
      const checked = store.checkTagName(raw);
      if (checked.error) return bad(400, `Item ${i}: ${checked.error}. Nothing was written.`, 'TAGS_INVALID');
      // The store reads a uuid-shaped tag as a tag ID, not a name.
      if (UUID.test(checked.tag)) return bad(400, `Item ${i}: "${checked.tag}" looks like an id, not a tag name. Nothing was written.`, 'TAGS_INVALID');
      const key = checked.tag.toLowerCase();
      distinct.add(key);
      names.push({ key, name: checked.tag });
    }
    if (url.ok && names.length) wanted.set(i, { url: url.url, names });
  }
  const cap = store.MAX_TAG_REFS || 50;
  if (distinct.size > cap) return bad(400, `Use at most ${cap} different tag names in one call; this used ${distinct.size}. Nothing was written.`, 'TOO_MANY_TAGS');

  const added = await store.addItems(items, scope);
  if (!added.ok) return notSaved(added);
  const d = added.data;

  // Tag only items the store accepted; a refused item is left exactly as it was.
  const refusedAt = new Set((d.refused || []).map((r) => r.index));
  const tagUrls = new Map();
  for (const [i, { url, names }] of wanted.entries()) {
    if (refusedAt.has(i)) continue;
    for (const { key, name } of names) {
      if (!tagUrls.has(key)) tagUrls.set(key, { name, urls: new Set() });
      tagUrls.get(key).urls.add((d.heldAt && d.heldAt[url]) || url);
    }
  }
  const tagFailed = () => bad(502, `The items were saved (${d.added} added, ${d.updated} updated) but their tags were not all saved; sending the same batch again is safe`, 'TAGS_NOT_SAVED');
  let tagged = 0;
  if (tagUrls.size) {
    const ids = await store.idsByUrl([...tagUrls.values()].flatMap((t) => [...t.urls]), scope);
    if (!ids.ok) return tagFailed();
    for (const { name, urls } of tagUrls.values()) {
      const itemIds = [...urls].map((u) => ids.data[u]).filter(Boolean);
      for (let at = 0; at < itemIds.length; at += TAG_CHUNK) {
        const res = await store.changeTags({ itemIds: itemIds.slice(at, at + TAG_CHUNK), add: [name] }, scope);
        if (!res.ok) return tagFailed();
        tagged += res.data.tagged;
      }
    }
  }
  return {
    ok: true, status: 200,
    data: { total: d.total, added: d.added, updated: d.updated, unchanged: d.unchanged, repeatsInBatch: d.repeatsInBatch, refused: d.refused, tagsAdded: tagged },
    why: `${d.added} added, ${d.updated} updated, ${d.refused.length} refused`,
  };
}

module.exports = { addActivity };
