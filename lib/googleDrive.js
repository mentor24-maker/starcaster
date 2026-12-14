'use strict';

const { getProviderValues } = require('./apiSettings');

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

function config() {
  const values = getProviderValues('google_drive');
  const envClientId = String(process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const envClientSecret = String(process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const envRefreshToken = String(process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  const storedClientId = String(values.client_id || '').trim();
  const storedClientSecret = String(values.client_secret || '').trim();
  const storedRefreshToken = String(values.refresh_token || '').trim();
  return {
    clientId: envClientId || storedClientId,
    clientSecret: envClientSecret || storedClientSecret,
    refreshToken: envRefreshToken || storedRefreshToken,
    rootFolderName: String(values.root_folder_name || 'APP').trim() || 'APP',
    assetsFolderName: String(values.assets_folder_name || 'Assets').trim() || 'Assets',
    clientIdSource: envClientId ? 'env' : (storedClientId ? 'settings' : 'none'),
    clientSecretSource: envClientSecret ? 'env' : (storedClientSecret ? 'settings' : 'none'),
    refreshTokenSource: envRefreshToken ? 'env' : (storedRefreshToken ? 'settings' : 'none'),
  };
}

function isConfigured() {
  const cfg = config();
  return Boolean(cfg.clientId && cfg.clientSecret && cfg.refreshToken);
}

function escapeDriveQueryLiteral(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function getAccessToken() {
  const cfg = config();
  if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) {
    return {
      ok: false,
      status: 400,
      error: 'Google Drive credentials are not configured in Settings > APIs or environment variables.',
    };
  }

  const body = new URLSearchParams();
  body.set('client_id', cfg.clientId);
  body.set('client_secret', cfg.clientSecret);
  body.set('refresh_token', cfg.refreshToken);
  body.set('grant_type', 'refresh_token');

  let res;
  try {
    res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not reach Google OAuth: ${err.message}` };
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload.access_token) {
    // BOTH halves, and the code FIRST. Google's `error_description` for a dead
    // refresh token is the words "Bad Request", which names no cause and
    // suggests no move; the actionable half is `error`, which says
    // `invalid_grant` — the one string that means "this sign-in is finished,
    // only a browser login renews it". Preferring the description alone threw
    // that away, and did on the live credential on 2026-09-14: a caller written
    // to recognise an expired sign-in could not see one (task 86bc0nbwq).
    const code = String(payload.error || '').trim();
    const detail = String(payload.error_description || '').trim();
    const both = [code, detail].filter(Boolean).join(': ');
    return {
      ok: false,
      status: res.status || 500,
      error: both || 'Failed to obtain Google Drive access token',
    };
  }

  return { ok: true, status: 200, data: { accessToken: String(payload.access_token) } };
}

async function fetchDriveFileMedia(fileId, options = {}) {
  const id = String(fileId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'fileId is required' };
  const rangeHeader = String(options.range || '').trim();

  const tokenRes = await getAccessToken();
  if (!tokenRes.ok) return tokenRes;

  let res;
  try {
    res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tokenRes.data.accessToken}`,
        ...(rangeHeader ? { Range: rangeHeader } : {}),
      },
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not fetch Google Drive media: ${err.message}` };
  }

  const contentType = String(res.headers.get('content-type') || 'application/octet-stream');
  const contentLength = Number(res.headers.get('content-length') || 0) || 0;
  const contentRange = String(res.headers.get('content-range') || '').trim();
  const acceptRanges = String(res.headers.get('accept-ranges') || 'bytes').trim() || 'bytes';

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let payload = {};
    try { payload = text ? JSON.parse(text) : {}; } catch { payload = { message: text }; }
    return {
      ok: false,
      status: res.status || 500,
      error: payload?.error?.message || payload?.message || `Google Drive media fetch failed (${res.status})`,
    };
  }

  const buf = Buffer.from(await res.arrayBuffer());
  return {
    ok: true,
    status: 200,
    data: {
      contentType,
      contentLength: contentLength || buf.length,
      contentRange,
      acceptRanges,
      buffer: buf,
    },
  };
}

async function driveRequest({ token, method = 'GET', path = '', query = '', body = null, headers = {} }) {
  const url = `${DRIVE_API_BASE}${path}${query ? `?${query}` : ''}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...headers,
      },
      body,
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not reach Google Drive API: ${err.message}` };
  }

  const text = await res.text();
  let payload = {};
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = { message: text }; }
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: payload?.error?.message || payload?.message || `Google Drive API error (${res.status})`,
      // The machine-readable half, kept rather than flattened away. Google
      // distinguishes "your credential is dead" from "you are going too fast"
      // in `error.errors[].reason` while giving both of them status 403, so a
      // caller that has to react differently to the two cannot do it from the
      // status alone — and matching on the prose of a message is a rule that
      // breaks the day Google rewords it. Additive: every existing caller
      // reads ok/status/error and is unaffected.
      reason: String(payload?.error?.errors?.[0]?.reason || '').trim(),
      raw: payload,
    };
  }

  return { ok: true, status: res.status, data: payload };
}

async function findFolderByName(token, parentId, folderName) {
  const q = [
    `mimeType='application/vnd.google-apps.folder'`,
    `trashed=false`,
    `'${escapeDriveQueryLiteral(parentId)}' in parents`,
    `name='${escapeDriveQueryLiteral(folderName)}'`,
  ].join(' and ');

  const query = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    spaces: 'drive',
    pageSize: '1',
  }).toString();

  const result = await driveRequest({
    token,
    path: '/files',
    query,
  });
  if (!result.ok) return result;

  const found = Array.isArray(result.data.files) ? result.data.files[0] : null;
  return { ok: true, status: 200, data: found || null };
}

async function createFolder(token, parentId, folderName) {
  const payload = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
    parents: [parentId],
  };
  return driveRequest({
    token,
    method: 'POST',
    path: '/files',
    query: new URLSearchParams({ fields: 'id,name' }).toString(),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function ensureFolderPath(token, folderNames) {
  let parentId = 'root';
  for (const rawName of folderNames) {
    const folderName = String(rawName || '').trim();
    if (!folderName) continue;

    const lookup = await findFolderByName(token, parentId, folderName);
    if (!lookup.ok) return lookup;

    if (lookup.data) {
      parentId = lookup.data.id;
      continue;
    }

    const created = await createFolder(token, parentId, folderName);
    if (!created.ok) return created;
    parentId = created.data.id;
  }

  return { ok: true, status: 200, data: { folderId: parentId } };
}

/**
 * Upload one file in a single request.
 *
 * `driveMimeType` is what Drive should STORE it as, when that differs from what
 * the bytes are. Naming `application/vnd.google-apps.document` for an HTML body
 * makes Drive convert the page into a Google Doc on the way in (SC-945): a plain
 * `.html` in Drive opens as its source code, a Doc opens as the page. Left out,
 * the file is stored exactly as sent, which is every caller before SC-945.
 */
async function uploadFile({ token, folderId, fileName, mimeType, fileBuffer, driveMimeType = '' }) {
  const boundary = `alphire_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const metadata = {
    name: fileName,
    mimeType: driveMimeType || mimeType,
    parents: [folderId],
  };

  const p1 = Buffer.from(
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`,
    'utf8'
  );
  const p2 = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([p1, fileBuffer, p2]);

  let res;
  try {
    res = await fetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,webViewLink,webContentLink,mimeType,size,imageMediaMetadata(width,height)`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
  } catch (err) {
    return { ok: false, status: 502, error: `Google Drive upload failed: ${err.message}` };
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: payload?.error?.message || 'Google Drive upload failed',
    };
  }
  return { ok: true, status: res.status, data: payload };
}

/** Drive wants every resumable chunk but the last to be a multiple of 256 KiB. */
const RESUMABLE_CHUNK_UNIT = 256 * 1024;
const DEFAULT_RESUMABLE_CHUNK_BYTES = 32 * RESUMABLE_CHUNK_UNIT; // 8 MiB
const RESUMABLE_CHUNK_TRIES = 4;

/**
 * Upload a FILE ON DISK to Drive in pieces, without holding it in memory.
 *
 * `uploadFile` above builds the whole request as one Buffer, which is fine for
 * a photo and wrong for a video: a full rough cut of an hour-long recording is
 * several hundred megabytes, all of it held twice over (the file, then the
 * concatenated body) for the length of the upload. This reads `chunkBytes` at
 * a time and sends each with Drive's resumable protocol
 * (https://developers.google.com/drive/api/guides/manage-uploads#resumable):
 * one POST that opens a session and returns its address, then one PUT per
 * piece. A piece that fails is retried after asking Drive how much it already
 * has, so a dropped connection costs one piece, not the whole file.
 *
 * Returns the same envelope as `uploadFile`: `data` is Drive's file record
 * (`id`, `name`, `size`, …). It never claims a success it did not see: the
 * last piece must come back 200/201 with an id.
 */
async function uploadFileResumable({
  token,
  folderId,
  fileName,
  mimeType,
  filePath,
  chunkBytes = DEFAULT_RESUMABLE_CHUNK_BYTES,
  fetchImpl = fetch,
  io = require('node:fs'),
}) {
  let size;
  try {
    size = io.statSync(filePath).size;
  } catch (err) {
    return { ok: false, status: 400, error: `The file to upload could not be read: ${err.message}` };
  }
  const unit = Math.max(1, Math.floor(Number(chunkBytes) / RESUMABLE_CHUNK_UNIT)) * RESUMABLE_CHUNK_UNIT;

  let opened;
  try {
    opened = await fetchImpl(`${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ name: fileName, mimeType, parents: [folderId] }),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Google Drive upload could not be started: ${err.message}` };
  }
  if (!opened.ok) {
    const payload = await opened.json().catch(() => ({}));
    return { ok: false, status: opened.status, error: payload?.error?.message || `Google Drive upload could not be started (${opened.status})` };
  }
  const session = String(opened.headers.get('location') || '').trim();
  if (!session) return { ok: false, status: 502, error: 'Google Drive opened an upload but gave no address to send it to' };

  /** How many bytes Drive says it holds, from a 308's `Range: bytes=0-N`. */
  const heldFrom = (res) => {
    const m = /bytes=0-(\d+)/.exec(String(res.headers.get('range') || ''));
    return m ? Number(m[1]) + 1 : 0;
  };
  const finished = async (res) => {
    const payload = await res.json().catch(() => ({}));
    if (!payload || !payload.id) return { ok: false, status: 502, error: 'Google Drive said the upload finished but returned no file id' };
    return { ok: true, status: res.status, data: payload };
  };

  let fd;
  try {
    fd = io.openSync(filePath, 'r');
  } catch (err) {
    return { ok: false, status: 400, error: `The file to upload could not be opened: ${err.message}` };
  }
  try {
    let offset = 0;
    let lastError = '';
    let tries = 0;
    // An empty file is one PUT of nothing; the loop runs at least once.
    while (offset < size || (size === 0 && offset === 0)) {
      const length = Math.min(unit, size - offset);
      const piece = Buffer.alloc(length);
      if (length) io.readSync(fd, piece, 0, length, offset);
      let res;
      try {
        res = await fetchImpl(session, {
          method: 'PUT',
          headers: {
            'Content-Length': String(length),
            'Content-Range': length ? `bytes ${offset}-${offset + length - 1}/${size}` : `bytes */${size}`,
          },
          body: piece,
        });
      } catch (err) {
        res = null;
        lastError = err.message;
      }
      if (res && (res.status === 200 || res.status === 201)) return await finished(res);
      if (res && res.status === 308) {
        const held = heldFrom(res);
        if (size === 0) break;
        if (held > offset) {
          offset = held;
          tries = 0;
          continue;
        }
        // Drive kept none of that piece: count it as a failed try.
        lastError = `Drive kept none of the piece at ${offset} bytes`;
        offset = held;
      } else if (res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        const payload = await res.json().catch(() => ({}));
        return { ok: false, status: res.status, error: payload?.error?.message || `Google Drive refused the upload (${res.status})` };
      } else if (res) {
        lastError = `Drive answered ${res.status}`;
      }
      tries += 1;
      if (tries >= RESUMABLE_CHUNK_TRIES) {
        return { ok: false, status: 502, error: `Google Drive upload stopped at ${offset} of ${size} bytes after ${tries} tries: ${lastError}` };
      }
      // Ask Drive how much it kept before sending again.
      try {
        const status = await fetchImpl(session, { method: 'PUT', headers: { 'Content-Length': '0', 'Content-Range': `bytes */${size}` } });
        if (status.status === 200 || status.status === 201) return await finished(status);
        if (status.status === 308) offset = heldFrom(status);
      } catch (err) {
        lastError = err.message;
      }
    }
    return { ok: false, status: 502, error: `Google Drive never confirmed the upload (${offset} of ${size} bytes sent)` };
  } finally {
    try { io.closeSync(fd); } catch (_) { /* nothing more to do with it */ }
  }
}

/**
 * A NON-folder file by name inside one folder, or null.
 *
 * The weekly report re-uploads the same names every week (`2026-09-14.html`,
 * `index.html`). Drive has no unique-name constraint, so a plain upload leaves
 * two files with the same name in the folder and no way for a reader to tell
 * which is this week's — so the uploader looks first and updates in place.
 *
 * `options.withSize` also asks Drive for the file's byte count (`size`), which
 * Drive returns only when it is named in `fields`. Studio's rough-cut pass
 * needs it to tell its own finished upload from a partial one; the weekly
 * report does not, so its request is unchanged.
 *
 * `options.mimeType` narrows the search to files of that type (SC-945): the
 * weekly report's Google Doc `2026-12-07` must not be confused with some other
 * file a person dropped in under the same name. Only then does the answer
 * carry `mimeType`; every other caller's request is unchanged.
 */
async function findFileByName(token, parentId, fileName, options = {}) {
  const q = [
    options.mimeType
      ? `mimeType='${escapeDriveQueryLiteral(options.mimeType)}'`
      : `mimeType!='application/vnd.google-apps.folder'`,
    `trashed=false`,
    `'${escapeDriveQueryLiteral(parentId)}' in parents`,
    `name='${escapeDriveQueryLiteral(fileName)}'`,
  ].join(' and ');

  const result = await driveRequest({
    token,
    path: '/files',
    query: new URLSearchParams({
      q,
      fields: `files(id,name${options.mimeType ? ',mimeType' : ''}${options.withSize ? ',size' : ''})`,
      spaces: 'drive',
      pageSize: '1',
    }).toString(),
  });
  if (!result.ok) return result;

  const found = Array.isArray(result.data.files) ? result.data.files[0] : null;
  return { ok: true, status: 200, data: found || null };
}

/**
 * Every non-folder file in one Drive folder, with the link that opens it.
 *
 * The token-taking sibling of listImageFilesInFolder, which signs in for itself
 * — that one is for a route handler that has nothing in hand; this one is for a
 * caller already holding a token and part-way through a batch of calls, where
 * minting a second one would be a second chance to fail.
 *
 * IT PAGES, and the reason is not hypothetical: the weekly report's folder
 * gains three files a week for as long as the report runs, so a single-page
 * read would silently start dropping the oldest editions from the index about
 * eight months in — an index that is wrong only once it has been right for long
 * enough that nobody is checking it any more.
 */
async function listFilesInFolder(token, folderId, options = {}) {
  const id = String(folderId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'folderId is required' };

  const maxFiles = Math.max(1, Math.min(1000, Number(options.limit || 500) || 500));
  const q = [
    `'${escapeDriveQueryLiteral(id)}' in parents`,
    'trashed=false',
    `mimeType!='application/vnd.google-apps.folder'`,
  ].join(' and ');

  const files = [];
  let pageToken = '';
  while (files.length < maxFiles) {
    const params = new URLSearchParams({
      q,
      fields: 'nextPageToken,files(id,name,mimeType,size,webViewLink,modifiedTime)',
      spaces: 'drive',
      pageSize: String(Math.min(100, maxFiles - files.length)),
      orderBy: 'name_natural',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const listRes = await driveRequest({ token, path: '/files', query: params.toString() });
    if (!listRes.ok) return listRes;

    for (const file of Array.isArray(listRes.data.files) ? listRes.data.files : []) {
      if (files.length >= maxFiles) break;
      files.push({
        id: String(file.id || ''),
        name: String(file.name || ''),
        mimeType: String(file.mimeType || ''),
        size: file.size === undefined ? null : Number(file.size),
        webViewLink: String(file.webViewLink || ''),
        modifiedTime: String(file.modifiedTime || ''),
      });
    }

    pageToken = String(listRes.data.nextPageToken || '').trim();
    if (!pageToken) break;
  }

  return { ok: true, status: 200, data: files };
}

/** Replace the CONTENT of an existing Drive file, keeping its id and link. */
async function updateFileMedia({ token, fileId, mimeType, fileBuffer }) {
  const url = `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}`
    + `?uploadType=media&fields=id,name,mimeType,size,webViewLink`;
  let res;
  try {
    res = await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': mimeType,
      },
      body: fileBuffer,
    });
  } catch (err) {
    return { ok: false, status: 502, error: `Google Drive update failed: ${err.message}` };
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: payload?.error?.message || 'Google Drive update failed',
    };
  }
  return { ok: true, status: res.status, data: payload };
}

