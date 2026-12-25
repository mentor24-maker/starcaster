'use strict';

const { sbQuery, tableConfig } = require('./supabase');
const { normalizeAssetSource } = require('./assetSource');
const { rowsMentionDriveId } = require('./driveFileAccess');
const { scopedListQuery, scopedIdQuery, scopedInsertRow, scopedPatchRow } = require('./projectScope');
const {
  inferAspectFromDimensions,
  normalizeAspect,
  resolveAspect,
  ASPECT_SQUARE,
} = require('./assetAspect');

function t() { return tableConfig(); }

const ASSET_TYPE_CANONICAL = new Map([
  ['image', 'Image'],
  ['video', 'Video'],
  ['music', 'Audio'],
  ['audio', 'Audio'],
  ['lead magnet', 'Lead Magnet'],
  ['lead_magnet', 'Lead Magnet'],
  ['copy', 'Lead Magnet'],
  ['file', 'File'],
  ['document', 'File'],
  ['screenshot', 'File'],
  ['screen shot', 'File'],
  ['multimedia', 'Video'],
]);

const IMAGE_CATEGORY_CANONICAL = new Map([
  ['article banner', 'Article Banner'],
  ['banner image', 'Website Banner Image'],
  ['website banner', 'Website Banner Image'],
  ['website banner image', 'Website Banner Image'],
  ['hero banner', 'Website Banner Image'],
  ['feature', 'Feature Image'],
  ['feature image', 'Feature Image'],
  ['feature graphic', 'Feature Image'],
  ['featured image', 'Feature Image'],
  ['x post', 'X Post'],
  ['instagram post', 'Instagram Post'],
  ['tiktok post', 'TikTok Post'],
  ['youtube thumbnail', 'Youtube Thumbnail'],
  ['miscellaneous', 'Miscellaneous'],
]);

function normalizeKey(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function canonicalAssetType(value) {
  const raw = String(value || '').trim();
  const key = normalizeKey(raw);
  return ASSET_TYPE_CANONICAL.get(key) || raw;
}

function canonicalCategory(value) {
  const raw = String(value || '').trim();
  const key = normalizeKey(raw);
  return IMAGE_CATEGORY_CANONICAL.get(key) || raw;
}

/**
 * Keep only well-formed rendition entries. A half-written row (an upload that
 * failed partway, an older shape) must not reach a page and emit a `srcset`
 * pointing at a file that isn't there — a broken image is worse than a big one.
 */
function normalizeRenditions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const w = Math.max(0, Number(item.w ?? item.width ?? 0) || 0);
      const url = String(item.url || '').trim();
      if (!w || !url) return null;
      const entry = {
        w,
        h: Math.max(0, Number(item.h ?? item.height ?? 0) || 0),
        format: String(item.format || 'webp').trim().toLowerCase(),
        bytes: Math.max(0, Number(item.bytes ?? item.size ?? 0) || 0),
        url,
      };
      const role = String(item.role || '').trim().toLowerCase();
      if (role) entry.role = role;
      return entry;
    })
    .filter(Boolean)
    .sort((a, b) => a.w - b.w);
}

function rowToAsset(row) {
  if (!row) return null;
  const imageWidth = Number(row.image_width || 0) || 0;
  const imageHeight = Number(row.image_height || 0) || 0;
  return {
    id: Number(row.id || 0) || 0,
    assetName: row.asset_name || '',
    assetType: canonicalAssetType(row.asset_type || ''),
    category: canonicalCategory(row.category || ''),
    aspect: resolveAspect({
      aspect: row.aspect,
      imageWidth,
      imageHeight,
    }),
    location: row.location || '',
    tags: Array.isArray(row.tags) ? row.tags : [],
    size: Number(row.size || 0) || 0,
    imageWidth,
    imageHeight,
    thumbnailLocation: row.thumbnail_location || '',
    thumbnailUrl: row.thumbnail_location || '',
    thumbnailWidth: Number(row.thumbnail_width || 0) || 0,
    thumbnailHeight: Number(row.thumbnail_height || 0) || 0,
    thumbnailSize: Number(row.thumbnail_size || 0) || 0,
    thumbnailGeneratedAt: row.thumbnail_generated_at || '',
    renditions: normalizeRenditions(row.renditions),
    renditionsGeneratedAt: row.renditions_generated_at || '',
    topic: row.topic || '',
    caption: row.caption || '',
    comments: row.comments || '',
    source: row.source || '',
    generationStatus: row.generation_status || '',
    generationJobId: row.generation_job_id || '',
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || row.created_at || ''
  };
}

