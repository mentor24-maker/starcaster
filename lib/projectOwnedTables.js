'use strict';

/**
 * Every table that carries a project's data, and what deleting the project
 * does with it. One place, so a new table cannot be forgotten: the test
 * scripts/builder/projectOwnedTables.test.js reads every table with a
 * project_id column out of docs/SQL and docs/schema and fails if one is in
 * none of: the clean-up list, the kept list below, or the set the database
 * removes by itself (a foreign key with ON DELETE CASCADE).
 *
 * Tables the older lists in lib/projectDeleteStore.js already cover come from
 * tableConfig(); this file holds the rest, by their real table names.
 */

/** Removed when a project is deleted with "also delete project data". */
const EXTRA_PURGE_TABLES = Object.freeze([
  // Site content
  'blog_post_categories', 'blog_post_relations', 'blog_posts', 'blog_categories', 'blog_card_template',
  'events', 'event_categories',
  'builder_published_pages', 'builder_page_revisions', 'builder_page_snapshots',
  'builder_saved_sections', 'builder_products', 'builder_project_shares',
  'builder_landing_page', 'content_items', 'fonts', 'site_redirects',
  // Contacts, forms and bookings
  'crm_contact_unsubscribes', 'crm_saved_lists', 'crm_tasks', 'crm_task_settings', 'crm_deal_moves', 'crm_deals', 'crm_deal_stages', 'crm_contact_notes', 'crm_form_submissions', 'crm_forms', 'crm_contacts', 'crm_configs',
  'booking_reminders', 'bookings', 'booking_calendars',
  'social_contacts', 'contact_project_invitations',
  'activity_items', 'activity_tags', 'activity_item_tags',
  // Email routes: removed so the address can be registered again
  'inbound_email_deliveries', 'inbound_email_routes',
  // The client's own sign-ins and requests
  'app_project_admin_sessions', 'app_project_admin_password_resets', 'app_project_admin_users',
  'app_project_support_requests', 'app_invitations', 'project_bug_reports',
  // Connections to outside accounts
  'project_connection_handoffs', 'project_connections',
  // Notes, scripts and the rest of the project's working files
  'context_entries', 'canon_documents', 'teleprompter_scripts', 'asset_tags', 'agent_messages',
  'browser_view_sessions', 'app_site_import_assets', 'app_site_import_jobs',
  'dev_chats', 'dev_friction_logs', 'dev_roles', 'dev_sessions', 'dev_tasks',
  'game_level_events', 'game_level_tiers', 'game_level_up_rules', 'game_levels',
  'game_progressive_features', 'game_rewards', 'game_scoring',
  // Outreach and acquisition
  'acquire_youtube_comment_records',
  'reddit_harvest_runs', 'reddit_acquire_runs', 'reddit_comment_items', 'reddit_comment_settings',
  'reddit_watch_posts', 'reddit_watch_read_requests', 'reddit_watch_subreddits',
  'x_harvest_runs', 'x_acquire_runs',
  'substack_candidates', 'substack_miner_settings', 'substack_notes_items', 'substack_notes_settings',
  'youtube_creators', 'youtube_outreach_comments', 'youtube_outreach_settings', 'youtube_outreach_targets',
  'outreach_feedback', 'outreach_lessons', 'outreach_wizard_settings',
  // Video studio
  'video_audio_pairs', 'video_broll_labels', 'video_cut_marks', 'video_edit_sound_requests',
  'video_edit_start_requests', 'video_edits', 'video_hand_edit_renders', 'video_hand_edit_versions',
  'video_hand_edits', 'video_moments', 'video_sessions', 'video_sources', 'video_studio_ai_pause',
  'video_studio_step_requests', 'video_transcripts',
  // Theme Wizard
  'theme_wizard_candidates', 'theme_wizard_jobs', 'theme_wizard_sessions',
]);

/**
 * Deliberately NOT removed, each with the reason. A table is here only when
 * someone decided it should outlive the project.
 */
const KEPT_TABLES = Object.freeze({
  app_project_memberships: 'removed by the database itself when the project row goes (foreign key)',
  ai_provider_settings: "the platform's own AI settings and spend record, kept for billing history",
  ai_spend_alarm: "the platform's own AI spend alarm state, kept for billing history",
  ai_fall_through_notices: "the platform's own record of AI provider fall-throughs, kept for billing history",
  app_credential_identities: 'a record of which sign-in belongs to which person, shared across projects',
  project_social_credentials: 'removed by the database itself when the project row goes (foreign key)',
  project_oauth_handoffs: 'removed by the database itself when the project row goes (foreign key)',
  builder_landing_page_marinoff_bak_20260717: 'a one-off backup copy of a live client page, kept on purpose',
});

/**
 * Old names for tables that were renamed. The docs/SQL files that created
 * them are historical; the live table has the new name, which is listed above.
 */
const RENAMED_TABLES = Object.freeze({
  develop_forms: 'builder_forms',
  develop_icons: 'builder_icons',
  develop_module_classes: 'builder_module_classes',
  develop_modules: 'builder_modules',
  develop_page_templates: 'builder_page_templates',
  develop_products: 'builder_products',
  develop_saved_sections: 'builder_saved_sections',
});

/** Cleared by their own steps in projectDeleteStore.js, not by a plain project_id delete. */
const CLEARED_SEPARATELY = Object.freeze({
  assets: 'purgeProjectAssociatedData removes only assets no other project still uses',
  contacts: 'purgeContactsAndOrphanPeople also removes the people records nothing else references',
});

module.exports = { EXTRA_PURGE_TABLES, KEPT_TABLES, RENAMED_TABLES, CLEARED_SEPARATELY };
