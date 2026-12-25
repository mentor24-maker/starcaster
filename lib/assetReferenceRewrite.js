'use strict';

/**
 * When an asset's file is replaced, switch every Builder page draft and saved
 * section in the project that shows the OLD file over to the NEW one.
 *
 * A page does not point at an asset by id: it holds a copy of the file's web
 * address (see lib/assetUsage.js). Every replacement is stored at a NEW
 * address, so without this the asset record changes and the pages keep
 * showing the old picture.
 *
 * Drafts only. Nothing is published here; a page that is already live changes
 * when it is next published. The old file is never removed from storage.
 *
 * Write rules (CLAUDE.md landmines 12, 13, 17):
 *  - store calls take the limit FIRST and the scope second;
 *  - a page write passes `layoutSections` as the ARRAY and spreads the page so
 *    `pageBackground` and `theme` are kept; every write is read back;
 *  - a page with no match is not written at all;
 *  - one page counts once however many copies of a section it holds.
 *
 * A page or section that cannot be updated is NAMED in the result. This
 * function never throws and never reports success over a failed write: the
 * replace of the asset itself has already happened and must stay a success.
 */

const { urlKey } = require('./assetUsage');

/** URLs embedded inside HTML strings: <img src>, <a href>, CSS url(...). */
const EMBEDDED_URL_RE = /((?:src|href)\s*=\s*["']|url\(\s*["']?)((?:https?:)?\/\/[^"')\s]+)/gi;

