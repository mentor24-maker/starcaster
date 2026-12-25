'use strict';

/**
 * Replace the stored file of a NON-image asset (PDF, Audio, Video, File).
 * Images go through replaceImageAssetWithThumbnail, which also rebuilds the
 * thumbnail and scaled copies.
 *
 * Only `location` and `size` are written. Name, caption, category, topic,
 * tags, comments and associations stay exactly as they were, and the old file
 * is left in storage (a page still showing it keeps working).
 *
 * Two ways in, because large Audio/Video never goes through the server:
 *   - { fileName, mimeType, fileBase64 }  the server uploads it (about 7MB)
 *   - { location, size }                  the browser already uploaded it
 *                                         straight to Vercel Blob
 *
 * On the second way the server never stored anything, and the address is
 * whatever the caller sent, so it is never removed from storage here: it could
 * be another asset's live file. A large Audio or Video whose last step fails
 * is left in storage.
 */

const storage = require('./assetStorage');
const store = require('./assetsStore');
const { sbQuery, tableConfig } = require('./supabase');
const { canonicalAssetType } = store;

// Mirrors UPLOAD_ACCEPT_BY_TYPE in public/js/assets.js. '' means any file.
const ACCEPT_BY_TYPE = {
  Video: ['.mp4', '.mov', '.m4v', '.webm', '.ogg'],
  Audio: ['.mp3', '.m4a', '.wav', '.aac', '.ogg'],
  'Lead Magnet': ['.pdf'],
  File: [],
};

// Any Vercel Blob store matches the host. There is deliberately no path rule:
// a real direct upload lands at the top of the store as
// <file name>-<random letters>.<ext> (the Blob library takes the path from the
// browser's own request, not from /api/assets/blob-upload). What keeps a replace
// from pointing at someone else's file is the type, size and already-used checks.
const BLOB_HOST = /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i;
const NO_OWN_FILE_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/i;

function extensionOf(name) {
  const m = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : '';
}

