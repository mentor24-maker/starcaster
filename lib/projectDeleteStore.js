'use strict';

const { sbQuery, tableConfig, isConfigured: isSupabaseConfigured } = require('./supabase');
const { listProjectsForUser } = require('./projectsStore');
const { supportsPeopleTable, deletePersonIfOrphaned } = require('./peopleStore');
const { EXTRA_PURGE_TABLES, KEPT_TABLES } = require('./projectOwnedTables');

const PROJECTS_TABLE = String(process.env.SUPABASE_PROJECTS_TABLE || 'app_projects').trim();

const ASSET_REFERENCE_COLUMNS = [
  { tableKey: 'messagingTweets', column: 'image_asset_id' },
  { tableKey: 'messagingArticles', column: 'thumbnail_asset_id' },
  { tableKey: 'messagingReports', column: 'thumbnail_asset_id' },
  { tableKey: 'messagingWhitePapers', column: 'thumbnail_asset_id' },
  { tableKey: 'messagingEbooks', column: 'thumbnail_asset_id' },
];

function safeText(value) {
  return String(value || '').trim();
}

function missingTableError(result) {
  const text = String(result?.error || '').toLowerCase();
  return (
    text.includes('does not exist')
    || text.includes('relation')
    || text.includes('schema cache')
    || text.includes('could not find')
  );
}

function missingColumnError(result) {
  const text = String(result?.error || '').toLowerCase();
  return text.includes('column') && text.includes('project_id');
}

/**
 * The column exists but is the wrong TYPE — dev_sessions.project_id was
 * declared BIGINT while every project id on this platform is text, so
 * Postgres rejects the filter outright (22P02) rather than returning no rows.
 *
 * A wrong-typed column provably cannot hold this project's rows, so there is
 * nothing to delete there and the purge continues. But it is a schema defect,
 * not a normal absence, so it is collected and reported rather than swallowed
 * the way a missing column is — a delete that quietly skips a table it was
 * asked to clear is indistinguishable from one that cleared it.
 */
function typeMismatchError(result) {
  const text = String(result?.error || '').toLowerCase();
  return text.includes('invalid input syntax for type');
}

async function deleteByProjectId(table, projectId) {
  const pid = safeText(projectId);
  if (!pid || !safeText(table)) return { ok: true, skipped: true };
  const result = await sbQuery({
    method: 'DELETE',
    table,
    query: `project_id=eq.${encodeURIComponent(pid)}`,
    // Ask for the deleted rows back so the answer can say how many went.
    headers: { Prefer: 'return=representation' },
  });
  if (!result.ok && (missingTableError(result) || missingColumnError(result))) {
    return { ok: true, skipped: true };
  }
  if (!result.ok && typeMismatchError(result)) {
    return { ok: true, skipped: true, schemaMismatch: table };
  }
  if (result.ok) {
    return { ...result, removed: Array.isArray(result.data) ? result.data.length : 0 };
  }
  return result;
}

/**
 * A project's inbound email addresses go with the project on EVERY delete, not
 * only when "also delete project data" is ticked: the route's address is
 * unique across all projects, so a left-behind row would refuse that address
 * for good. Deliveries first, then routes.
 */
async function removeInboundEmailRoutes(projectId) {
  for (const table of ['inbound_email_deliveries', 'inbound_email_routes']) {
    const result = await deleteByProjectId(table, projectId);
    if (!result.ok) return result;
  }
  return { ok: true };
}

function messagingTablesFromConfig() {
  const t = tableConfig();
  return [
    t.messagingComments,
    t.messagingTranscripts,
    t.messagingDescriptions,
    t.messagingPosts,
    t.messagingEmails,
    t.messagingTweets,
    t.messagingEbooks,
    t.messagingWhitePapers,
    t.messagingReports,
    t.messagingArticles,
    t.messagingPitches,
    t.messagingTaglines,
    t.messagingSubheadings,
    t.messagingHeadlines,
    t.messagingKeywords,
    t.messagingHashtags,
    t.messagingCtas,
    t.messagingTags,
    t.messagingFormats,
    t.messagingTopics,
    t.messagingPrompts,
    'messaging_wyr_questions',
  ].filter(Boolean);
}