/** srcset="url 1x, url2 800w": a list of addresses, each with an optional size. */
const SRCSET_RE = /(srcset\s*=\s*)(["'])([^"']*)\2/gi;

const MAX_DEPTH = 40;

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function cleanUrl(value) {
  return String(value || '').trim();
}

/**
 * Map of `urlKey(old address) -> new address` for one replaced asset.
 * Old scaled copies map to the new copy of the same width and format, or to the
 * new full-size file when there is no match, so none is left pointing at the
 * old picture. The old thumbnail maps to the new thumbnail, or to the new file.
 */
function buildReplacementMap(oldAsset, newAsset) {
  const map = new Map();
  const newLocation = cleanUrl(newAsset?.location);
  if (!newLocation) return map;

  const add = (from, to) => {
    const key = urlKey(from);
    if (!key || !to) return;
    if (key === urlKey(to)) return; // same file: nothing to switch
    if (!map.has(key)) map.set(key, to);
  };

  add(oldAsset?.location, newLocation);

  const newThumb = cleanUrl(newAsset?.thumbnailLocation) || newLocation;
  add(oldAsset?.thumbnailLocation, newThumb);

  const newRenditions = asList(newAsset?.renditions);
  for (const old of asList(oldAsset?.renditions)) {
    const w = Number(old?.w ?? old?.width ?? 0) || 0;
    const format = String(old?.format || '').toLowerCase();
    const exact = newRenditions.find((r) => (Number(r?.w ?? r?.width ?? 0) || 0) === w
      && String(r?.format || '').toLowerCase() === format);
    const sameWidth = exact || newRenditions.find((r) => (Number(r?.w ?? r?.width ?? 0) || 0) === w);
    add(old?.url, cleanUrl(sameWidth?.url) || newLocation);
  }
  return map;
}

/**
 * Deep copy of `node` with every mapped address swapped. Returns
 * `{ value, changed }`; `value` is `node` itself when nothing changed.
 */
function rewriteNode(node, map, depth = 0) {
  if (node == null || depth > MAX_DEPTH) return { value: node, changed: false };

  if (typeof node === 'string') {
    let text = node;
    const trimmed = node.trim();
    if (/^(?:https?:)?\/\//i.test(trimmed) && !/\s/.test(trimmed)) {
      const to = map.get(urlKey(trimmed));
      return to ? { value: to, changed: true } : { value: node, changed: false };
    }
    // A module's item list (carousel, FAQ, breadcrumb, blog-toc) is ONE text
    // field holding JSON, so its addresses are neither a bare address nor after
    // src=/href=/url(. Read it as JSON, swap inside, and write it back as text
    // only when something changed, so an untouched list stays byte for byte.
    if (/^[[{]/.test(trimmed) && trimmed.length > 2) {
      let parsed;
      let ok = false;
      try { parsed = JSON.parse(trimmed); ok = parsed !== null && typeof parsed === 'object'; } catch { ok = false; }
      if (ok) {
        const inner = rewriteNode(parsed, map, depth + 1);
        if (!inner.changed) return { value: node, changed: false };
        const indent = /\n\s/.test(trimmed) ? 2 : 0;
        return { value: JSON.stringify(inner.value, null, indent), changed: true };
      }
    }
    if (!node.includes('//')) return { value: node, changed: false };
    let changed = false;
    text = node.replace(SRCSET_RE, (whole, head, quote, list) => {
      const swapped = list.split(',').map((part) => {
        const m = part.match(/^(\s*)(\S+)([\s\S]*)$/);
        if (!m) return part;
        const to = map.get(urlKey(m[2]));
        if (!to) return part;
        changed = true;
        return `${m[1]}${to}${m[3]}`;
      }).join(',');
      return `${head}${quote}${swapped}${quote}`;
    });
    text = text.replace(EMBEDDED_URL_RE, (whole, prefix, url) => {
      const to = map.get(urlKey(url));
      if (!to) return whole;
      changed = true;
      return `${prefix}${to}`;
    });
    return changed ? { value: text, changed: true } : { value: node, changed: false };
  }

  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((item) => {
      const r = rewriteNode(item, map, depth + 1);
      if (r.changed) changed = true;
      return r.value;
    });
    return changed ? { value: next, changed: true } : { value: node, changed: false };
  }

  if (typeof node === 'object') {
    let changed = false;
    const next = {};
    for (const [key, value] of Object.entries(node)) {
      const r = rewriteNode(value, map, depth + 1);
      if (r.changed) changed = true;
      next[key] = r.value;
    }
    return changed ? { value: next, changed: true } : { value: node, changed: false };
  }

  return { value: node, changed: false };
}

/** Does `node` still hold any address in `map`? Used to check a write read back. */
function stillHolds(node, map) {
  const probe = new Map();
  for (const key of map.keys()) probe.set(key, '\u0000');
  return rewriteNode(node, probe).changed;
}

function describeError(result, fallback) {
  return String(result?.error?.message || result?.error || result?.message || fallback || 'Unknown error');
}

function defaultDeps() {
  const pages = require('./builderPagesStore');
  const sections = require('./builderSavedSectionsStore');
  return {
    listPages: pages.listPages,
    getPage: pages.getPage,
    updatePage: pages.updatePage,
    listSavedSections: sections.listSavedSections,
    getSavedSection: sections.getSavedSection,
    updateSavedSection: sections.updateSavedSection,
  };
}

/**
 * @param {object} oldAsset  the asset as it was BEFORE the replace (rowToAsset shape)
 * @param {object} newAsset  the asset as it is AFTER the replace
 * @returns {Promise<{ pagesUpdated: number, sectionsUpdated: number,
 *   pageNames: string[], sectionNames: string[],
 *   failed: Array<{ kind: 'page'|'section'|'scan', id: string, name: string, error: string }> }>}
 */
async function rewriteAssetReferences(oldAsset, newAsset, scope = null, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const result = { pagesUpdated: 0, sectionsUpdated: 0, pageNames: [], sectionNames: [], failed: [] };
  const map = buildReplacementMap(oldAsset, newAsset);
  if (!map.size) return result;

  // Without a project the stores list EVERY project's rows (no filter is
  // added), so refuse to scan at all rather than write another tenant's pages.
  if (!String(scope?.projectId || '').trim()) {
    result.failed.push({ kind: 'scan', id: '', name: 'Pages and saved sections', error: 'No project was named, so no page was touched' });
    return result;
  }

  // ---- pages ----
  let pages = [];
  try {
    const listed = await d.listPages(5000, scope);
    if (!listed.ok) {
      result.failed.push({ kind: 'scan', id: '', name: 'Pages', error: describeError(listed, 'Could not read pages') });
    } else {
      pages = asList(listed.data);
    }
  } catch (err) {
    result.failed.push({ kind: 'scan', id: '', name: 'Pages', error: describeError(err) });
  }

  for (const listedPage of pages) {
    const name = String(listedPage?.name || '').trim() || `Page ${listedPage?.id}`;
    try {
      // Cheap check on the listed copy first: a page that does not use the
      // asset is never read again or written.
      const probe = rewriteNode(asList(listedPage.layoutSections), map).changed
        || rewriteNode(listedPage.pageBackground, map).changed
        || rewriteNode(listedPage.theme, map).changed;
      if (!probe) continue;

      // Re-read right before writing, so a page somebody saved while a long
      // replace was running is rewritten from ITS latest copy, not overwritten
      // with the older listed one. The save also names that copy's date, so a
      // save landing in between is refused and named rather than lost.
      const fresh = await d.getPage(listedPage.id, scope);
      if (!fresh.ok || !fresh.data) {
        result.failed.push({ kind: 'page', id: String(listedPage.id), name, error: `Could not be re-read before saving: ${describeError(fresh)}` });
        continue;
      }
      const page = fresh.data;
      const layout = rewriteNode(asList(page.layoutSections), map);
      const background = rewriteNode(page.pageBackground, map);
      const theme = rewriteNode(page.theme, map);
      if (!layout.changed && !background.changed && !theme.changed) continue; // never write an untouched page

      const before = asList(page.layoutSections).length;
      const saved = await d.updatePage(
        page.id,
        { ...page, layoutSections: layout.value, pageBackground: background.value, theme: theme.value },
        scope,
        { previous: page, expectedUpdatedAt: String(page.updatedAt || '') }
      );
      if (!saved.ok) {
        result.failed.push({ kind: 'page', id: String(page.id), name, error: describeError(saved, 'Save failed') });
        continue;
      }

      // Read it back: the write must have kept every section and swapped every address.
      const back = await d.getPage(page.id, scope);
      if (!back.ok) {
        result.failed.push({ kind: 'page', id: String(page.id), name, error: `Saved, but could not be read back: ${describeError(back)}` });
        continue;
      }
      const after = back.data || {};
      if (asList(after.layoutSections).length !== before) {
        result.failed.push({ kind: 'page', id: String(page.id), name, error: 'After saving, the page has a different number of sections. Check its history.' });
        continue;
      }
      if (stillHolds(asList(after.layoutSections), map) || stillHolds(after.pageBackground, map) || stillHolds(after.theme, map)) {
        result.failed.push({ kind: 'page', id: String(page.id), name, error: 'After saving, the page still shows the old file.' });
        continue;
      }
      result.pagesUpdated += 1;
      result.pageNames.push(name);
    } catch (err) {
      result.failed.push({ kind: 'page', id: String(listedPage?.id || ''), name, error: describeError(err) });
    }
  }

  // ---- saved sections ----
  let sections = [];
  try {
    const listed = await d.listSavedSections(5000, scope);
    if (!listed.ok) {
      result.failed.push({ kind: 'scan', id: '', name: 'Saved sections', error: describeError(listed, 'Could not read saved sections') });
    } else {
      sections = asList(listed.data);
    }
  } catch (err) {
    result.failed.push({ kind: 'scan', id: '', name: 'Saved sections', error: describeError(err) });
  }

  for (const record of sections) {
    const name = String(record?.name || '').trim() || `Saved section ${record?.id}`;
    try {
      const next = rewriteNode(record.section, map);
      if (!next.changed) continue;
      const saved = await d.updateSavedSection(
        record.id,
        { ...record, section: next.value },
        scope,
        { expectedUpdatedAt: String(record.updatedAt || '') }
      );
      if (!saved.ok) {
        result.failed.push({ kind: 'section', id: String(record.id), name, error: describeError(saved, 'Save failed') });
        continue;
      }
      const back = await d.getSavedSection(record.id, scope);
      if (!back.ok) {
        result.failed.push({ kind: 'section', id: String(record.id), name, error: `Saved, but could not be read back: ${describeError(back)}` });
        continue;
      }
      if (stillHolds(back.data?.section, map)) {
        result.failed.push({ kind: 'section', id: String(record.id), name, error: 'After saving, the section still shows the old file.' });
        continue;
      }
      result.sectionsUpdated += 1;
      result.sectionNames.push(name);
    } catch (err) {
      result.failed.push({ kind: 'section', id: String(record?.id || ''), name, error: describeError(err) });
    }
  }

  return result;
}

/** Plain-language line for the Edit Asset page. */
function describeRewrite(summary) {
  if (!summary) return '';
  const parts = [];
  const p = summary.pagesUpdated || 0;
  const s = summary.sectionsUpdated || 0;
  if (p) parts.push(`${p} ${p === 1 ? 'page' : 'pages'}`);
  if (s) parts.push(`${s} saved ${s === 1 ? 'section' : 'sections'}`);
  let text = parts.length
    ? `Updated ${parts.join(' and ')}. They show the new file once published.`
    : 'No pages or saved sections were using the old file.';
  const failed = asList(summary.failed);
  if (failed.length) {
    text += ` Could not update: ${failed.map((f) => `${f.name} (${f.error})`).join('; ')}.`;
  }
  return text;
}

module.exports = { rewriteAssetReferences, buildReplacementMap, rewriteNode, stillHolds, describeRewrite };
