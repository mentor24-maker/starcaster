'use strict';

/**
 * The rules for creating a campaign, in ONE place: the Campaigns screen's save
 * (routes/contacts.js, POST /api/campaigns) and Phoebe's door
 * (routes/phoebeDoor.js) both use CAMPAIGN_CREATE_SCHEMA, so they can never
 * give different answers (SC-1010).
 */

const CAMPAIGN_CREATE_SCHEMA = {
  name:      { type: 'string', required: true, minLength: 1, maxLength: 200 },
  subject:   { type: 'string', required: true, minLength: 1, maxLength: 500 },
  content:   { type: 'string', required: true, minLength: 1 },
  segmentId: { type: 'string', required: false, default: '' },
  status:    { type: 'string', required: false, maxLength: 100, default: 'pending' },
};

/**
 * What the Campaigns screen saves for a social campaign with nothing chosen
 * yet (public/js/campaigns.js): the subject falls back to the name, and the
 * content is the `campaign-v1` JSON the screen reads back. Status `draft` is one
 * of the screen's own statuses; nothing here carries a segment, so the email
 * Send has nobody to send to.
 */
function socialCampaignInput(name, description) {
  const clean = String(name || '').trim();
  const note = String(description || '').trim();
  return {
    name: clean,
    subject: clean,
    content: JSON.stringify({ builder: 'campaign-v1', status: 'draft', statusLabel: 'Draft', ...(note ? { description: note } : {}) }),
    status: 'draft',
  };
}

module.exports = { CAMPAIGN_CREATE_SCHEMA, socialCampaignInput };
