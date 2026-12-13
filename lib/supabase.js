
'use strict';

/**
 * lib/supabase.js
 * Shared Supabase client. Single source of truth for all database access.
 *
 * USAGE:
 *   const { sbQuery, tableConfig, isConfigured } = require('./supabase');
 *
 *   const result = await sbQuery({
 *     method : 'POST',              // GET | POST | PATCH | DELETE  (default: GET)
 *     table  : 'promo_leads',       // table name
 *     query  : 'select=*&limit=50', // querystring (no leading ?)
 *     body   : { email: '...' },    // request body (objects/arrays auto-serialised)
 *     headers: { Prefer: '...' },   // extra headers merged on top of auth headers
 *     schema : 'public'             // Supabase schema (default: public)
 *   });
 *
 *   // result shape: { ok, status, data, error?, raw? }
 *
 * TABLE NAMES:
 *   tableConfig() returns all table names resolved from env vars > settings > defaults.
 *   Add new table names here as the platform grows.
 */

const { getProviderValues } = require('./apiSettings');

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function env(name, fallback = '') {
  // Route known config keys through lib/config.js (single source of truth).
  // Fall back to process.env directly for anything not in the schema.
  const config = require('./config');
  const ENV_TO_KEY = {
    'SUPABASE_URL':         'supabaseUrl',
    'SUPABASE_SERVICE_KEY': 'supabaseKey',
  };
  const schemaKey = ENV_TO_KEY[name];
  const value = schemaKey ? config.get(schemaKey) : process.env[name];
  return String(value || fallback).trim();
}

function isPlaceholder(value) {
  const text = String(value || '').trim();
  return (
    !text ||
    text.includes('<') ||
    text.includes('>') ||
    text.includes('your_real_project_ref') ||
    text.includes('service_role_key')
  );
}

// ---------------------------------------------------------------------------
// Credential resolution
// Env vars take priority over values saved in Settings > APIs > Supabase.
// This lets Vercel env vars override the UI-stored config in production.
// ---------------------------------------------------------------------------

function credentials() {
  const saved = getProviderValues('supabase');

  const envUrl = env('SUPABASE_URL');
  const envKeyPrimary = env('SUPABASE_SERVICE_KEY');
  const envKeyAlt = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  const url = !isPlaceholder(envUrl)
    ? envUrl
    : String(saved.url || '').trim();

  const candidateKey = envKeyPrimary || envKeyAlt;
  const key = !isPlaceholder(candidateKey)
    ? candidateKey
    : String(saved.service_role_key || '').trim();

  return { url, key };
}

// ---------------------------------------------------------------------------
// Table name resolution
// Each table name checks: env var > Settings UI value > hard-coded default.
// Add new tables here as modules are built.
// ---------------------------------------------------------------------------