/**
 * `location` and `thumbnail_location` hold an ADDRESS — a short URL — never the
 * file itself. On 2026-11-06 twelve AI-generated videos had been written into
 * `location` as base64 JSON (~30 MB a row); they were 93 MB of a 97 MB table,
 * and one read-only query that touched them restarted the production database
 * and took every client site down for a few seconds. The video route that did
 * it is fixed, but any route can make the same mistake, so the store refuses
 * the shape outright: loud, at the write, before a single byte lands.
 *
 * Measured the same day, the longest real location in production was 359
 * characters, so 2 KB is generous for any URL and nowhere near a file.
 */
const MAX_LOCATION_CHARS = 2048;

function locationProblem(value, column) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.length > MAX_LOCATION_CHARS) {
    return `${column} is ${text.length} characters long; it must be a URL to the file (at most ${MAX_LOCATION_CHARS}), never the file's contents`;
  }
  if (/^data:/i.test(text)) {
    return `${column} is a data: URI; upload the file to storage and save its URL instead`;
  }
  if (text.startsWith('{') || text.startsWith('[')) {
    return `${column} is JSON, not a URL; upload the file to storage and save its URL instead`;
  }
  return '';
}

function refuseOversizedLocation(row) {
  for (const column of ['location', 'thumbnail_location']) {
    if (!(column in row)) continue;
    const problem = locationProblem(row[column], column);
    if (problem) {
      console.error(`[assetsStore] refused an asset write: ${problem}`);
      return { ok: false, status: 422, error: `Asset not saved: ${problem}.`, code: 'ASSET_LOCATION_NOT_A_URL' };
    }
  }
  return null;
}

/**
 * The columns the library list actually uses — every one `rowToAsset` reads,
 * plus the tenant pair. Named rather than `select=*` so a column added later
 * (a blob, a transcript, a cache) is never pulled for all 5000 rows of a list
 * just because it exists.
 */
const LIST_COLUMNS = [
  'id', 'project_id', 'owner_user_id',
  'asset_name', 'asset_type', 'category', 'aspect', 'location', 'tags', 'size',
  'image_width', 'image_height',
  'thumbnail_location', 'thumbnail_width', 'thumbnail_height', 'thumbnail_size', 'thumbnail_generated_at',
  'renditions', 'renditions_generated_at',
  'topic', 'caption', 'comments', 'source',
  'generation_status', 'generation_job_id',
  'created_at', 'updated_at',
].join(',');

async function listAssets(scope = null, options = {}) {
  // Bug-report screenshots (task 2/5) live in the assets table but are NOT
  // part of the tenant's Images library — showing strangers' pending/attached
  // screenshots there would let an admin delete or recategorize them and
  // silently break a report's screenshot links.
  //
  // The source filter is applied ON TOP of the project scope, never instead of
  // it: scopedListQuery still adds the tenant predicate, so narrowing to one
  // source cannot widen the result past this project.
  const source = normalizeAssetSource(options.source);
  const sourceFilter = source ? `&source=eq.${encodeURIComponent(source)}` : '';
  const query = await scopedListQuery(
    t().assets,
    `select=${LIST_COLUMNS}&category=not.in.(bug-report-pending,bug-report)${sourceFilter}&order=asset_name.asc&limit=5000`,
    scope
  );
  return sbQuery({
    table: t().assets,
    query,
  });
}

/**
 * Does an asset in THIS caller's project point at this Drive file? Used by the
 * Drive pass-through so it only answers for the project's own files.
 */
async function assetOwnsDriveFile(driveId, scope = null) {
  const id = String(driveId || '').trim();
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) return false;
  const query = await scopedListQuery(
    t().assets,
    `select=location,thumbnail_location&or=(location.ilike.*${id}*,thumbnail_location.ilike.*${id}*)&limit=50`,
    scope
  );
  const res = await sbQuery({ method: 'GET', table: t().assets, query });
  if (!res.ok) throw new Error(res.error || 'could not read assets');
  return rowsMentionDriveId(res.data, id);
}

