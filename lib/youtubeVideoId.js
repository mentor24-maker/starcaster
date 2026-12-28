'use strict';

/**
 * The one server-side definition of "which YouTube video is this link?"
 * (SC-1185). Before it, lib/acquire/YoutubeVideosStore.js, routes/acquire.js and
 * lib/acquire/YoutubeCommentsStore.js each carried their own copy, and none of
 * them read a /shorts/ link, so a Short and its watch link were two videos.
 *
 * Reads: a bare 11-character id, youtu.be/ID, youtube.com/watch?v=ID (any
 * extra &t= or &list=), m. and music. hosts, and /embed/, /shorts/, /live/ and
 * /v/ paths. Anything else is '' — never a guess.
 */

const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be']);
const PATH_MARKERS = ['embed', 'shorts', 'live', 'v'];

function extractYoutubeVideoId(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (ID.test(raw)) return raw;
  let url;
  try {
    url = new URL(raw);
  } catch (_) {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (!HOSTS.has(host)) return '';
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'youtu.be') return ID.test(parts[0] || '') ? parts[0] : '';
  const queryId = String(url.searchParams.get('v') || '').trim();
  if (ID.test(queryId)) return queryId;
  const at = parts.findIndex((part) => PATH_MARKERS.includes(part));
  if (at >= 0 && ID.test(parts[at + 1] || '')) return parts[at + 1];
  return '';
}

/** The address one video is stored under, whichever way it was linked. '' when it is not a video link. */
function canonicalWatchUrl(value) {
  const id = extractYoutubeVideoId(value);
  return id ? `https://www.youtube.com/watch?v=${id}` : '';
}

module.exports = { extractYoutubeVideoId, canonicalWatchUrl };