function scopedTablesFromConfig() {
  const t = tableConfig();
  return [
    t.campaignEvents,
    t.campaigns,
    t.segments,
    t.channels,
    t.contactPersonas,
    t.promoLeads,
    t.promoLeadFields,
    t.assetCategories,
    t.assetAssociations,
    t.objectAssociations,
    t.websitePeers,
    t.directAcquireRuns,
    t.xAcquireRuns,
    t.redditAcquireRuns,
    t.engageSocialPosts,
    t.acquireJobMirror,
    t.orchestratorRuns,
    t.acquireYoutubeDetails,
    t.acquireYoutubeTopics,
    t.acquireYoutubeComments,
    t.acquireYoutubeVideos,
    t.engageYoutubeCommentAgents,
    t.builderThemes,
    t.builderModuleClasses,
    t.builderModules,
    t.builderPollSubmissions,
    t.builderForms,
    t.builderEmailTemplates,
    t.builderPages,
    t.builderPageTemplates,
    t.blogTagRuns,
    t.builderExtensions,
    t.builderExtensionsManager,
    t.builderIcons,
    t.rogerChats,
    t.rogerSessions,
    t.assetsVideoCuration,
    t.observeUsageLogs,
    t.influencerPersonas,
    t.personaAcquires,
    t.polls,
    t.pollOptions,
    t.pollResponses,
    'team_invitations',
    'dev_team',
  ].filter(Boolean);
}

/** Every table the purge clears by project_id, in the order it clears them. */
function purgeTableNames() {
  const seen = new Set();
  return [...messagingTablesFromConfig(), ...scopedTablesFromConfig(), ...EXTRA_PURGE_TABLES]
    .filter((name) => (seen.has(name) ? false : (seen.add(name), true)));
}

async function listProjectAssetIds(projectId) {
  const pid = safeText(projectId);
  const result = await sbQuery({
    table: tableConfig().assets,
    query: `select=id&project_id=eq.${encodeURIComponent(pid)}&limit=2000`,
  });
  if (!result.ok) return result;
  const rows = Array.isArray(result.data) ? result.data : [];
  return {
    ok: true,
    data: rows.map((row) => Number(row?.id || 0)).filter((id) => Number.isFinite(id) && id > 0),
  };
}

// Returns { ok: true, referenced: Set } or { ok: false, ... } when a read was
// refused. A failed "is this picture used elsewhere?" read must never count as
// "no", or a picture another project still uses gets deleted. A missing table
// or column holds nothing, which is a pass.
async function assetIdsReferencedOutsideProject(projectId, assetIds) {
  const pid = safeText(projectId);
  const ids = Array.isArray(assetIds) ? assetIds.filter((id) => id > 0) : [];
  if (!ids.length) return { ok: true, referenced: new Set() };

  const referenced = new Set();
  const t = tableConfig();

  for (const { tableKey, column } of ASSET_REFERENCE_COLUMNS) {
    const table = t[tableKey];
    if (!table) continue;
    for (const assetId of ids) {
      const query = [
        `select=id`,
        `${column}=eq.${assetId}`,
        `project_id=neq.${encodeURIComponent(pid)}`,
        'limit=1',
      ].join('&');
      const result = await sbQuery({ table, query });
      if (!result.ok) {
        if (missingTableError(result) || missingColumnError(result)) continue;
        return result;
      }
      if (Array.isArray(result.data) && result.data.length) referenced.add(assetId);
    }
  }

  return { ok: true, referenced };
}

async function deleteExclusiveAssets(projectId) {
  const listResult = await listProjectAssetIds(projectId);
  if (!listResult.ok) return listResult;
  const assetIds = listResult.data || [];
  if (!assetIds.length) return { ok: true, deleted: 0 };

  const referencedResult = await assetIdsReferencedOutsideProject(projectId, assetIds);
  if (!referencedResult.ok) return referencedResult;
  const referencedOutside = referencedResult.referenced;
  const toDelete = assetIds.filter((id) => !referencedOutside.has(id));
  if (!toDelete.length) return { ok: true, deleted: 0, skippedShared: assetIds.length };

  const assetsTable = tableConfig().assets;
  for (const assetId of toDelete) {
    const result = await sbQuery({
      method: 'DELETE',
      table: assetsTable,
      query: `id=eq.${assetId}&project_id=eq.${encodeURIComponent(projectId)}`,
    });
    if (!result.ok && !missingTableError(result)) return result;
  }

  return { ok: true, deleted: toDelete.length, skippedShared: referencedOutside.size };
}

async function collectPersonIdsForProject(projectId) {
  const contactsTable = tableConfig().contacts;
  const result = await sbQuery({
    table: contactsTable,
    query: `select=person_id&project_id=eq.${encodeURIComponent(projectId)}&limit=5000`,
  });
  if (!result.ok) return result;
  const rows = Array.isArray(result.data) ? result.data : [];
  const ids = new Set();
  rows.forEach((row) => {
    const personId = safeText(row?.person_id);
    if (personId) ids.add(personId);
  });
  return { ok: true, data: Array.from(ids) };
}

