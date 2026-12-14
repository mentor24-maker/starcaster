'use strict';

/**
 * The rules for a social post, in ONE place: the Social posts screen's save
 * (routes/engage.js) and Phoebe's door (routes/phoebeDoor.js) both call these,
 * so the two can never give different answers (SC-1009).
 */

// Channels StarCaster's sender can actually send to.
const PUBLISH_NOW_CHANNELS = ['x', 'telegram', 'bluesky', 'facebook', 'facebook_personal', 'threads', 'instagram', 'buffer'];

// facebook_personal needs an OpenClaw profile chosen on the screen, so the door leaves it out.
const DOOR_CHANNELS = ['x', 'facebook', 'instagram', 'threads', 'bluesky', 'telegram', 'buffer'];

const MAX_LENGTHS = {
  x: 280,
  facebook: 63206,
  facebook_personal: 63206,
  instagram: 2200,
  linkedin: 3000,
  threads: 500,
  bluesky: 300,
  pinterest: 500,
  reddit: 40000,
  telegram: 4096,
  buffer: 5000,
};

const CHANNEL_NAMES = {
  x: 'X', facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads',
  bluesky: 'Bluesky', telegram: 'Telegram', buffer: 'Buffer', linkedin: 'LinkedIn',
};

const channelName = (c) => CHANNEL_NAMES[c] || String(c || '').toUpperCase();

/** Returns the screen's own message for a bad post, or '' when it is fine. */
function postTextProblem(channel, text) {
  const maxLen = Number(MAX_LENGTHS[channel] || 5000);
  if (!text) return 'Post text is required';
  if (text.length > maxLen) return `${String(channel).toUpperCase()} posts must be ${maxLen} characters or fewer`;
  return '';
}

/** Returns a plain sentence when StarCaster cannot send to this channel, or ''. */
function unsendableChannelProblem(channel, allowed = DOOR_CHANNELS) {
  if (allowed.includes(channel)) return '';
  const names = allowed.map(channelName);
  const list = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (!channel) return `Say which channel the post is for. StarCaster can send ${list}.`;
  return `StarCaster cannot send ${channelName(channel)} posts; it can send ${list}.`;
}

module.exports = { PUBLISH_NOW_CHANNELS, DOOR_CHANNELS, MAX_LENGTHS, postTextProblem, unsendableChannelProblem };
