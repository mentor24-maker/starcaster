'use strict';

/**
 * Sending a file somebody else chose, from our own address.
 *
 * A route that fetches a stranger's file (a Drive file, a favicon, an
 * asset's source address) and answers with whatever type came with it lets a
 * web page or a drawing that carries script run as StarCaster itself.
 * So everything of that kind goes through here:
 *
 *   - only real picture, video and audio types are sent (SVG is not one);
 *   - when the body starts at its first byte, its opening bytes must really
 *     be the type it claims;
 *   - the answer always carries nosniff, a sandbox policy and a filename, so
 *     even a file that slipped through cannot run script.
 *
 * `vetMedia` says yes or no with a plain reason; `sendSafeFile` writes the
 * answer; `refuseUnsafeFile` is what a route says when the answer is no.
 */

const ALLOWED_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/jpg', 'image/pjpeg', 'image/gif', 'image/webp', 'image/avif',
  'image/bmp', 'image/x-icon', 'image/vnd.microsoft.icon',
  'video/mp4', 'video/webm', 'video/quicktime', 'video/ogg',
  'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/x-wav',
  'audio/wave', 'audio/ogg', 'audio/webm', 'audio/flac', 'audio/x-flac',
]);

const GENERIC_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

function ascii(buf, start, end) {
  return buf.subarray(start, end).toString('latin1');
}

/** Which family of file do the first bytes say this is? '' = none we send. */
function sniffFamily(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (b.length < 4) return '';
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  if (ascii(b, 0, 2) === 'BM') return 'bmp';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'ico';
  if (ascii(b, 0, 4) === 'RIFF' && b.length >= 12) {
    const kind = ascii(b, 8, 12);
    if (kind === 'WEBP') return 'webp';
    if (kind === 'WAVE') return 'wav';
    return '';
  }
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') return 'isobmff';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'matroska';
  if (ascii(b, 0, 4) === 'OggS') return 'ogg';
  if (ascii(b, 0, 4) === 'fLaC') return 'flac';
  if (ascii(b, 0, 3) === 'ID3') return 'mpegaudio';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mpegaudio';
  return '';
}

const FAMILY_TYPES = {
  png: ['image/png'],
  jpeg: ['image/jpeg', 'image/jpg', 'image/pjpeg'],
  gif: ['image/gif'],
  bmp: ['image/bmp'],
  ico: ['image/x-icon', 'image/vnd.microsoft.icon'],
  webp: ['image/webp'],
  wav: ['audio/wav', 'audio/x-wav', 'audio/wave'],
  isobmff: ['video/mp4', 'video/quicktime', 'audio/mp4', 'audio/x-m4a', 'image/avif', 'audio/aac'],
  matroska: ['video/webm', 'audio/webm'],
  ogg: ['video/ogg', 'audio/ogg'],
  flac: ['audio/flac', 'audio/x-flac'],
  mpegaudio: ['audio/mpeg', 'audio/mp3', 'audio/aac'],
};

/** The best type to send for a family when the sender gave none we trust. */
const FAMILY_DEFAULT = {
  png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', ico: 'image/x-icon',
  webp: 'image/webp', wav: 'audio/wav', isobmff: 'video/mp4', matroska: 'video/webm',
  ogg: 'video/ogg', flac: 'audio/flac', mpegaudio: 'audio/mpeg',
};

function cleanType(value) {
  return String(value || '').split(';')[0].trim().toLowerCase();
}

/**
 * @param {string} claimedType what the sender said it is
 * @param {Buffer} buffer the bytes
 * @param {{ partial?: boolean }} [options] partial: the bytes are a slice that
 *   does not begin at the start of the file, so the opening cannot be read.
 * @returns {{ ok: true, contentType: string } | { ok: false, reason: string }}
 */
function vetMedia(claimedType, buffer, { partial = false } = {}) {
  const claimed = cleanType(claimedType);
  const generic = GENERIC_TYPES.has(claimed);
  if (!generic && !ALLOWED_TYPES.has(claimed)) {
    return { ok: false, reason: `a ${claimed || 'unknown'} file is not a picture, video or audio file` };
  }
  if (partial) {
    if (generic) return { ok: false, reason: 'the file type could not be confirmed' };
    return { ok: true, contentType: claimed };
  }
  const family = sniffFamily(buffer);
  if (!family) return { ok: false, reason: 'the file does not start like a picture, video or audio file' };
  if (generic) return { ok: true, contentType: FAMILY_DEFAULT[family] };
  if (!FAMILY_TYPES[family].includes(claimed)) {
    return { ok: false, reason: `the file says it is ${claimed} but its first bytes say otherwise` };
  }
  return { ok: true, contentType: claimed };
}

function safeFilename(name, contentType) {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3' }[contentType] || 'bin';
  const base = String(name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'file';
  return base.includes('.') ? base : `${base}.${ext}`;
}

/** Headers every answer carrying somebody else's bytes must have. */
function safeFileHeaders(contentType, { filename = 'file', cacheControl = 'private, no-store' } = {}) {
  return {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'sandbox',
    'Content-Disposition': `inline; filename="${safeFilename(filename, contentType)}"`,
    'Cache-Control': cacheControl,
  };
}

function refuseUnsafeFile(res, reason) {
  const payload = JSON.stringify({ ok: false, error: { message: `This file was not sent: ${reason}.`, code: 'UNSAFE_FILE' } });
  res.statusCode = 415;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.end(payload);
}

/**
 * Vet and send. Returns true when the file was sent, false when it was refused
 * (the refusal has already been written to `res`).
 * @param {import('http').ServerResponse} res
 * @param {{ contentType: string, buffer: Buffer, status?: number, partial?: boolean, headers?: Record<string,string>, filename?: string, cacheControl?: string, headOnly?: boolean }} file
 */
function sendSafeFile(res, file) {
  const verdict = vetMedia(file.contentType, file.buffer, { partial: Boolean(file.partial) });
  if (!verdict.ok) {
    refuseUnsafeFile(res, verdict.reason);
    return false;
  }
  res.statusCode = file.status || 200;
  const headers = {
    ...(file.headers || {}),
    ...safeFileHeaders(verdict.contentType, { filename: file.filename, cacheControl: file.cacheControl }),
  };
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader('Content-Length', String(file.buffer.length || 0));
  if (file.headOnly) res.end();
  else res.end(file.buffer);
  return true;
}

module.exports = { ALLOWED_TYPES, sniffFamily, vetMedia, safeFileHeaders, refuseUnsafeFile, sendSafeFile };