function tableConfig() {
  const saved = getProviderValues('supabase');

  function resolve(envVar, settingsKey, defaultName) {
    const fromEnv      = env(envVar);
    const fromSettings = String(saved[settingsKey] || '').trim();
    return (!isPlaceholder(fromEnv) ? fromEnv : '') || fromSettings || defaultName;
  }

  return {
    assets              : resolve('SUPABASE_ASSETS_TABLE',              'assets_table',               'assets'),
    assetAssociations   : resolve('SUPABASE_ASSET_ASSOCIATIONS_TABLE',  'asset_associations_table',  'asset_associations'),
    objectAssociations  : resolve('SUPABASE_OBJECT_ASSOCIATIONS_TABLE', 'object_associations_table', 'object_associations'),
    assetCategories     : resolve('SUPABASE_ASSET_CATEGORIES_TABLE',    'asset_categories_table',     'asset_categories'),
    assetTags           : resolve('SUPABASE_ASSET_TAGS_TABLE',          'asset_tags_table',           'asset_tags'),
    channels            : resolve('SUPABASE_CHANNELS_TABLE',            'channels_table',             'channels'),
    promoLeads          : resolve('SUPABASE_PROMO_LEADS_TABLE',         'promo_leads_table',          'promo_leads'),
    promoLeadFields     : resolve('SUPABASE_PROMO_LEAD_FIELDS_TABLE',   'promo_lead_fields_table',    'promo_lead_field_configs'),
    acquireYoutubeDetails : resolve('SUPABASE_ACQUIRE_YOUTUBE_DETAILS_TABLE', 'acquire_youtube_details_table', 'acquire_youtube_details'),
    acquireYoutubeTopics: resolve('SUPABASE_ACQUIRE_YOUTUBE_TOPICS_TABLE', 'acquire_youtube_topics_table', 'acquire_youtube_topics'),
    acquireYoutubeComments: resolve('SUPABASE_ACQUIRE_YOUTUBE_COMMENTS_TABLE', 'acquire_youtube_comments_table', 'acquire_youtube_comments'),
    acquireYoutubeVideos: resolve('SUPABASE_ACQUIRE_YOUTUBE_VIDEOS_TABLE', 'acquire_youtube_videos_table', 'acquire_youtube_videos'),
    engageYoutubeCommentAgents: resolve('SUPABASE_ENGAGE_YOUTUBE_COMMENT_AGENTS_TABLE', 'engage_youtube_comment_agents_table', 'engage_youtube_comment_agents'),
    trainingTaxonomy    : resolve('SUPABASE_TRAINING_TAXONOMY_TABLE',       'training_taxonomy_table',       'training_taxonomy'),
    trainingRulesGuides : resolve('SUPABASE_TRAINING_RULES_GUIDES_TABLE',    'training_rules_guides_table',   'training_rules_guides'),
    trainingSettings    : resolve('SUPABASE_TRAINING_SETTINGS_TABLE',        'training_settings_table',       'training_settings'),
    messagingTopics      : ((!isPlaceholder(env('SUPABASE_MESSAGING_TOPICS_TABLE')) ? env('SUPABASE_MESSAGING_TOPICS_TABLE') : '') || String(saved.messaging_topics_table || '').trim() || String(saved.messaging_categories_table || '').trim() || (!isPlaceholder(env('SUPABASE_MESSAGING_CATEGORIES_TABLE')) ? env('SUPABASE_MESSAGING_CATEGORIES_TABLE') : '') || 'messaging_topics'),
    messagingFormats     : resolve('SUPABASE_MESSAGING_FORMATS_TABLE', 'messaging_formats_table', 'messaging_formats'),
    messagingTags        : resolve('SUPABASE_MESSAGING_TAGS_TABLE', 'messaging_tags_table', 'messaging_tags'),
    messagingPrompts     : resolve('SUPABASE_MESSAGING_PROMPTS_TABLE', 'messaging_prompts_table', 'messaging_prompts'),
    messagingKeywords    : resolve('SUPABASE_MESSAGING_KEYWORDS_TABLE', 'messaging_keywords_table', 'messaging_keywords'),
    messagingHeadlines    : resolve('SUPABASE_MESSAGING_HEADLINES_TABLE', 'messaging_headlines_table', 'messaging_headlines'),
    messagingSubheadings  : resolve('SUPABASE_MESSAGING_SUBHEADINGS_TABLE', 'messaging_subheadings_table', 'messaging_subheadings'),
    messagingTaglines     : resolve('SUPABASE_MESSAGING_TAGLINES_TABLE', 'messaging_taglines_table', 'messaging_taglines'),
    messagingPitches      : resolve('SUPABASE_MESSAGING_PITCHES_TABLE', 'messaging_pitches_table', 'messaging_pitches'),
    messagingArticles     : resolve('SUPABASE_MESSAGING_ARTICLES_TABLE', 'messaging_articles_table', 'messaging_articles'),
    messagingReports      : resolve('SUPABASE_MESSAGING_REPORTS_TABLE', 'messaging_reports_table', 'messaging_reports'),
    messagingWhitePapers  : resolve('SUPABASE_MESSAGING_WHITE_PAPERS_TABLE', 'messaging_white_papers_table', 'messaging_white_papers'),
    messagingEbooks       : resolve('SUPABASE_MESSAGING_EBOOKS_TABLE', 'messaging_ebooks_table', 'messaging_ebooks'),
    messagingTweets       : resolve('SUPABASE_MESSAGING_TWEETS_TABLE', 'messaging_tweets_table', 'messaging_tweets'),
    messagingEmails       : resolve('SUPABASE_MESSAGING_EMAILS_TABLE', 'messaging_emails_table', 'messaging_emails'),
    messagingPosts        : resolve('SUPABASE_MESSAGING_POSTS_TABLE', 'messaging_posts_table', 'messaging_posts'),
    messagingDescriptions : resolve('SUPABASE_MESSAGING_DESCRIPTIONS_TABLE', 'messaging_descriptions_table', 'messaging_descriptions'),
    messagingTranscripts  : resolve('SUPABASE_MESSAGING_TRANSCRIPTS_TABLE', 'messaging_transcripts_table', 'messaging_transcripts'),
    messagingComments     : resolve('SUPABASE_MESSAGING_COMMENTS_TABLE', 'messaging_comments_table', 'messaging_comments'),
    messagingHashtags     : resolve('SUPABASE_MESSAGING_HASHTAGS_TABLE', 'messaging_hashtags_table', 'messaging_hashtags'),
    messagingCtas         : resolve('SUPABASE_MESSAGING_CTAS_TABLE', 'messaging_ctas_table', 'messaging_ctas'),
    contentItems          : resolve('SUPABASE_CONTENT_ITEMS_TABLE', 'content_items_table', 'content_items'),
    builderThemes         : resolve('SUPABASE_BUILDER_THEMES_TABLE', 'builder_themes_table', 'builder_themes'),
    themeWizardSessions   : resolve('SUPABASE_THEME_WIZARD_SESSIONS_TABLE', 'theme_wizard_sessions_table', 'theme_wizard_sessions'),
    themeWizardCandidates : resolve('SUPABASE_THEME_WIZARD_CANDIDATES_TABLE', 'theme_wizard_candidates_table', 'theme_wizard_candidates'),
    themeWizardLibraryEntries : resolve('SUPABASE_THEME_WIZARD_LIBRARY_ENTRIES_TABLE', 'theme_wizard_library_entries_table', 'theme_wizard_library_entries'),
    themeWizardJobs       : resolve('SUPABASE_THEME_WIZARD_JOBS_TABLE', 'theme_wizard_jobs_table', 'theme_wizard_jobs'),
    builderModuleClasses  : resolve('SUPABASE_BUILDER_MODULE_CLASSES_TABLE', 'builder_module_classes_table', 'builder_module_classes'),
    builderModules        : resolve('SUPABASE_BUILDER_MODULES_TABLE', 'builder_modules_table', 'builder_modules'),
    builderPollSubmissions: resolve('SUPABASE_BUILDER_POLL_SUBMISSIONS_TABLE', 'builder_poll_submissions_table', 'builder_poll_submissions'),
    builderForms          : resolve('SUPABASE_BUILDER_FORMS_TABLE', 'builder_forms_table', 'builder_forms'),
    builderEmailTemplates : resolve('SUPABASE_BUILDER_EMAIL_TEMPLATES_TABLE', 'builder_email_templates_table', 'builder_email_templates'),
    builderPages          : resolve('SUPABASE_BUILDER_LANDING_PAGES_TABLE', 'builder_landing_pages_table', 'builder_landing_page'),
    builderPageTemplates  : resolve('SUPABASE_BUILDER_PAGE_TEMPLATES_TABLE', 'builder_page_templates_table', 'builder_page_templates'),
    builderSavedSections  : resolve('SUPABASE_BUILDER_SAVED_SECTIONS_TABLE', 'builder_saved_sections_table', 'builder_saved_sections'),
    builderProjectShares  : resolve('SUPABASE_BUILDER_PROJECT_SHARES_TABLE', 'builder_project_shares_table', 'builder_project_shares'),
    builderProducts       : resolve('SUPABASE_BUILDER_PRODUCTS_TABLE', 'builder_products_table', 'builder_products'),
    gameLevelEvents       : resolve('SUPABASE_GAME_LEVEL_EVENTS_TABLE', 'game_level_events_table', 'game_level_events'),
    gameLevels            : resolve('SUPABASE_GAME_LEVELS_TABLE', 'game_levels_table', 'game_levels'),
    gameLevelTiers        : resolve('SUPABASE_GAME_LEVEL_TIERS_TABLE', 'game_level_tiers_table', 'game_level_tiers'),
    gameRewards           : resolve('SUPABASE_GAME_REWARDS_TABLE', 'game_rewards_table', 'game_rewards'),
    gameScoring           : resolve('SUPABASE_GAME_SCORING_TABLE', 'game_scoring_table', 'game_scoring'),
    gameLevelUpRules      : resolve('SUPABASE_GAME_LEVEL_UP_RULES_TABLE', 'game_level_up_rules_table', 'game_level_up_rules'),
    gameProgressiveFeatures : resolve('SUPABASE_GAME_PROGRESSIVE_FEATURES_TABLE', 'game_progressive_features_table', 'game_progressive_features'),
    builderExtensions     : resolve('SUPABASE_BUILDER_EXTENSIONS_TABLE', 'builder_extensions_table', 'builder_extensions'),
    builderExtensionsManager: resolve('SUPABASE_BUILDER_EXTENSIONS_MANAGER_TABLE', 'builder_extensions_manager_table', 'builder_extensions_manager'),
    websitePeers        : resolve('SUPABASE_WEBSITE_PEERS_TABLE', 'website_peers_table', 'website_peers'),
    engageSocialPosts   : resolve('SUPABASE_ENGAGE_SOCIAL_POSTS_TABLE', 'engage_social_posts_table', 'engage_social_posts'),
    directAcquireRuns   : resolve('SUPABASE_DIRECT_ACQUIRE_RUNS_TABLE', 'direct_acquire_runs_table', 'direct_acquire_runs'),
    xAcquireRuns        : resolve('SUPABASE_X_ACQUIRE_RUNS_TABLE', 'x_acquire_runs_table', 'x_acquire_runs'),
    redditAcquireRuns   : resolve('SUPABASE_REDDIT_ACQUIRE_RUNS_TABLE', 'reddit_acquire_runs_table', 'reddit_acquire_runs'),
    connectionOpsState  : resolve('SUPABASE_CONNECTION_OPS_TABLE', 'connection_ops_table', 'connection_ops_state'),
    projectSocialCredentials: resolve('SUPABASE_PROJECT_SOCIAL_CREDENTIALS_TABLE', 'project_social_credentials_table', 'project_social_credentials'),
    projectOauthHandoffs: resolve('SUPABASE_PROJECT_OAUTH_HANDOFFS_TABLE', 'project_oauth_handoffs_table', 'project_oauth_handoffs'),
    projectConnections: resolve('SUPABASE_PROJECT_CONNECTIONS_TABLE', 'project_connections_table', 'project_connections'),
    projectConnectionHandoffs: resolve('SUPABASE_PROJECT_CONNECTION_HANDOFFS_TABLE', 'project_connection_handoffs_table', 'project_connection_handoffs'),
    acquireJobMirror    : resolve('SUPABASE_ACQUIRE_JOB_MIRROR_TABLE', 'acquire_job_mirror_table', 'acquire_job_mirror'),
    orchestratorRuns    : resolve('SUPABASE_ORCHESTRATOR_RUNS_TABLE', 'orchestrator_runs_table', 'orchestrator_runs'),
    builderIcons          : resolve('SUPABASE_BUILDER_ICONS_TABLE', 'builder_icons_table', 'builder_icons'),
    builderPageSnapshots  : resolve('SUPABASE_BUILDER_PAGE_SNAPSHOTS_TABLE', 'builder_page_snapshots_table', 'builder_page_snapshots'),
    builderPageRevisions  : resolve('SUPABASE_BUILDER_PAGE_REVISIONS_TABLE', 'builder_page_revisions_table', 'builder_page_revisions'),
    builderPublishedPages : resolve('SUPABASE_BUILDER_PUBLISHED_PAGES_TABLE', 'builder_published_pages_table', 'builder_published_pages'),
    projectBugReports    : resolve('SUPABASE_PROJECT_BUG_REPORTS_TABLE', 'project_bug_reports_table', 'project_bug_reports'),
    videoSessions        : resolve('SUPABASE_VIDEO_SESSIONS_TABLE', 'video_sessions_table', 'video_sessions'),
    videoSources         : resolve('SUPABASE_VIDEO_SOURCES_TABLE', 'video_sources_table', 'video_sources'),
    videoTranscripts     : resolve('SUPABASE_VIDEO_TRANSCRIPTS_TABLE', 'video_transcripts_table', 'video_transcripts'),
    videoCutMarks        : resolve('SUPABASE_VIDEO_CUT_MARKS_TABLE', 'video_cut_marks_table', 'video_cut_marks'),
    videoMoments         : resolve('SUPABASE_VIDEO_MOMENTS_TABLE', 'video_moments_table', 'video_moments'),
    videoStudioAiPause   : resolve('SUPABASE_VIDEO_STUDIO_AI_PAUSE_TABLE', 'video_studio_ai_pause_table', 'video_studio_ai_pause'),
    videoStudioStepRequests : resolve('SUPABASE_VIDEO_STUDIO_STEP_REQUESTS_TABLE', 'video_studio_step_requests_table', 'video_studio_step_requests'),
    videoAudioPairs      : resolve('SUPABASE_VIDEO_AUDIO_PAIRS_TABLE', 'video_audio_pairs_table', 'video_audio_pairs'),
    videoEdits           : resolve('SUPABASE_VIDEO_EDITS_TABLE', 'video_edits_table', 'video_edits'),
    videoEditStartRequests : resolve('SUPABASE_VIDEO_EDIT_START_REQUESTS_TABLE', 'video_edit_start_requests_table', 'video_edit_start_requests'),
    videoEditSoundRequests : resolve('SUPABASE_VIDEO_EDIT_SOUND_REQUESTS_TABLE', 'video_edit_sound_requests_table', 'video_edit_sound_requests'),
    videoBrollLabels     : resolve('SUPABASE_VIDEO_BROLL_LABELS_TABLE', 'video_broll_labels_table', 'video_broll_labels'),
    videoHandEdits       : resolve('SUPABASE_VIDEO_HAND_EDITS_TABLE', 'video_hand_edits_table', 'video_hand_edits'),
    videoHandEditRenders : resolve('SUPABASE_VIDEO_HAND_EDIT_RENDERS_TABLE', 'video_hand_edit_renders_table', 'video_hand_edit_renders'),
    teleprompterScripts  : resolve('SUPABASE_TELEPROMPTER_SCRIPTS_TABLE', 'teleprompter_scripts_table', 'teleprompter_scripts'),
    youtubeOutreachTargets  : resolve('SUPABASE_YOUTUBE_OUTREACH_TARGETS_TABLE', 'youtube_outreach_targets_table', 'youtube_outreach_targets'),
    youtubeOutreachSettings : resolve('SUPABASE_YOUTUBE_OUTREACH_SETTINGS_TABLE', 'youtube_outreach_settings_table', 'youtube_outreach_settings'),
    youtubeOutreachComments : resolve('SUPABASE_YOUTUBE_OUTREACH_COMMENTS_TABLE', 'youtube_outreach_comments_table', 'youtube_outreach_comments'),
    substackNotesItems      : resolve('SUPABASE_SUBSTACK_NOTES_ITEMS_TABLE', 'substack_notes_items_table', 'substack_notes_items'),
    substackNotesSettings   : resolve('SUPABASE_SUBSTACK_NOTES_SETTINGS_TABLE', 'substack_notes_settings_table', 'substack_notes_settings'),
    substackCandidates      : resolve('SUPABASE_SUBSTACK_CANDIDATES_TABLE', 'substack_candidates_table', 'substack_candidates'),
    socialContacts          : resolve('SUPABASE_SOCIAL_CONTACTS_TABLE', 'social_contacts_table', 'social_contacts'),
    substackMinerSettings   : resolve('SUPABASE_SUBSTACK_MINER_SETTINGS_TABLE', 'substack_miner_settings_table', 'substack_miner_settings'),
    youtubeCreators         : resolve('SUPABASE_YOUTUBE_CREATORS_TABLE', 'youtube_creators_table', 'youtube_creators'),
    outreachWizardSettings  : resolve('SUPABASE_OUTREACH_WIZARD_SETTINGS_TABLE', 'outreach_wizard_settings_table', 'outreach_wizard_settings'),
    redditWatchSubreddits   : resolve('SUPABASE_REDDIT_WATCH_SUBREDDITS_TABLE', 'reddit_watch_subreddits_table', 'reddit_watch_subreddits'),
    redditWatchPosts        : resolve('SUPABASE_REDDIT_WATCH_POSTS_TABLE', 'reddit_watch_posts_table', 'reddit_watch_posts'),
    redditWatchReadRequests : resolve('SUPABASE_REDDIT_WATCH_READ_REQUESTS_TABLE', 'reddit_watch_read_requests_table', 'reddit_watch_read_requests'),
    canonDocuments          : resolve('SUPABASE_CANON_DOCUMENTS_TABLE', 'canon_documents_table', 'canon_documents'),
    redditCommentItems      : resolve('SUPABASE_REDDIT_COMMENT_ITEMS_TABLE', 'reddit_comment_items_table', 'reddit_comment_items'),
    redditCommentSettings   : resolve('SUPABASE_REDDIT_COMMENT_SETTINGS_TABLE', 'reddit_comment_settings_table', 'reddit_comment_settings'),
    browserViewSessions     : resolve('SUPABASE_BROWSER_VIEW_SESSIONS_TABLE', 'browser_view_sessions_table', 'browser_view_sessions'),
    contacts            : resolve('SUPABASE_CONTACTS_TABLE',            'contacts_table',             'contacts'),
    contactPersonas     : resolve('SUPABASE_CONTACT_PERSONAS_TABLE',    'contact_personas_table',     'contact_personas'),
    segments            : resolve('SUPABASE_SEGMENTS_TABLE',            'segments_table',             'segments'),
    campaigns           : resolve('SUPABASE_CAMPAIGNS_TABLE',           'campaigns_table',            'campaigns'),
    campaignEvents      : resolve('SUPABASE_CAMPAIGN_EVENTS_TABLE',     'campaign_events_table',      'campaign_events'),
    rogerChats          : resolve('SUPABASE_ROGER_CHATS_TABLE',         'roger_chats_table',          'dev_chat'),
    rogerSessions       : resolve('SUPABASE_ROGER_SESSIONS_TABLE',      'roger_sessions_table',       'dev_sessions'),
    assetsVideoCuration : resolve('SUPABASE_ASSETS_VIDEO_CURATION_TABLE', 'assets_video_curation_table', 'assets_video_curation'),
    observeUsageLogs    : resolve('SUPABASE_OBSERVE_USAGE_LOGS_TABLE', 'observe_usage_logs_table', 'observe_usage_logs'),
    influencerPersonas  : resolve('SUPABASE_INFLUENCER_PERSONAS_TABLE', 'influencer_personas_table', 'influencer_personas'),
    personaAcquires     : resolve('SUPABASE_PERSONA_ACQUIRES_TABLE', 'persona_acquires_table', 'influencer_persona_acquires'),
    polls               : resolve('SUPABASE_POLLS_TABLE', 'polls_table', 'builder_polls'),
    pollOptions         : resolve('SUPABASE_POLL_OPTIONS_TABLE', 'poll_options_table', 'builder_poll_options'),
    pollResponses       : resolve('SUPABASE_POLL_RESPONSES_TABLE', 'poll_responses_table', 'builder_poll_responses'),
    crmConfigs          : resolve('SUPABASE_CRM_CONFIGS_TABLE',   'crm_configs_table',   'crm_configs'),
    crmContacts         : resolve('SUPABASE_CRM_CONTACTS_TABLE',  'crm_contacts_table',  'crm_contacts'),
    crmForms            : resolve('SUPABASE_CRM_FORMS_TABLE',     'crm_forms_table',     'crm_forms'),
    crmFormSubmissions  : resolve('SUPABASE_CRM_FORM_SUBMISSIONS_TABLE', 'crm_form_submissions_table', 'crm_form_submissions'),
    bookingCalendars    : resolve('SUPABASE_BOOKING_CALENDARS_TABLE', 'booking_calendars_table', 'booking_calendars'),
    bookings            : resolve('SUPABASE_BOOKINGS_TABLE',          'bookings_table',          'bookings'),
    bookingReminders    : resolve('SUPABASE_BOOKING_REMINDERS_TABLE', 'booking_reminders_table', 'booking_reminders'),
    blogPosts           : resolve('SUPABASE_BLOG_POSTS_TABLE',          'blog_posts_table',           'blog_posts'),
    blogCategories      : resolve('SUPABASE_BLOG_CATEGORIES_TABLE',     'blog_categories_table',      'blog_categories'),
    blogPostCategories  : resolve('SUPABASE_BLOG_POST_CATEGORIES_TABLE','blog_post_categories_table', 'blog_post_categories'),
    blogPostRelations   : resolve('SUPABASE_BLOG_POST_RELATIONS_TABLE', 'blog_post_relations_table',  'blog_post_relations'),
    blogTagRuns         : resolve('SUPABASE_BLOG_TAG_RUNS_TABLE',       'blog_tag_runs_table',        'blog_tag_runs'),
    blogCardTemplate    : resolve('SUPABASE_BLOG_CARD_TEMPLATE_TABLE',  'blog_card_template_table',   'blog_card_template'),
    aiSpendAlarm        : resolve('SUPABASE_AI_SPEND_ALARM_TABLE',      'ai_spend_alarm_table',       'ai_spend_alarm'),
    anthropicCostDaily  : resolve('SUPABASE_ANTHROPIC_COST_DAILY_TABLE', 'anthropic_cost_daily_table',  'anthropic_cost_daily'),
    aiProviderSettings  : resolve('SUPABASE_AI_PROVIDER_SETTINGS_TABLE', 'ai_provider_settings_table', 'ai_provider_settings'),
    aiFallThroughNotices: resolve('SUPABASE_AI_FALL_THROUGH_NOTICES_TABLE', 'ai_fall_through_notices_table', 'ai_fall_through_notices'),
    events              : resolve('SUPABASE_EVENTS_TABLE',              'events_table',               'events'),
    eventCategories     : resolve('SUPABASE_EVENT_CATEGORIES_TABLE',    'event_categories_table',     'event_categories'),
  };
}

