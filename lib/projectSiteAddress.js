'use strict';

/**
 * The <name>.starcaster.pro address a new project is given (SC-1097).
 *
 * One wildcard entry on Vercel (SC-1095) puts every name under starcaster.pro
 * in front of the platform, so the only thing that decides which site a name
 * shows is the project's Custom Domain value. That makes two rules matter:
 * the name must come from the project NAME ("Press Play" -> pressplay, not
 * the slug press-play), and a project must never be able to take a name that
 * already means something else — app.starcaster.pro is the admin app, and a
 * client site sitting on it would replace the admin app.
 */

const { slugify } = require('./slugify');

const PLATFORM_DOMAIN = 'starcaster.pro';

// Names that already mean something on starcaster.pro. `app`, `www` and `send`
// are named in SC-1097. The rest are the names that have their own record in
// the zone, read with `vercel dns ls starcaster.pro --scope dane-of-earth`
// on 2026-12-19: `send` (Amazon SES MX + SPF), `resend` (the parent of
// `resend._domainkey`, Resend's DKIM key) and the underscore names
// `_dmarc` / `_vercel`, which a project name can never produce because only
// letters and digits survive. `api`, `admin`, `mail` and `mx` are held back
// so a later feature can use them without evicting a client.
const RESERVED_NAMES = {
  app: "the StarCaster admin app's address",
  www: "the StarCaster company site's address",
  send: "used for StarCaster's outgoing email",
  resend: "used for StarCaster's outgoing email",
  api: 'kept for StarCaster',
  admin: 'kept for StarCaster',
  mail: "kept for StarCaster's email",
  mx: "kept for StarCaster's email",
};

// A DNS label is at most 63 characters.
const MAX_LABEL = 63;

/** "Press Play" -> "pressplay". Same accent folding as every other address. */
function nameToLabel(name) {
  return slugify(name).replace(/-/g, '').slice(0, MAX_LABEL - 4);
}

function isReservedName(label) {
  return Object.prototype.hasOwnProperty.call(RESERVED_NAMES, String(label || '').toLowerCase());
}

/**
 * Why a domain may not be a project's site, or '' when it may.
 * Covers only reserved names under the platform domain.
 */
function reservedDomainReason(domainInput) {
  const domain = String(domainInput || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/:.*$/, '');
  if (!domain) return '';
  // The bare platform domain (and www) is NOT refused: the company site is
  // itself the "Starcaster" project, found through its Domain value
  // (lib/publicSiteHosts.js), so that project must be able to hold it.
  if (!domain.endsWith(`.${PLATFORM_DOMAIN}`)) return '';
  const labels = domain.slice(0, -(PLATFORM_DOMAIN.length + 1)).split('.');
  const first = labels[labels.length - 1];
  if (!isReservedName(first)) return '';
  return `${first}.${PLATFORM_DOMAIN} is ${RESERVED_NAMES[first]} and cannot be a project's site`;
}

/**
 * The first free address for a project name.
 *   isTaken(domain) -> boolean, whether another project holds it.
 * Reserved or held names get -2, -3 ...; a name with no letters or digits
 * falls back to project-<short id>.
 */
function chooseSiteAddress(name, projectId, isTaken) {
  const taken = typeof isTaken === 'function' ? isTaken : () => false;
  let base = nameToLabel(name);
  if (!base) base = `project-${String(projectId || '').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-8) || 'new'}`;
  for (let n = 1; n < 1000; n += 1) {
    const label = n === 1 ? base : `${base}-${n}`;
    const domain = `${label}.${PLATFORM_DOMAIN}`;
    if (!isReservedName(label) && !taken(domain)) return domain;
  }
  return '';
}

module.exports = { PLATFORM_DOMAIN, RESERVED_NAMES, nameToLabel, isReservedName, reservedDomainReason, chooseSiteAddress };