async function getAssetById(assetId, scope = null) {
  const id = Number(assetId || 0);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, status: 400, error: 'Valid asset id is required' };
  }
  const query = await scopedIdQuery(t().assets, `select=*&id=eq.${id}&limit=1`, scope);
  const res = await sbQuery({
    method: 'GET',
    table: t().assets,
    query,
  });
  if (!res.ok) return res;
  const row = Array.isArray(res.data) ? res.data[0] : res.data;
  if (!row) return { ok: false, status: 404, error: 'Asset not found' };
  return { ok: true, status: 200, data: row };
}

async function createAsset(asset, scope = null) {
  const imageWidth = Math.max(0, Number(asset.imageWidth || asset.image_width || 0) || 0) || null;
  const imageHeight = Math.max(0, Number(asset.imageHeight || asset.image_height || 0) || 0) || null;

  // Only sent when the caller actually has them. Callers that generate a
  // thumbnail or renditions at upload time (assetBulkResize, assetImageImport)
  // used to hand them to this function and watch them vanish, because the
  // insert row never carried the columns. Conditional rather than always-on so
  // a database that has not run the renditions migration yet still accepts
  // ordinary asset creation instead of 400-ing on an unknown column.
  const optional = {};
  const thumbnailLocation = String(asset.thumbnailLocation || asset.thumbnail_location || '').trim();
  if (thumbnailLocation) {
    optional.thumbnail_location = thumbnailLocation;
    optional.thumbnail_width = Math.max(0, Number(asset.thumbnailWidth || asset.thumbnail_width || 0) || 0) || null;
    optional.thumbnail_height = Math.max(0, Number(asset.thumbnailHeight || asset.thumbnail_height || 0) || 0) || null;
    optional.thumbnail_size = Math.max(0, Number(asset.thumbnailSize || asset.thumbnail_size || 0) || 0) || null;
    optional.thumbnail_generated_at = asset.thumbnailGeneratedAt || asset.thumbnail_generated_at || null;
  }
  const renditions = normalizeRenditions(asset.renditions);
  if (renditions.length) {
    optional.renditions = renditions;
    optional.renditions_generated_at =
      asset.renditionsGeneratedAt || asset.renditions_generated_at || new Date().toISOString();
  }

  // Only sent when it is a recognised source. Every existing caller passes
  // nothing, so their inserts are unchanged.
  const source = normalizeAssetSource(asset.source);
  if (source) optional.source = source;

  const row = await scopedInsertRow(t().assets, {
    ...optional,
    asset_name: String(asset.assetName || asset.asset_name || '').trim(),
    asset_type: canonicalAssetType(asset.assetType || asset.asset_type || ''),
    category: canonicalCategory(asset.category || ''),
    location: String(asset.location || '').trim(),
    tags: Array.isArray(asset.tags)
      ? asset.tags.map((v) => String(v || '').trim()).filter(Boolean)
      : [],
    size: Math.max(0, Number(asset.size || 0) || 0),
    image_width: imageWidth,
    image_height: imageHeight,
    aspect: resolveAspect({
      aspect: asset.aspect,
      imageWidth,
      imageHeight,
    }) || ASPECT_SQUARE,
    topic: String(asset.topic || '').trim(),
    caption: String(asset.caption || '').trim() || null,
    comments: String(asset.comments || '').trim(),
    generation_status: asset.generationStatus || asset.generation_status || null,
    generation_job_id: asset.generationJobId || asset.generation_job_id || null,
  }, scope);

  const refused = refuseOversizedLocation(row);
  if (refused) return refused;

  return sbQuery({
    method: 'POST',
    table: t().assets,
    query: 'select=*',
    headers: { Prefer: 'return=representation' },
    body: [row],
  });
}