/**
 * A Google Doc (or Sheet, or Slides) exported as plain text.
 *
 * A Google Workspace file has no byte size, so the size check every other
 * upload is read back with cannot apply to one. Exporting it and finding words
 * in it is the equivalent proof that the conversion produced a document rather
 * than an empty shell (SC-945). Returns { ok, data: { text } }.
 */
async function exportFileAsText(token, fileId) {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent('text/plain')}`;
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not reach Google Drive API: ${err.message}` };
  }
  const text = await res.text();
  if (!res.ok) {
    let message = '';
    try { message = JSON.parse(text)?.error?.message || ''; } catch { message = text; }
    return { ok: false, status: res.status, error: message || `Google Drive export failed (${res.status})` };
  }
  return { ok: true, status: res.status, data: { text } };
}

/**
 * Move one file to Drive's trash — recoverable for 30 days, never a delete.
 *
 * The weekly report uses it on exactly one thing: a Google Doc it created a
 * moment ago and then could not prove (SC-945, round 2). Left in place, that
 * half-checked Doc would be kept by the re-run as somebody's.
 */
async function trashFile(token, fileId) {
  return driveRequest({
    token,
    method: 'PATCH',
    path: `/files/${encodeURIComponent(fileId)}`,
    query: 'fields=id,trashed',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}

/**
 * A stored (non-Google-Workspace) file's bytes, for a caller already holding a
 * token. The token-taking sibling of fetchDriveFileMedia, which signs in for
 * itself. Returns { ok, data: { buffer } }.
 */
async function downloadFileBytes(token, fileId) {
  const url = `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`;
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch (err) {
    return { ok: false, status: 502, error: `Could not reach Google Drive API: ${err.message}` };
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let message = '';
    try { message = JSON.parse(text)?.error?.message || ''; } catch { message = text; }
    return { ok: false, status: res.status, error: message || `Google Drive download failed (${res.status})` };
  }
  return { ok: true, status: 200, data: { buffer: Buffer.from(await res.arrayBuffer()) } };
}

async function getFileMetadata(token, fileId) {
  return driveRequest({
    token,
    method: 'GET',
    path: `/files/${encodeURIComponent(fileId)}`,
    query: new URLSearchParams({
      fields: 'id,name,mimeType,size,webViewLink,webContentLink,imageMediaMetadata(width,height)',
    }).toString(),
  });
}

function extractDriveFileIdFromUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  // Common share URL patterns:
  // - https://drive.google.com/file/d/<id>/view
  // - https://drive.google.com/open?id=<id>
  // - https://drive.google.com/uc?id=<id>
  // - https://docs.google.com/.../d/<id>/...
  const byPath = raw.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
  if (byPath) return byPath[1];

  try {
    const u = new URL(raw);
    const byParam = u.searchParams.get('id');
    if (byParam) return byParam;
  } catch {
    // ignore invalid URL parse
  }

  // Fallback for plain ids accidentally stored in location
  if (/^[a-zA-Z0-9_-]{10,}$/.test(raw)) return raw;
  return null;
}

async function makeFilePublic(token, fileId) {
  return driveRequest({
    token,
    method: 'POST',
    path: `/files/${encodeURIComponent(fileId)}/permissions`,
    query: new URLSearchParams({ fields: 'id' }).toString(),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false }),
  });
}