// ---------------------------------------------------------------------------
// isConfigured — replaces hasSupabaseConfig() scattered across lib files
// ---------------------------------------------------------------------------

function isConfigured() {
  const { url, key } = credentials();
  return Boolean(url && key);
}

/**
 * What a failed fetch actually says, cause chain included.
 *
 * undici rejects with a bare `TypeError: fetch failed` and keeps the real
 * reason — `ECONNRESET`, `UND_ERR_SOCKET other side closed`,
 * `UND_ERR_CONNECT_TIMEOUT` — on `err.cause`, sometimes one level deeper
 * again. Reading only the top level threw it away: a 106-minute recording's
 * transcript failed to save on the Mini for two days logging nothing but
 * "fetch failed", and nobody could say why (task 86bcwzu4b).
 *
 * Code and message only, never the request: an error's message can carry the
 * URL, and a URL's query is no business of a log line.
 */
function describeFetchError(err) {
  const parts = [];
  let current = err;
  for (let depth = 0; current && depth < 3; depth += 1) {
    const code = current.code != null ? String(current.code) : '';
    const message = String(current.message || '').replace(/\?\S*/g, '?…');
    const piece = [code, message].filter(Boolean).join(' ');
    if (piece && !parts.includes(piece)) parts.push(piece);
    current = current.cause;
  }
  return parts.length ? parts.join(' ← caused by: ') : 'network error';
}

