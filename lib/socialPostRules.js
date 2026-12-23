'use strict';

/**
 * The rules for a social post, in ONE place: the Social posts screen's save
 * (routes/engage.js) and Phoebe's door (routes/phoebeDoor.js) both call these,
 * so the two can never give different answers (SC-1009).
 */

// Channels StarCaster's sender can actually send to.
const PUBLISH_NOW_CHANNELS = ['x', 'telegram', 'bluesky', 'facebook', 'facebook_personal', 'threads', 'instagram', 'buffer'];

// facebook_personal needs an OpenClaw profile chosen on the screen, so the door leaves it out.
const DOOR_CHANNELS = ['x', 'facebook', 'instagram', 'threads', 'bluesky', 'telegram', 'buffer', 'linkedin', 'youtube'];

// StarCaster cannot send to these. The door saves them as drafts only and
// refuses a time on them: Dane copies the text across and posts by hand (SC-1146).
const DRAFT_ONLY_CHANNELS = ['linkedin', 'youtube'];
const isDraftOnlyChannel = (channel) => DRAFT_ONLY_CHANNELS.includes(channel);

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
  youtube: 5000, // a video description
};

const CHANNEL_NAMES = {
  x: 'X', facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads',
  bluesky: 'Bluesky', telegram: 'Telegram', buffer: 'Buffer', linkedin: 'LinkedIn', youtube: 'YouTube',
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
    const byHand = DRAFT_ONLY_CHANNELS.filter((c) => allowed.includes(c));
  const sendable = allowed.filter((c) => !byHand.includes(c)).map(channelName);
  const sendList = `${sendable.slice(0, -1).join(', ')} and ${sendable[sendable.length - 1]}`;
  const handNote = byHand.length ? ` and can save ${byHand.map(channelName).join(' and ')} as drafts to post by hand` : '';
  if (!channel) return `Say which channel the post is for. StarCaster can send ${sendList}${handNote}.`;
  return `StarCaster cannot send ${channelName(channel)} posts; it can send ${sendList}${handNote}.`;
}

module.exports = { channelName, PUBLISH_NOW_CHANNELS, DOOR_CHANNELS, DRAFT_ONLY_CHANNELS, isDraftOnlyChannel, MAX_LENGTHS, postTextProblem, unsendableChannelProblem };