function normalizeAssetType(value) {
  const raw = String(value || '').trim();
  const key = raw.toLowerCase().replace(/\s+/g, ' ');
  const canonical = new Map([
    ['image', 'Image'],
    ['video', 'Video'],
    ['music', 'Audio'],
    ['audio', 'Audio'],
    ['lead magnet', 'Lead Magnet'],
    ['lead_magnet', 'Lead Magnet'],
    ['copy', 'Lead Magnet'],
    ['multimedia', 'Video'],
  ]).get(key) || raw;
  const valid = new Set(['Image', 'Video', 'Audio', 'Lead Magnet']);
  return valid.has(canonical) ? canonical : null;
}

async function uploadAssetToDrive({ assetType, category, fileName, mimeType, fileBase64, makePublic = true }) {
  const normalizedType = normalizeAssetType(String(assetType || '').trim());
  const normalizedCategory = String(category || '').trim();
  if (!normalizedType) {
    return { ok: false, status: 400, error: 'assetType is invalid' };
  }

  const cleanName = String(fileName || '').trim();
  if (!cleanName) return { ok: false, status: 400, error: 'fileName is required' };
  if (!String(fileBase64 || '').trim()) return { ok: false, status: 400, error: 'fileBase64 is required' };

  const tokenRes = await getAccessToken();
  if (!tokenRes.ok) return tokenRes;

  const cfg = config();
  const folderPath = [cfg.rootFolderName, cfg.assetsFolderName, normalizedType];
  if (normalizedType === 'Image' && normalizedCategory) {
    folderPath.push(normalizedCategory);
  }
  const folderRes = await ensureFolderPath(tokenRes.data.accessToken, folderPath);
  if (!folderRes.ok) return folderRes;

  let fileBuffer;
  try {
    fileBuffer = Buffer.from(String(fileBase64 || ''), 'base64');
  } catch {
    return { ok: false, status: 400, error: 'fileBase64 is not valid base64 content' };
  }

  const uploadRes = await uploadFile({
    token: tokenRes.data.accessToken,
    folderId: folderRes.data.folderId,
    fileName: cleanName,
    mimeType: String(mimeType || 'application/octet-stream'),
    fileBuffer,
  });
  if (!uploadRes.ok) return uploadRes;

  let file = uploadRes.data || {};
  if (file?.id) {
    const metadataRes = await getFileMetadata(tokenRes.data.accessToken, file.id);
    if (metadataRes.ok && metadataRes.data) {
      file = { ...file, ...metadataRes.data };
    }
  }

  if (makePublic && uploadRes.data?.id) {
    await makeFilePublic(tokenRes.data.accessToken, uploadRes.data.id);
  }

  const location = file.webViewLink || file.webContentLink || `https://drive.google.com/file/d/${file.id}/view`;
  const sizeBytes = Math.max(0, Number(file.size || 0) || 0);
  const imageWidth = Math.max(0, Number(file?.imageMediaMetadata?.width || 0) || 0);
  const imageHeight = Math.max(0, Number(file?.imageMediaMetadata?.height || 0) || 0);
  return {
    ok: true,
    status: 201,
    data: {
      id: file.id,
      name: file.name || cleanName,
      mimeType: file.mimeType || mimeType,
      webViewLink: file.webViewLink || '',
      webContentLink: file.webContentLink || '',
      location,
      sizeBytes,
      imageWidth: imageWidth || null,
      imageHeight: imageHeight || null,
      folderId: folderRes.data.folderId,
      assetType: normalizedType,
    },
  };
}

