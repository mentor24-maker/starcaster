'use strict';

/**
 * A fake YouTube for tests: plays Google's token endpoint and YouTube's
 * resumable-upload protocol (308 + Range, 200 with the video), so the real
 * client's own reading of those answers is what is tested. Copied from
 * studioUpload.test.js (SC-1000). Nothing touches the network.
 */

const assert = require('node:assert/strict');

function headers(map = {}) {
  const lower = Object.fromEntries(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name) => (name.toLowerCase() in lower ? lower[name.toLowerCase()] : null) };
}

function reply(status, body = {}, extra = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: headers(extra), text: async () => raw };
}

/**
 * A fake YouTube. `keepShort` makes it keep fewer bytes than a piece carried
 * (YouTube may), `dropAfterPieces` makes the network fail after that many
 * pieces, `failToken` / `quota` / `refuseInsert` make it say no.
 */
function fakeYoutube({ channel = 'Dane of Earth' } = {}) {
  const yt = {
    channel,
    sessions: new Map(),
    videos: new Map(),
    received: Buffer.alloc(0),
    starts: 0,
    pieces: [],
    queries: 0,
    channelReads: 0,
    noRange: false,
    keepShort: 0,
    dropAfterPieces: Infinity,
    failToken: false,
    quota: false,
    refuseInsert: '',
    videoReadMisses: 0,
    uploadStatus: 'uploaded',
    metadata: null,
  };
  yt.fetch = async (url, options = {}) => {
    const method = options.method || 'GET';
    const h = Object.fromEntries(Object.entries(options.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      if (yt.failToken) return reply(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
      return reply(200, { access_token: 'tok' });
    }
    if (url.includes('/channels?')) { yt.channelReads += 1; return reply(200, { items: [{ snippet: { title: yt.channel } }] }); }
    if (url.includes('/upload/youtube/v3/videos?uploadType=resumable')) {
      // The channel's daily cap, as YouTube really sends it: a 400, not a 403
      // (videos.insert error table: badRequest (400) uploadLimitExceeded).
      if (yt.quota) return reply(400, { error: { message: 'The user has exceeded the number of videos they may upload.', errors: [{ reason: 'uploadLimitExceeded' }] } });
      if (yt.refuseInsert) return reply(400, { error: { message: yt.refuseInsert, errors: [{ reason: 'invalidTitle' }] } });
      yt.starts += 1;
      yt.metadata = JSON.parse(options.body);
      const sessionUrl = `https://upload.example/session/${yt.starts}`;
      yt.sessions.set(sessionUrl, { total: Number(h['x-upload-content-length']), have: Buffer.alloc(0), video: null });
      return reply(200, {}, { Location: sessionUrl });
    }
    if (url.startsWith('https://upload.example/session/')) {
      const s = yt.sessions.get(url);
      if (!s) return reply(404, { error: { message: 'session not found' } });
      const range = String(h['content-range']);
      const status = () => (s.have.length && !yt.noRange ? reply(308, '', { Range: `bytes=0-${s.have.length - 1}` }) : reply(308, ''));
      if (range.startsWith('bytes */')) {
        yt.queries += 1;
        return s.video ? reply(200, s.video) : status();
      }
      if (yt.pieces.length >= yt.dropAfterPieces) throw new Error('socket hang up');
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(range);
      const start = Number(m[1]);
      if (yt.noRange) { yt.pieces.push({ start, length: Buffer.from(options.body).length }); return status(); }
      assert.equal(start, s.have.length, 'a piece must start at the byte YouTube has');
      let body = Buffer.from(options.body);
      if (yt.keepShort && start + body.length < s.total) body = body.subarray(0, body.length - yt.keepShort);
      yt.pieces.push({ start, length: Buffer.from(options.body).length });
      s.have = Buffer.concat([s.have, body]);
      if (s.have.length >= s.total) {
        const id = `vid${yt.videos.size + 1}`;
        s.video = { id, status: { privacyStatus: 'private', uploadStatus: 'uploaded' } };
        yt.videos.set(id, { bytes: s.have });
        yt.received = s.have;
        return reply(200, s.video);
      }
      return status();
    }
    if (url.includes('/youtube/v3/videos?part=status')) {
      const id = decodeURIComponent(/id=([^&]+)/.exec(url)[1]);
      if (yt.videoReadMisses > 0) { yt.videoReadMisses -= 1; return reply(200, { items: [] }); }
      if (!yt.videos.has(id)) return reply(200, { items: [] });
      return reply(200, { items: [{ id, status: { privacyStatus: 'private', uploadStatus: yt.uploadStatus, rejectionReason: yt.uploadStatus === 'rejected' ? 'duplicate' : undefined } }] });
    }
    throw new Error(`fake YouTube was asked something it does not know: ${method} ${url}`);
  };
  return yt;
}

module.exports = { fakeYoutube };