// ---------------------------------------------------------------------------
// sbQuery — the one request function
// All lib modules use this instead of their own copy.
// ---------------------------------------------------------------------------

async function sbQuery({
  method  = 'GET',
  table   = '',
  query   = '',
  body    = undefined,
  headers = {},
  schema  = 'public'
} = {}) {
  const { url, key } = credentials();

  if (!url || !key) {
    return {
      ok: false,
      status: 500,
      error: 'Supabase credentials missing. Configure them in Settings > APIs > Supabase.'
    };
  }

  if (isPlaceholder(url)) {
    return {
      ok: false,
      status: 500,
      error: 'SUPABASE_URL is still a placeholder. Set your real project URL.'
    };
  }

  const qs       = query ? `?${query}` : '';
  const endpoint = `${url}/rest/v1/${table}${qs}`;

  function formatFetchError(err) {
    if (err?.name === 'AbortError' || err?.code === 20 || err?.code === 'ABORT_ERR') {
      return 'Supabase request timed out after 10 seconds. The project may be paused or unreachable — open the Supabase dashboard and resume it if needed.';
    }
    return describeFetchError(err);
  }

  let res;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    res = await fetch(endpoint, {
      method,
      headers: {
        apikey        : key,
        Authorization : `Bearer ${key}`,
        'Content-Type': 'application/json',
        // schema header — Supabase uses this to switch between Postgres schemas
        ...(schema !== 'public' ? { 'Accept-Profile': schema } : {}),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    clearTimeout(timeoutId);
  } catch (err) {
    clearTimeout(timeoutId);
    return {
      ok: false,
      status: 502,
      error: `Could not reach Supabase: ${formatFetchError(err)}`
    };
  }

  const text = await res.text();
  let payload = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = { message: text }; }
  }

  if (!res.ok) {
    return {
      ok   : false,
      status: res.status,
      error :
        payload?.message          ||
        payload?.error_description ||
        payload?.details          ||
        `Supabase error (${res.status})`,
      raw: payload
    };
  }

  // `Prefer: count=exact` puts the matching total in Content-Range
  // ("0-0/1234", "*/0"); passed back as `count` so a caller can count rows
  // without fetching them. Absent when the header was not asked for.
  const range = /\/(\d+)$/.exec(String(res.headers?.get?.('content-range') || ''));
  return { ok: true, status: res.status, data: payload, ...(range ? { count: Number(range[1]) } : {}) };
}

module.exports = { sbQuery, tableConfig, isConfigured, credentials, describeFetchError };
