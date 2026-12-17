'use strict';

/**
 * What the Theme Wizard's Undo does to each page (SC-1102).
 *
 * Applying a look changes exactly one thing on a page: the type settings in
 * `page.theme`. Undo used to write the whole saved page back, which also undid
 * every edit made since. So Undo now puts back only that one thing, and only
 * where the page still holds what Apply wrote. These functions decide; the
 * route (routes/themeWizard.js) reads and writes.
 */

const {
  writeLayoutSectionsToRow,
  readLayoutSectionsFromRow,
} = require('./builder/document');

/** The theme exactly as a page reads it back after being saved with it. */
function themeAsStored(theme) {
  const row = { layout_sections: writeLayoutSectionsToRow({ theme: theme || {}, layoutSections: [] }) };
  return readLayoutSectionsFromRow(row).theme || {};
}

/** The same words for the same value whatever order its keys come in: the
 * database hands a stored object back with its keys rearranged. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function typographyFingerprint(theme) {
  return canonical(themeAsStored(theme).typography);
}

/**
 * Sort every page Apply touched into piles: put back, already as it was, left
 * by choice, changed since (needs an answer), and deleted since.
 *
 * @param {object[]} snapshotPages  the pages as they were before Apply
 * @param {object[]} currentPages   the pages as they are now
 * @param {object|null} appliedTypography  what Apply wrote; null when the look
 *   carried none, so Apply changed no page at all
 * @param {string[]} restoreChanged page ids the operator said to put back even
 *   though their type settings were changed since
 * @param {string[]} keepChanged    page ids the operator said to leave as they are
 */
function planPageUndo({ snapshotPages, currentPages, appliedTypography, restoreChanged = [], keepChanged = [] }) {
  const currentById = new Map((currentPages || []).map((page) => [String(page?.id ?? ''), page]));
  const restoreIds = new Set(restoreChanged.map(String));
  const keepIds = new Set(keepChanged.map(String));
  const applied = appliedTypography ? typographyFingerprint({ typography: appliedTypography }) : '';
  const plan = { restore: [], done: [], kept: [], changed: [], gone: [] };

  for (const before of snapshotPages || []) {
    const id = String(before?.id ?? '');
    if (!id) continue;
    const page = currentById.get(id);
    const named = { id, name: page?.name || before.name || '' };
    if (!page) { plan.gone.push(named); continue; }
    // This look wrote nothing on any page, so there is nothing to put back.
    if (!applied) { plan.done.push(named); continue; }

    const now = typographyFingerprint(page.theme);
    if (now === typographyFingerprint(before.theme)) plan.done.push(named);
    else if (now === applied || restoreIds.has(id)) {
      plan.restore.push({ ...named, page, theme: before.theme || {} });
    } else if (keepIds.has(id)) plan.kept.push(named);
    else plan.changed.push(named);
  }
  return plan;
}

/**
 * The id of the theme an Apply saves, worked out from its snapshot so Undo can
 * find that theme again without anywhere new to record it.
 */
function appliedThemeId(snapshotId) {
  const id = String(snapshotId || '').trim();
  return id ? `dtheme_wizard_${id}` : '';
}

/**
 * May Undo remove the theme Apply saved? `themes` is the list as listThemes
 * returns it, with the project's default first.
 *
 * @returns {{ theme: object|null, reason: string }} reason is '' when it may go
 */
function themeRemovalVerdict({ themeId, themes, currentPages }) {
  const list = Array.isArray(themes) ? themes : [];
  const theme = list.find((item) => String(item?.id || '') === String(themeId || '')) || null;
  if (!theme) return { theme: null, reason: '' };
  const using = (currentPages || []).filter((page) => String(page?.themeId || '') === String(theme.id));
  if (using.length) {
    return { theme, reason: `${using.length} page${using.length === 1 ? ' uses' : 's use'} it` };
  }
  // Pages with no theme of their own wear the first one. On its own in the
  // list it is only there because Apply made it, so it can still go.
  if (theme.isDefault || (list.length > 1 && list[0] === theme)) {
    return { theme, reason: 'it is the site’s default theme' };
  }
  if (String(theme.updatedAt || '') !== String(theme.createdAt || '')) {
    return { theme, reason: 'it has been edited since' };
  }
  return { theme, reason: '' };
}

module.exports = {
  planPageUndo,
  appliedThemeId,
  themeRemovalVerdict,
};
