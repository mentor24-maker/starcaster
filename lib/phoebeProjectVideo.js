'use strict';

/**
 * The project's own video for a YouTube post (SC-1146), kept out of
 * routes/phoebeDoor.js so that file stays under its 400-line cap. Phoebe names
 * a video the project already holds, by name (any case) or id; she never
 * uploads one. `store` is the assets store, passed in so tests can swap it.
 */
async function findProjectVideo(store, scope, ref) {
  const bad = (status, message, code) => ({ ok: false, status, message, code });
  const want = String(ref ?? '').trim();
  if (!want) return bad(400, 'A YouTube post needs a video the project already holds: send "video" with its name or id', 'VIDEO_REQUIRED');
  const res = await store.listAssets(scope);
  if (!res.ok) return bad(502, 'The project\'s videos could not be read right now, so nothing was saved', 'VIDEOS_UNREADABLE');
  const videos = (Array.isArray(res.data) ? res.data : []).map((r) => (store.rowToAsset ? store.rowToAsset(r) : r))
    .filter((a) => a && String(a.assetType || '').toLowerCase() === 'video' && a.location);
  const byId = videos.filter((a) => String(a.id) === want);
  const hits = byId.length ? byId : videos.filter((a) => String(a.assetName || '').trim().toLowerCase() === want.toLowerCase());
  if (!hits.length) return bad(404, `This project holds no video named or numbered "${want}"`, 'NO_SUCH_VIDEO');
  if (hits.length > 1) return bad(409, `More than one video is named "${want}": send its id (${hits.map((a) => a.id).join(', ')})`, 'VIDEO_AMBIGUOUS');
  return { ok: true, video: hits[0] };
}

module.exports = { findProjectVideo };
