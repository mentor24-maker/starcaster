'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Putting labels on the Messaging and Campaigns boxes (SC-1176) must not change
 * what a form sends. Each `name` below is a field the save scripts read. The
 * list was taken from the pages as they were on `main` before the labels
 * went on; a box that loses or renames its `name` stops being saved.
 */
const PINNED_FIELDS = 
{
  "messagingCreateContentForm": [
    "author",
    "content",
    "format",
    "hashtags",
    "image_asset_id",
    "pdf_file",
    "primary",
    "prompt_id",
    "saved_body_prompt_id",
    "saved_prompt_id",
    "subject",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "topic",
    "url"
  ],
  "messagingContentTypeForm": [
    "content_type_name",
    "enabled",
    "family",
    "id"
  ],
  "messagingArticlesForm": [
    "author",
    "content",
    "feedback",
    "platform",
    "publish_date",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingArticlesEditForm": [
    "author",
    "content",
    "feedback",
    "id",
    "platform",
    "publish_date",
    "quality_score",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingTweetsForm": [
    "content",
    "feedback",
    "hashtags",
    "image_asset_id",
    "prompt_id",
    "saved_prompt_id",
    "topic",
    "url"
  ],
  "messagingTweetsEditForm": [
    "content",
    "feedback",
    "hashtags",
    "id",
    "image_asset_id",
    "quality_score",
    "topic",
    "url"
  ],
  "messagingPostsForm": [
    "feedback",
    "hashtags",
    "image_asset_id",
    "post",
    "prompt_id",
    "saved_prompt_id",
    "tagged_contact_id",
    "topic",
    "url"
  ],
  "messagingPostsEditForm": [
    "feedback",
    "hashtags",
    "id",
    "image_asset_id",
    "post",
    "quality_score",
    "tagged_contact_id",
    "topic",
    "url"
  ],
  "messagingPitchesCreatorForm": [
    "pitch",
    "prompt_id",
    "saved_prompt_id",
    "topic"
  ],
  "messagingPitchEditForm": [
    "id",
    "pitch",
    "quality_score",
    "topic"
  ],
  "messagingPitchesBulkEditForm": [
    "topic"
  ],
  "messagingHashtagsForm": [
    "campaign_id",
    "hashtags"
  ],
  "messagingHeadlinesCreatorForm": [
    "headline",
    "prompt_id",
    "saved_prompt_id",
    "topic"
  ],
  "messagingHeadlineEditForm": [
    "headline",
    "id",
    "quality_score",
    "topic"
  ],
  "messagingHeadlinesBulkEditForm": [
    "topic"
  ],
  "messagingTopicForm": [
    "topic"
  ],
  "messagingTopicEditForm": [
    "id",
    "topic"
  ],
  "messagingTagForm": [
    "importance",
    "tag",
    "topic"
  ],
  "messagingTagsBulkEditForm": [
    "importance",
    "topic"
  ],
  "messagingTagEditForm": [
    "id",
    "importance",
    "tag",
    "topic"
  ],
  "messagingSubheadingsCreatorForm": [
    "prompt_id",
    "saved_prompt_id",
    "subheading",
    "topic"
  ],
  "messagingSubheadingEditForm": [
    "id",
    "quality_score",
    "subheading",
    "topic"
  ],
  "messagingSubheadingsBulkEditForm": [
    "topic"
  ],
  "messagingTaglinesCreatorForm": [
    "prompt_id",
    "saved_prompt_id",
    "tagline",
    "topic"
  ],
  "messagingTaglineEditForm": [
    "id",
    "quality_score",
    "tagline",
    "topic"
  ],
  "messagingTaglinesBulkEditForm": [
    "topic"
  ],
  "messagingReportsForm": [
    "author",
    "content",
    "feedback",
    "pdf_file",
    "platform",
    "publish_date",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingReportsEditForm": [
    "author",
    "content",
    "feedback",
    "id",
    "pdf_file",
    "platform",
    "publish_date",
    "quality_score",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingWhitePapersForm": [
    "author",
    "content",
    "feedback",
    "pdf_file",
    "platform",
    "publish_date",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingWhitePapersEditForm": [
    "author",
    "content",
    "feedback",
    "id",
    "pdf_file",
    "platform",
    "publish_date",
    "quality_score",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingEbooksForm": [
    "author",
    "content",
    "feedback",
    "pdf_file",
    "platform",
    "publish_date",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingEbooksEditForm": [
    "author",
    "content",
    "feedback",
    "id",
    "pdf_file",
    "platform",
    "publish_date",
    "quality_score",
    "subtitle",
    "thumbnail_asset_id",
    "title",
    "url"
  ],
  "messagingFormatImportForm": [],
  "campaignForm": [
    "articleId",
    "blurbId",
    "campaignId",
    "channelId",
    "commentId",
    "ctaId",
    "descriptionId",
    "ebookId",
    "emailId",
    "emailTemplateId",
    "hashtagsText",
    "headlineId",
    "landingPageId",
    "leadMagnetId",
    "name",
    "pitchId",
    "postId",
    "primaryImageId",
    "primaryVideoId",
    "reportId",
    "segmentId",
    "status",
    "subheadingId",
    "subjectLineId",
    "taglineId",
    "themeId",
    "topicId",
    "transcriptId",
    "tweetId",
    "whitePaperId"
  ]
};

function fieldsByForm(src) {
  const out = {};
  const re = /<form\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g;
  let m;
  while ((m = re.exec(src))) {
    out[m[1]] = [...m[2].matchAll(/<(?:input|select|textarea)\b[^>]*\bname="([^"]+)"/g)].map((x) => x[1]);
    out[m[1]] = [...new Set(out[m[1]])].sort();
  }
  return out;
}