async function getDriveFileMetadataById(fileId) {
  const id = String(fileId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'fileId is required' };

  const tokenRes = await getAccessToken();
  if (!tokenRes.ok) return tokenRes;

  const metadataRes = await getFileMetadata(tokenRes.data.accessToken, id);
  if (!metadataRes.ok) return metadataRes;

  const file = metadataRes.data || {};
  const sizeBytes = Math.max(0, Number(file.size || 0) || 0);
  const imageWidth = Math.max(0, Number(file?.imageMediaMetadata?.width || 0) || 0) || null;
  const imageHeight = Math.max(0, Number(file?.imageMediaMetadata?.height || 0) || 0) || null;

  return {
    ok: true,
    status: 200,
    data: {
      id,
      name: String(file.name || ''),
      mimeType: String(file.mimeType || ''),
      sizeBytes,
      imageWidth,
      imageHeight,
      webViewLink: String(file.webViewLink || ''),
      webContentLink: String(file.webContentLink || ''),
    },
  };
}

async function getDriveFileMetadataByUrl(url) {
  const fileId = extractDriveFileIdFromUrl(url);
  if (!fileId) return { ok: false, status: 400, error: 'Could not extract Google Drive file id from URL' };
  return getDriveFileMetadataById(fileId);
}

function extractDriveFolderIdFromUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  const byPath = raw.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (byPath) return byPath[1];

  try {
    const u = new URL(raw);
    const byParam = u.searchParams.get('id');
    if (byParam && /\/folders\//.test(raw)) return byParam;
  } catch {
    // ignore invalid URL parse
  }

  if (/^[a-zA-Z0-9_-]{10,}$/.test(raw)) return raw;
  return null;
}