/** True when the asset's location is a link to somewhere else, not a stored file. */
function hasNoStoredFile(location) {
  const value = String(location || '').trim();
  if (!value) return true;
  try {
    return NO_OWN_FILE_HOSTS.test(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** File name at the end of a blob address, or null when the address is malformed. */
function fileNameFromLocation(location) {
  try {
    const url = new URL(location);
    return { pathname: url.pathname, name: decodeURIComponent(url.pathname.split('/').pop() || '') };
  } catch {
    return null;
  }
}

/**
 * A whole number from 0 to Number.MAX_SAFE_INTEGER, or null. Missing means 0
 * (the size column is a bigint, so anything else would fail at the database).
 */
function parseSize(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value !== 'number' && !/^\d{1,16}$/.test(String(value).trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** Does any asset row, in any project, already use this address as its file or thumbnail? */
async function assetLocationInUse(location) {
  const value = encodeURIComponent(location);
  for (const column of ['location', 'thumbnail_location']) {
    const res = await sbQuery({
      method: 'GET',
      table: tableConfig().assets,
      query: `select=id&${column}=eq.${value}&limit=1`,
    });
    if (!res.ok) return { ok: false, status: res.status || 500, error: res.error || 'Could not check the file address' };
    if (Array.isArray(res.data) && res.data.length) return { ok: true, inUse: true };
  }
  return { ok: true, inUse: false };
}

function typeMismatch(assetType, fileName) {
  const allowed = ACCEPT_BY_TYPE[assetType];
  if (!allowed || !allowed.length) return '';
  if (allowed.includes(extensionOf(fileName))) return '';
  const label = assetType === 'Lead Magnet' ? 'PDF' : assetType;
  return `This is ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label} asset, so the new file must be ${allowed.join(', ')}.`;
}

async function replaceAssetFile(assetId, input, scope = null, deps = {}) {
  const getAssetById = deps.getAssetById || store.getAssetById;
  const updateAsset = deps.updateAsset || store.updateAsset;
  const rowToAsset = deps.rowToAsset || store.rowToAsset;
  const uploadAssetFile = deps.uploadAssetFile || storage.uploadAssetFile;
  const deleteUploadedAsset = deps.deleteUploadedAsset || storage.deleteUploadedAsset;
  const locationInUse = deps.assetLocationInUse || assetLocationInUse;

  const id = Number(assetId || 0);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, status: 400, error: 'Valid asset id is required' };
  }

  // Scoped lookup: an asset id from another project reads as not found, and
  // nothing below runs.
  const existing = await getAssetById(id, scope);
  if (!existing.ok) {
    return { ok: false, status: existing.status || 500, error: existing.error || 'Asset not found' };
  }
  const row = existing.data;
  // Old spellings ('document', 'music', ...) read as their current type, as the
  // browser sees them through rowToAsset.
  const assetType = canonicalAssetType(row?.asset_type || row?.assetType || '');
  if (assetType === 'Image') {
    return { ok: false, status: 400, error: 'Image assets are replaced through replace-image' };
  }
  if (!Object.prototype.hasOwnProperty.call(ACCEPT_BY_TYPE, assetType)) {
    return { ok: false, status: 400, error: `Files cannot be replaced on a ${assetType || 'untyped'} asset` };
  }
  if (hasNoStoredFile(row?.location)) {
    return { ok: false, status: 400, error: 'This asset links to a file stored elsewhere, so there is no file here to replace.' };
  }

  let location = '';
  let size = 0;
  let uploadedHere = false;

  if (input.location) {
    // Direct-to-Blob path: the file is already stored. Accept only this app's
    // Blob host, a matching file type, a sane size and an address no asset
    // already uses; nothing is ever removed from storage on this path.
    location = String(input.location || '').trim();
    const parsed = BLOB_HOST.test(location) ? fileNameFromLocation(location) : null;
    if (!parsed) {
      return { ok: false, status: 400, error: 'location must be a file uploaded to this app\'s storage' };
    }
    const mismatch = typeMismatch(assetType, parsed.name);
    if (mismatch) return { ok: false, status: 400, error: mismatch };
    const parsedSize = parseSize(input.size);
    if (parsedSize === null) {
      return { ok: false, status: 400, error: 'size must be a whole number of bytes' };
    }
    size = parsedSize;
    // A replace may only point at a file nothing else owns: not another asset's
    // live file (this project or any other), and not this asset's own.
    const used = await locationInUse(location);
    if (!used.ok) return { ok: false, status: used.status || 500, error: used.error };
    if (used.inUse) {
      return { ok: false, status: 400, error: 'That file is already used by an asset, so it cannot be used as a replacement.' };
    }
  } else {
    const fileName = String(input.fileName || '').trim();
    const mimeType = String(input.mimeType || 'application/octet-stream').trim();
    const fileBase64 = String(input.fileBase64 || '').trim();
    if (!fileName || !fileBase64) {
      return { ok: false, status: 400, error: 'fileName and fileBase64 are required' };
    }
    const mismatch = typeMismatch(assetType, fileName);
    if (mismatch) return { ok: false, status: 400, error: mismatch };
    const buffer = Buffer.from(fileBase64, 'base64');
    if (!buffer.length) return { ok: false, status: 400, error: 'Uploaded file is empty' };

    const upload = await uploadAssetFile({
      assetType,
      category: String(row?.category || '').trim(),
      fileName,
      mimeType,
      fileBase64,
      makePublic: true,
    });
    if (!upload.ok) {
      return { ok: false, status: upload.status || 500, error: upload.error || 'File upload failed' };
    }
    location = String(upload.data?.location || '').trim();
    if (!location) return { ok: false, status: 500, error: 'Upload did not return a location' };
    size = Math.max(0, Number(upload.data?.sizeBytes || buffer.length) || 0);
    uploadedHere = true;
  }

  const save = await updateAsset(id, { location, size }, scope);
  if (!save.ok) {
    // Only a file THIS function stored is ours to remove. On the direct path the
    // address came from the caller and is left alone.
    if (uploadedHere && deleteUploadedAsset) {
      try { await deleteUploadedAsset(location); } catch { /* best effort */ }
    }
    return { ok: false, status: save.status || 500, error: save.error || 'Failed to update asset record' };
  }

  const updated = Array.isArray(save.data) ? save.data[0] : save.data;
  // Pages hold a copy of the old file's address, so switch them to the new one.
  // Never fails the replace: anything it could not update is named in the result.
  const rewrite = deps.rewriteAssetReferences || require('./assetReferenceRewrite').rewriteAssetReferences;
  const references = await rewrite(rowToAsset(row), rowToAsset(updated), scope);
  const describe = require('./assetReferenceRewrite').describeRewrite;
  return {
    ok: true,
    status: 200,
    data: { asset: rowToAsset(updated), references, referencesMessage: describe(references) },
  };
}

module.exports = { replaceAssetFile, assetLocationInUse, parseSize, typeMismatch, hasNoStoredFile, ACCEPT_BY_TYPE };