async function purgeContactsAndOrphanPeople(projectId) {
  const personIdsResult = await collectPersonIdsForProject(projectId);
  if (!personIdsResult.ok) return personIdsResult;
  const personIds = personIdsResult.data || [];

  const contactsResult = await deleteByProjectId(tableConfig().contacts, projectId);
  if (!contactsResult.ok) return contactsResult;

  if (!(await supportsPeopleTable()) || !personIds.length) {
    return { ok: true, peopleDeleted: 0 };
  }

  let peopleDeleted = 0;
  for (const personId of personIds) {
    const removed = await deletePersonIfOrphaned(personId);
    if (removed) peopleDeleted += 1;
  }
  return { ok: true, peopleDeleted };
}

async function purgeProjectAssociatedData(projectId) {
  if (!isSupabaseConfigured()) {
    return { ok: false, status: 501, error: 'Associated data purge requires Supabase' };
  }

  const schemaMismatches = [];
  const cleared = [];
  for (const table of purgeTableNames()) {
    const result = await deleteByProjectId(table, projectId);
    if (!result.ok) return result;
    if (result.schemaMismatch) schemaMismatches.push(result.schemaMismatch);
    if (!result.skipped && result.removed > 0) cleared.push({ table, rows: result.removed });
  }

  const contactsResult = await purgeContactsAndOrphanPeople(projectId);
  if (!contactsResult.ok) return contactsResult;

  const assetsResult = await deleteExclusiveAssets(projectId);
  if (!assetsResult.ok) return assetsResult;

  return {
    ok: true,
    purge: {
      assetsDeleted: assetsResult.deleted || 0,
      assetsSkippedShared: assetsResult.skippedShared || 0,
      peopleDeleted: contactsResult.peopleDeleted || 0,
      // Tables whose project_id is the wrong type. They hold no rows for this
      // project by definition, but the schema needs fixing.
      schemaMismatches,
      // What was cleared and what was deliberately left, so the answer says it.
      tablesCleared: cleared,
      tablesKept: Object.entries(KEPT_TABLES).map(([table, reason]) => ({ table, reason })),
    },
  };
}

async function deleteProjectRecord(projectId) {
  return sbQuery({
    method: 'DELETE',
    table: PROJECTS_TABLE,
    query: `id=eq.${encodeURIComponent(projectId)}`,
    headers: { Prefer: 'return=representation' },
  });
}

async function deleteProjectForUser(projectIdInput, userIdInput, options = {}) {
  const projectId = safeText(projectIdInput);
  const userId = safeText(userIdInput);
  const purgeAssociated = Boolean(options?.purgeAssociated);

  if (!userId) return { ok: false, status: 400, error: 'userId is required' };
  if (!projectId) return { ok: false, status: 400, error: 'projectId is required' };
  if (projectId.startsWith('proj_default_')) {
    return { ok: false, status: 400, error: 'Default project cannot be deleted' };
  }

  const listResult = await listProjectsForUser(userId);
  if (!listResult.ok) return listResult;
  const projects = Array.isArray(listResult.data) ? listResult.data : [];
  const project = projects.find((row) => row.id === projectId) || null;
  if (!project) {
    return { ok: false, status: 403, error: 'Project not found or access denied', code: 'PROJECT_ACCESS_DENIED' };
  }

  const role = safeText(project?.membership?.role).toLowerCase();
  if (role !== 'owner') {
    return { ok: false, status: 403, error: 'Only project owners can delete a project', code: 'PROJECT_OWNER_REQUIRED' };
  }

  if (!isSupabaseConfigured()) {
    return { ok: false, status: 501, error: 'Project deletion requires Supabase' };
  }

  const routesResult = await removeInboundEmailRoutes(projectId);
  if (!routesResult.ok) return routesResult;

  let purgeSummary = null;
  if (purgeAssociated) {
    const purgeResult = await purgeProjectAssociatedData(projectId);
    if (!purgeResult.ok) return purgeResult;
    purgeSummary = purgeResult.purge || null;
  }

  const deleteResult = await deleteProjectRecord(projectId);
  if (!deleteResult.ok) return deleteResult;

  return {
    ok: true,
    status: 200,
    data: {
      deletedProjectId: projectId,
      purgeAssociated,
      purge: purgeSummary,
    },
  };
}

module.exports = {
  deleteProjectForUser,
  purgeTableNames,
  purgeProjectAssociatedData,
};
