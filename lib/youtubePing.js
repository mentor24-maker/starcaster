'use strict';

/**
 * The request Observe's "check YouTube" button sends.
 *
 * It must be a cheap call. YouTube's search costs 100 units of the day's
 * 10,000, whatever maxResults says; videos.list by id costs 1. The same key
 * feeds YouTube research, comment reading and outreach, so a check that spends
 * 100 can use up the day for all of them.
 */

const PING_VIDEO_ID = 'dQw4w9WgXcQ';

function buildYoutubePingUrl(apiKey) {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'id');
  url.searchParams.set('id', PING_VIDEO_ID);
  url.searchParams.set('key', apiKey);
  return url.toString();
}

module.exports = { buildYoutubePingUrl, PING_VIDEO_ID };