const pages = ['messaging', 'campaigns'].map((f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'pages', `${f}.html`), 'utf8'));

test('every Messaging and Campaigns form still sends the same fields', () => {
  const now = Object.assign({}, ...pages.map(fieldsByForm));
  assert.deepEqual(now, PINNED_FIELDS);
});

test('the Campaign form has one Lead Magnet box, the one the script saves', () => {
  const campaigns = pages[1];
  assert.equal((campaigns.match(/\sid="campaignLeadMagnetSelect"/g) || []).length, 1);
  assert.match(campaigns, /<select\b[^>]*id="campaignLeadMagnetSelect"[^>]*campaign-combobox-native/);
});

test('no Messaging or Campaigns box is named only by placeholder text', () => {
  for (const src of pages) {
    const re = /<(input|select|textarea)\b((?:[^>"'{]|"[^"]*"|'[^']*')*)>/gi;
    let m;
    while ((m = re.exec(src))) {
      const a = m[2];
      if (/\btype=["'](hidden|submit|button|checkbox|radio)/i.test(a)) continue;
      if (/\baria-label(ledby)?=/.test(a)) continue;
      const id = (/\bid="([^"]+)"/.exec(a) || [])[1];
      const before = src.slice(0, m.index);
      const inLabel = before.lastIndexOf('<label') > before.lastIndexOf('</label>');
      const forLabel = id && new RegExp(`<label[^>]*\\bfor="${id}"`).test(src);
      assert.ok(inLabel || forLabel, `${m[1]} ${id || a.slice(0, 40)} has no label`);
    }
  }
});

const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');

test('a hidden Saved Prompt select hides its label too', () => {
  const js = readSrc('public/js/messaging.js');
  const fn = js.slice(js.indexOf('function renderCreateContentSavedPromptOptions'));
  const body = fn.slice(0, fn.indexOf('function renderHeadlinesCreatorSavedPromptOptions'));
  assert.match(body, /select\.closest\('label'\)/);
  assert.match(body, /wrappingLabel\.classList\.toggle\('hidden', !enabled\)/);
});

test('a tick box inside a label showing its name keeps that name', () => {
  const js = readSrc('public/js/messaging.js');
  for (const cls of ['messaging-tweet-edit-assoc-row', 'messaging-topics-suggestion-list']) {
    const at = js.indexOf(cls);
    assert.ok(at > 0, cls);
    const chunk = js.slice(at, at + 700);
    assert.ok(!/Select this row/.test(chunk), `${cls}: tick box lost its label name`);
  }
});

test('the Posts creator names its generated tick boxes and score lists', () => {
  const js = readSrc('public/js/messagingPostsEditor.js');
  assert.match(js, /checkbox\.setAttribute\('aria-label', `Select option/);
  assert.match(js, /select\.setAttribute\('aria-label', `Score for option/);
});

test('Create Content labels carry no colon, written by page or script', () => {
  const html = readSrc('src/pages/messaging.html');
  const js = readSrc('public/js/messaging.js');
  assert.ok(!/<strong id="messagingCreateContent(Primary|Body|Thumbnail)Label">/.test(html));
  assert.ok(!/(primaryLabel|bodyLabel|thumbnailLabel)\.textContent = [^;]*:`?'?;/.test(js));
});

test('the Tweet creator goes to one column on a phone', () => {
  const css = readSrc('src/css/_forms.css');
  assert.match(css, /#messagingTweetsWorkspace\.messaging-create-content-layout \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /max-width: 720px\)\s*\{[\s\S]*?body\.alphire-admin #messagingTweetsWorkspace \.standard-form-grid \{ grid-template-columns: minmax\(0, 1fr\)/);
});

test('the shared creator shows a visible label on its Saved Prompt and Set Quality boxes', () => {
  const js = readSrc('public/js/messaging.js');
  assert.match(js, /<label class="field-labelled"><span class="field-labelled-text">Saved Prompt \(Optional\)<\/span><select id="\$\{ids\.creatorSavedPromptId\}"/);
  assert.match(js, /<label class="field-labelled"><span class="field-labelled-text">Set Quality<\/span><select id="\$\{ids\.creatorBulkQualityId\}"/);
  assert.ok(!/<select id="\$\{ids\.creator(SavedPrompt|BulkQuality)Id\}"[^>]*aria-label/.test(js));
});

test('the Topics filter row labels both boxes and keeps its four controls on one row (Alphire UX 8.10)', () => {
  const html = readSrc('src/pages/messaging.html');
  const css = readSrc('src/css/_forms.css');
  assert.match(html, /<label class="field-labelled messaging-topics-filter-field"><span class="field-labelled-text">Filter by Format<\/span><select id="messagingTopicsFormatFilter"/);
  assert.match(html, /<label class="field-labelled messaging-topics-filter-field"><span class="field-labelled-text">Filter Topic<\/span>/);
  assert.match(css, /\.messaging-topics-ai-toolbar \{[^}]*flex-wrap: nowrap/);
  assert.match(css, /\.messaging-topics-filter-field \{ flex: 1 1 0; min-width: 0/);
  assert.ok(!/messaging-topics-ai-toolbar"[^>]*style=/.test(html));
});

test('Create Content captions take the same size and weight as its other labels', () => {
  const css = readSrc('src/css/_forms.css');
  assert.match(css, /#messagingCreateContentForm \.field-labelled-text \{ font-size: inherit; font-weight: inherit; \}/);
});

test('every Create Campaign content row label reads the same size and weight as the form\'s other labels', () => {
  const css = readSrc('src/css/legacy.css');
  assert.match(css, /\.standard-form-grid > label,\s*\.campaign-content-row > label \{[^}]*font-size: 0\.95rem;\s*font-weight: 600;/);
});
