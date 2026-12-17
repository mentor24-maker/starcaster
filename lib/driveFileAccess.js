'use strict';

/**
 * GET /api/assets/drive-file/<id> — the agency's Google Drive, through our door.
 *
 * It signs in to Drive as the agency, so without a check any signed-in caller
 * could read any file the agency's Drive can see just by knowing its id, and a
 * stranger's HTML file shared "anyone with the link" would run on our address.
 * Now: the id must belong to an asset in the CALLER'S project, and the bytes
 * go out through lib/safeFileResponse.js.
 */

const { sendSafeFile } = require('./safeFileResponse');

// sniffFamily needs 12 bytes to recognise an MP4/WebP/WAV opening.
const MIN_OPENING_BYTES = 12;

const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;

/** True when one of these asset rows holds this Drive id in an address. */
function rowsMentionDriveId(rows, driveId) {
  const id = String(driveId || '');
  if (!DRIVE_ID.test(id)) return false;
  return (Array.isArray(rows) ? rows : []).some((row) => (
    [row?.location, row?.thumbnail_location].some((value) => {
      const text = String(value || '');
      return text.includes(`/drive-file/${id}`) || text.includes(`/d/${id}`) || text.includes(`id=${id}`);
    })
  ));
}

/**
 * @param {{ req: any, res: any, fileId: string, scope: any,
 *   ownsFile: (driveId: string, scope: any) => Promise<boolean>,
 *   fetchMedia: (driveId: string, options: any) => Promise<any>,
 *   sendErr: Function }} args
 */
async function serveDriveFile({ req, res, fileId, scope, ownsFile, fetchMedia, sendErr }) {
  const id = String(fileId || '').trim();
  if (!DRIVE_ID.test(id)) {
    return sendErr(res, 400, 'fileId is not a valid Drive file id', { code: 'VALIDATION_ERROR' });
  }

  let owned = false;
  try {
    owned = await ownsFile(id, scope);
  } catch (_) {
    owned = false;
  }
  // Same answer for "not yours" and "does not exist": the id tells nothing.
  if (!owned) return sendErr(res, 404, 'File not found', { code: 'NOT_FOUND' });

  const range = String(req.headers?.range || '').trim();
  const media = await fetchMedia(id, { range });
  if (!media.ok) return sendErr(res, media.status || 500, media.error);

  const contentRange = media.data.contentRange || '';
  const startsAtZero = !contentRange || /^bytes 0-/i.test(contentRange);
  // Safari opens every video with "bytes=0-1": a slice that starts at byte 0
  // but is too short to read the file's opening from. Treat it like any other
  // slice: an allowed type is trusted, a generic one is refused.
  const tooShortToRead = Buffer.byteLength(media.data.buffer || '') < MIN_OPENING_BYTES;
  sendSafeFile(res, {
    status: media.status || 200,
    contentType: media.data.contentType,
    buffer: media.data.buffer,
    partial: !startsAtZero || tooShortToRead,
    filename: id,
    cacheControl: 'private, max-age=300',
    headers: {
      'Accept-Ranges': media.data.acceptRanges || 'bytes',
      ...(contentRange ? { 'Content-Range': contentRange } : {}),
    },
  });
  return true;
}

/**
 * A client's site admin may not point an asset at a Drive file the project
 * does not already have: saving that address would let our server fetch the
 * file with the agency's own Drive sign-in (source-media) and hand it back.
 * Returns the refusal text, or '' when every address is fine.
 *
 * @param {{ values: any[], extractDriveId: (v: string) => string,
 *   ownsFile: (driveId: string, scope: any) => Promise<boolean>, scope: any }} args
 */
async function driveAddressRefusal({ values, extractDriveId, ownsFile, scope }) {
  for (const value of values) {
    const text = String(value || '').trim();
    if (!text) continue;
    const id = String(extractDriveId(text) || '').trim();
    if (!id) continue;
    let owned = false;
    try {
      owned = DRIVE_ID.test(id) && await ownsFile(id, scope);
    } catch (_) {
      owned = false;
    }
    if (!owned) return 'A site admin cannot point an asset at a Google Drive file this project does not already have.';
  }
  return '';
}

/**
 * Every field of a save body that createAsset/updateAsset can write into the
 * `location` or `thumbnail_location` column. Keep in step with assetsStore:
 * updateAsset reads thumbnailLocation, thumbnail_location, thumbnailUrl and
 * thumbnail_url, so a guard that names only some of them can be walked around.
 */
const ASSET_ADDRESS_FIELDS = ['location', 'thumbnailLocation', 'thumbnail_location', 'thumbnailUrl', 'thumbnail_url'];

function assetAddressValues(body) {
  const src = body && typeof body === 'object' ? body : {};
  return ASSET_ADDRESS_FIELDS.map((k) => src[k]);
}

module.exports = { DRIVE_ID, ASSET_ADDRESS_FIELDS, assetAddressValues, rowsMentionDriveId, serveDriveFile, driveAddressRefusal };