async function getFolderMetadataById(folderId) {
  const id = String(folderId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'folderId is required' };

  const tokenRes = await getAccessToken();
  if (!tokenRes.ok) return tokenRes;

  const metadataRes = await driveRequest({
    token: tokenRes.data.accessToken,
    method: 'GET',
    path: `/files/${encodeURIComponent(id)}`,
    query: new URLSearchParams({
      fields: 'id,name,mimeType',
    }).toString(),
  });
  if (!metadataRes.ok) return metadataRes;

  const folder = metadataRes.data || {};
  if (String(folder.mimeType || '') !== 'application/vnd.google-apps.folder') {
    return { ok: false, status: 400, error: 'The provided id is not a Google Drive folder' };
  }

  return {
    ok: true,
    status: 200,
    data: {
      id: String(folder.id || id),
      name: String(folder.name || ''),
    },
  };
}

/**
 * List image files directly inside a Drive folder (non-recursive).
 */
async function listImageFilesInFolder(folderId, options = {}) {
  const id = String(folderId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'folderId is required' };

  const maxFiles = Math.max(1, Math.min(200, Number(options.limit || 100) || 100));

  const tokenRes = await getAccessToken();
  if (!tokenRes.ok) return tokenRes;

  const q = [
    `'${escapeDriveQueryLiteral(id)}' in parents`,
    'trashed=false',
    "mimeType contains 'image/'",
  ].join(' and ');

  const files = [];
  let pageToken = '';

  while (files.length < maxFiles) {
    const params = new URLSearchParams({
      q,
      fields: 'nextPageToken,files(id,name,mimeType,size,webViewLink,webContentLink,imageMediaMetadata)',
      spaces: 'drive',
      pageSize: String(Math.min(100, maxFiles - files.length)),
      orderBy: 'name_natural',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const listRes = await driveRequest({
      token: tokenRes.data.accessToken,
      path: '/files',
      query: params.toString(),
    });
    if (!listRes.ok) return listRes;

    const chunk = Array.isArray(listRes.data.files) ? listRes.data.files : [];
    for (const file of chunk) {
      if (files.length >= maxFiles) break;
      const mimeType = String(file?.mimeType || '').toLowerCase();
      if (!mimeType.startsWith('image/')) continue;
      const imageWidth = Math.max(0, Number(file?.imageMediaMetadata?.width || 0) || 0);
      const imageHeight = Math.max(0, Number(file?.imageMediaMetadata?.height || 0) || 0);
      const sizeBytes = Math.max(0, Number(file?.size || 0) || 0);
      files.push({
        id: String(file.id || ''),
        name: String(file.name || ''),
        mimeType: String(file.mimeType || ''),
        sizeBytes,
        imageWidth,
        imageHeight,
        webViewLink: String(file.webViewLink || ''),
        webContentLink: String(file.webContentLink || ''),
        location: file.webViewLink || file.webContentLink || `https://drive.google.com/file/d/${file.id}/view`,
      });
    }

    pageToken = String(listRes.data.nextPageToken || '').trim();
    if (!pageToken) break;
  }

  return { ok: true, status: 200, data: { files, folderId: id } };
}


// ── The changes feed (Studio 3/8) ────────────────────────────────────────────
/**
 * WHY CHANGES AND NOT A LISTING. Watching a folder by listing it costs more
 * every week — the query returns every file that has ever been put there, and
 * the Studio folders only grow. The changes feed returns what has moved SINCE
 * a token, so a quiet hour costs one request whether the folder holds ten
 * files or ten thousand.
 *
 * The feed is per ACCOUNT (or per shared drive), not per folder: there is one
 * stream and both watched folders are read out of it by looking at each file's
 * parents. That is a property of Drive, not a shortcut.
 *
 * Each of these takes an access token rather than minting one, because a watch
 * pass pages through several requests and re-minting per page is a needless
 * OAuth round trip on every one of them.
 */

/** Who does this credential actually belong to? */
async function getDriveAccount(token) {
  return driveRequest({ token, path: '/about', query: 'fields=user(displayName,emailAddress)' });
}

/** How much Drive storage this account has and uses. `limit` is absent when it is unlimited. */
async function getDriveStorage(token) {
  return driveRequest({ token, path: '/about', query: 'fields=storageQuota(limit,usage)' });
}

/** Can this credential see this folder, and what is it called? */
async function getDriveFolder(token, folderId) {
  const id = String(folderId || '').trim();
  if (!id) return { ok: false, status: 400, error: 'folderId is required' };
  return driveRequest({
    token,
    path: `/files/${encodeURIComponent(id)}`,
    query: 'fields=id,name,mimeType,driveId&supportsAllDrives=true',
  });
}

/** A token meaning "changes from this moment on" — the starting point. */
async function getDriveStartPageToken(token, { driveId = '' } = {}) {
  const params = new URLSearchParams({ supportsAllDrives: 'true' });
  if (driveId) params.set('driveId', String(driveId));
  return driveRequest({ token, path: '/changes/startPageToken', query: params.toString() });
}

/**
 * One page of changes since `pageToken`.
 *
 * The response carries EITHER `nextPageToken` (more pages waiting) or
 * `newStartPageToken` (you have caught up; save this one). A caller that saves
 * the wrong one either re-reads the same page forever or skips a page
 * entirely, so the watcher treats them as the distinct things they are.
 */
async function listDriveChanges(token, { pageToken, driveId = '', pageSize = 100 } = {}) {
  const cursor = String(pageToken || '').trim();
  if (!cursor) return { ok: false, status: 400, error: 'pageToken is required' };
  const params = new URLSearchParams({
    pageToken: cursor,
    pageSize: String(Math.max(1, Math.min(1000, Number(pageSize) || 100))),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    includeRemoved: 'true',
    spaces: 'drive',
    fields: 'nextPageToken,newStartPageToken,changes(fileId,removed,time,'
      + 'file(id,name,mimeType,trashed,parents,size,md5Checksum,createdTime,modifiedTime))',
  });
  if (driveId) {
    params.set('driveId', String(driveId));
    params.set('corpora', 'drive');
  }
  return driveRequest({ token, path: '/changes', query: params.toString() });
}

module.exports = {
  config,
  isConfigured,
  uploadAssetToDrive,
  createFolder,
  findFileByName,
  findFolderByName,
  getFileMetadata,
  exportFileAsText,
  downloadFileBytes,
  trashFile,
  updateFileMedia,
  uploadFile,
  uploadFileResumable,
  extractDriveFileIdFromUrl,
  extractDriveFolderIdFromUrl,
  getDriveFileMetadataById,
  getDriveFileMetadataByUrl,
  getFolderMetadataById,
  listImageFilesInFolder,
  listFilesInFolder,
  getAccessToken,
  fetchDriveFileMedia,
  makeFilePublic,
  getDriveAccount,
  getDriveStorage,
  getDriveFolder,
  getDriveStartPageToken,
  listDriveChanges,
};