async function updateAsset(assetId, patch, scope = null) {
  const id = Number(assetId || 0);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, status: 400, error: 'Valid asset id is required' };
  }

  const row = {};
  if (patch.assetName != null || patch.asset_name != null) {
    row.asset_name = String((patch.assetName ?? patch.asset_name ?? '')).trim();
  }
  if (patch.assetType != null || patch.asset_type != null) {
    row.asset_type = canonicalAssetType(patch.assetType ?? patch.asset_type ?? '');
  }
  if (patch.location != null) {
    row.location = String(patch.location || '').trim();
  }
  if (patch.category != null) {
    row.category = canonicalCategory(patch.category || '');
  }
  if (patch.tags != null) {
    row.tags = Array.isArray(patch.tags)
      ? patch.tags.map((v) => String(v || '').trim()).filter(Boolean)
      : [];
  }
  if (patch.size != null) {
    row.size = Math.max(0, Number(patch.size || 0) || 0);
  }
  if (patch.imageWidth != null || patch.image_width != null) {
    row.image_width = Math.max(0, Number((patch.imageWidth ?? patch.image_width ?? 0)) || 0) || null;
  }
  if (patch.imageHeight != null || patch.image_height != null) {
    row.image_height = Math.max(0, Number((patch.imageHeight ?? patch.image_height ?? 0)) || 0) || null;
  }
  if (patch.aspect != null) {
    const normalized = normalizeAspect(patch.aspect);
    if (normalized) row.aspect = normalized;
  } else if (row.image_width != null && row.image_height != null) {
    row.aspect = inferAspectFromDimensions(row.image_width, row.image_height);
  }
  if (patch.thumbnailLocation != null || patch.thumbnail_location != null || patch.thumbnailUrl != null || patch.thumbnail_url != null) {
    row.thumbnail_location = String((patch.thumbnailLocation ?? patch.thumbnail_location ?? patch.thumbnailUrl ?? patch.thumbnail_url ?? '')).trim();
  }
  if (patch.thumbnailWidth != null || patch.thumbnail_width != null) {
    row.thumbnail_width = Math.max(0, Number((patch.thumbnailWidth ?? patch.thumbnail_width ?? 0)) || 0) || null;
  }
  if (patch.thumbnailHeight != null || patch.thumbnail_height != null) {
    row.thumbnail_height = Math.max(0, Number((patch.thumbnailHeight ?? patch.thumbnail_height ?? 0)) || 0) || null;
  }
  if (patch.thumbnailSize != null || patch.thumbnail_size != null) {
    row.thumbnail_size = Math.max(0, Number((patch.thumbnailSize ?? patch.thumbnail_size ?? 0)) || 0) || null;
  }
  if (patch.thumbnailGeneratedAt !== undefined || patch.thumbnail_generated_at !== undefined) {
    row.thumbnail_generated_at = patch.thumbnailGeneratedAt ?? patch.thumbnail_generated_at ?? null;
  }
  if (patch.renditions != null) {
    row.renditions = normalizeRenditions(patch.renditions);
  }
  if (patch.renditionsGeneratedAt !== undefined || patch.renditions_generated_at !== undefined) {
    row.renditions_generated_at = patch.renditionsGeneratedAt ?? patch.renditions_generated_at ?? null;
  }
  if (patch.topic != null) {
    row.topic = String(patch.topic || '').trim();
  }
  if (patch.caption != null) {
    row.caption = String(patch.caption || '').trim() || null;
  }
  if (patch.comments != null) {
    row.comments = String(patch.comments || '').trim();
  }
  if (patch.generationStatus !== undefined || patch.generation_status !== undefined) {
    row.generation_status = patch.generationStatus ?? patch.generation_status ?? null;
  }
  if (patch.generationJobId !== undefined || patch.generation_job_id !== undefined) {
    row.generation_job_id = patch.generationJobId ?? patch.generation_job_id ?? null;
  }

  if (!Object.keys(row).length) {
    return { ok: false, status: 400, error: 'No fields to update' };
  }

  const refused = refuseOversizedLocation(row);
  if (refused) return refused;

  const scopedRow = await scopedPatchRow(t().assets, row, scope);
  const query = await scopedIdQuery(t().assets, `id=eq.${id}&select=*`, scope);
  return sbQuery({
    method: 'PATCH',
    table: t().assets,
    query,
    headers: { Prefer: 'return=representation' },
    body: scopedRow,
  });
}

async function deleteAsset(assetId, scope = null) {
  const id = Number(assetId || 0);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, status: 400, error: 'Valid asset id is required' };
  }

  const query = await scopedIdQuery(t().assets, `id=eq.${id}&select=*`, scope);
  return sbQuery({
    method: 'DELETE',
    table: t().assets,
    query,
    headers: { Prefer: 'return=representation' },
  });
}

module.exports = {
  listAssets,
  getAssetById,
  assetOwnsDriveFile,
  createAsset,
  updateAsset,
  deleteAsset,
  rowToAsset,
  canonicalAssetType,
  normalizeRenditions,
  locationProblem,
  MAX_LOCATION_CHARS,
  inferAspectFromDimensions,
  resolveAspect,
};
