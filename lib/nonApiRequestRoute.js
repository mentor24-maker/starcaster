'use strict';

const { isCrawlFilePath } = require('./publicSiteCrawlFiles');

/**
 * Which handler a NON-/api request goes to in server.js: the page handler
 * (routes/index.js → routes/publicSitePages.js) or the static-file server
 * over public/.
 *
 * server.js is not only the laptop dev server. Vercel's build reports
 * "Using server.js as the root entrypoint" for this project, and production
 * answers through it: middleware.mjs and the `routes` list in vercel.json are
 * not what decides a live request. So this rule is the one a client's custom
 * domain actually meets.
 *
 * SC-946: the rule sent every address with a file extension to the static
 * server. robots.txt and sitemap.xml are not files in public/, they are built
 * per site by the page handler (SC-936, lib/publicSiteCrawlFiles.js), so on
 * every client domain they answered the static server's bare "Not found".
 * The two crawl files now go to the page handler like a page does.
 *
 * @param {string} host      normalized request host (getClientHost)
 * @param {string} pathname  normalized path, no query string
 * @param {(host: string) => boolean} isSystemHost
 * @returns {'page' | 'static'}
 */
function nonApiRequestRoute(host, pathname, isSystemHost) {
  if (isSystemHost(host)) return 'static';
  const p = String(pathname || '/');
  if (!/\.[a-z0-9]+$/i.test(p)) return 'page';
  return isCrawlFilePath(p) ? 'page' : 'static';
}

module.exports = { nonApiRequestRoute };
