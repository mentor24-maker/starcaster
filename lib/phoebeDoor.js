'use strict';

/**
 * Phoebe's door into StarCaster (SC-1007): ONE list of what she may do.
 *
 * Every ability is a row here. A row is OFF until Dane names its id in the
 * Doppler variable PHOEBE_DOOR_ALLOWED (comma-separated; empty or unset = all
 * off). Adding an ability later is one more row plus its handler in
 * routes/phoebeDoor.js, never a new exemption or a new key.
 */

const PREFIX = '/api/phoebe/';

const ABILITIES = [
  {
    id: 'projects.read',
    says: 'Read the list of projects: each one\'s id, name and domain',
    method: 'GET',
    pattern: /^\/api\/phoebe\/projects$/,
  },
  {
    id: 'project.domain.set',
    says: 'Set one project\'s domain, through the same save the Projects screen uses',
    method: 'POST',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/domain$/,
  },
  {
    id: 'project.channels.read',
    says: 'Read which channels a project has connected, and the state of each (never a token)',
    method: 'GET',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/channels$/,
  },
  {
    id: 'project.posts.read',
    says: 'Read a project\'s social posts: channel, text, when, and whether each was sent or failed and why',
    method: 'GET',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/posts$/,
  },
  {
    id: 'project.campaigns.read',
    says: 'Read a project\'s campaigns: name, status, how many posts are scheduled, sent or failed, and when the next one fires',
    method: 'GET',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/campaigns$/,
  },
  {
    id: 'project.post.add',
    says: 'Add one social post to a project as a DRAFT (it never fires; Dane sees and can delete it on the Social posts screen). LinkedIn and YouTube are draft-only: no time can be set, Dane posts them by hand. A YouTube post must also send "video": the name or id of a video the project already holds (Phoebe never uploads one)',
    method: 'POST',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/posts$/,
  },
  {
    id: 'project.campaign.create',
    says: 'Create a campaign in a project as a DRAFT with no segment (it sends nothing; Dane renames or deletes it on the Campaigns screen)',
    method: 'POST',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/campaigns$/,
  },
  {
    id: 'project.campaign.posts.add',
    says: 'Put a project\'s DRAFT posts into one of its campaigns (a scheduled or sent post is left alone; nothing fires)',
    method: 'POST',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/campaigns\/([^/]+)\/posts$/,
  },
  {
    id: 'project.campaign.schedule',
    says: 'Give a campaign\'s posts their times in the project\'s own timezone, which makes StarCaster\'s sender fire them then; or take a time away so a post goes back to a draft',
    method: 'POST',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/campaigns\/([^/]+)\/schedule$/,
  },
  {
    id: 'project.activity.add',
    says: 'Add a batch of captured items (videos watched, sites visited, bookmarks, subscriptions) to a project\'s activity list; an address already there is updated, never duplicated',
    method: 'POST',
    pattern: /^\/api\/phoebe\/projects\/([^/]+)\/activity$/,
  },
];

/** The ability ids Dane has turned on. */
function allowedAbilities(env = process.env) {
  return new Set(
    String(env.PHOEBE_DOOR_ALLOWED || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** Which listed ability a call is, or null. `params[0]` is the project id when there is one. */
function matchAbility(method, pathname) {
  const m = String(method || '').toUpperCase();
  const clean = String(pathname || '').replace(/\/+$/, '');
  for (const ability of ABILITIES) {
    if (ability.method !== m) continue;
    const hit = ability.pattern.exec(clean);
    if (hit) {
      let params;
      try { params = hit.slice(1).map(decodeURIComponent); } catch { return null; }
      return { ability, params };
    }
  }
  return null;
}

module.exports = { PREFIX, ABILITIES, allowedAbilities, matchAbility };
