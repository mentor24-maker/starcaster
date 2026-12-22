'use strict';

/**
 * Phoebe's door into StarCaster (SC-1007). The list of what she may do is
 * lib/phoebeDoor.js; this file is the gate and the handlers.
 *
 *   GET  /api/phoebe/projects              projects.read
 *   POST /api/phoebe/projects/<id>/domain  project.domain.set  { "domain": "..." }
 *   GET  /api/phoebe/projects/<id>/channels   project.channels.read   (SC-1008, read only)
 *   GET  /api/phoebe/projects/<id>/posts      project.posts.read
 *   GET  /api/phoebe/projects/<id>/campaigns  project.campaigns.read
 *   POST /api/phoebe/projects/<id>/posts      project.post.add  { channel, text, imageUrl?, imageAlt? } (SC-1009: a DRAFT)
 *   POST /api/phoebe/projects/<id>/campaigns  project.campaign.create  { name, description? } (SC-1010: a DRAFT, no segment)
 *   POST /api/phoebe/projects/<id>/campaigns/<campaignId>/posts  project.campaign.posts.add  { postIds: [...] }
 *   POST /api/phoebe/projects/<id>/campaigns/<campaignId>/schedule  project.campaign.schedule  { posts: [{ id, at }] } (SC-1012: at = "2026-12-21 09:00" in the project's timezone, or null to unschedule)
 *   POST /api/phoebe/projects/<id>/activity  project.activity.add  { items: [{ kind, url, title?, source?, seenAt?, channelName?, channelUrl?, tags?: [name] }] } (SC-1135: de-duplicated by URL by the store)
 *
 * PUBLIC by necessity (Phoebe has no StarCaster login), so routes/index.js
 * exempts the /api/phoebe/ prefix. That grants nothing by itself. In order:
 *   1. PHOEBE_DOOR_TOKEN unset                    -> 503, everything refused
 *   2. no/wrong `Authorization: Bearer <token>`   -> 401 (constant-time compare)
 *   3. PHOEBE_DOOR_USER_ID unset                  -> 503 (nobody to act as)
 *   4. a path/method not on the list              -> 404
 *   5. a listed ability not in PHOEBE_DOOR_ALLOWED -> 403, naming it
 * Every write goes through projectsStore.updateProjectForUser, so membership,
 * hostname checks, the duplicate check and the read-back all apply. Every call,
 * allowed or refused, leaves one activity_log row with actor `phoebe`. The key
 * is never in an answer or a log line.
 */

const crypto = require('crypto');
const { sendOk, sendErr, parseJsonBody } = require('./http');
const { checkLimit } = require('../lib/rateLimiter');
const door = require('../lib/phoebeDoor');
const rules = require('../lib/socialPostRules');
const campaignRules = require('../lib/campaignRules');
const { validate } = require('../lib/validate');
const { wallLocalToUtcIso, partsInTimeZone, isValidIanaTimeZone } = require('../lib/wallTimeUtc');

// updatePost throws StoreWriteError on a refused write. These loops report
// partial progress ("already moved: ...") when a write comes back empty, so a
// refusal is turned into that same empty answer here.
async function updateOrNull(store, id, patch, scope) {
  try {
    return await store.updatePost(id, patch, scope);
  } catch (error) {
    if (error?.name !== 'StoreWriteError') throw error;
    return null;
  }
}

const manifest = { id: 'phoebeDoor', label: 'Phoebe\'s door', prefixes: ['/api/phoebe'] };

// Swappable in tests only.
const deps = {
  projects: () => require('../lib/projectsStore'),
  connections: () => require('../lib/projectConnectionsStore'),
  facebook: () => require('../lib/projectSocialCredentialsStore'),
  posts: () => require('../lib/promoteSocialStore'),
  activity: () => require('../lib/activityItemsStore'),
  campaigns: () => require('../lib/store'),
  logActivity: (entry) => require('../lib/activityLog').logActivity(entry),
};

function hasDoorToken(req) {
  const expected = String(process.env.PHOEBE_DOOR_TOKEN || '').trim();
  const header = String(req?.headers?.authorization || '').trim();
  if (!expected || !/^Bearer\s/i.test(header)) return false;
  const given = header.replace(/^Bearer\s+/i, '').trim();
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

async function record(abilityId, projectId, outcome, why, extra = {}, actor = 'phoebe') {
  try {
    await deps.logActivity({
      action: `phoebe.${abilityId || 'unlisted'}`,
      actor,
      entityType: projectId ? 'project' : null,
      entityId: projectId || null,
      projectId: projectId || '',
      summary: `Phoebe ${outcome === 'allowed' ? 'did' : 'was refused'}: ${abilityId || 'an unlisted call'}${why ? ` (${why})` : ''}`,
      meta: { ability: abilityId || null, projectId: projectId || null, outcome, why: why || null, ...extra },
    });
  } catch { /* logging never breaks the call */ }
}

// Only the store's own sentences written for people reach Phoebe: a 403/404/409
// or the 400 for a bad hostname. Anything else (a 5xx or a 400 carrying raw
// PostgREST text) is replaced by a fixed sentence.
function safeStoreMessage(result, fallback = 'The domain was not saved') {
  const status = Number(result?.status) || 502;
  const text = result?.error ? String(result.error) : '';
  const written = [403, 404, 409].includes(status) || (status === 400 && /^domain must be a valid hostname/.test(text));
  return written && text ? text : fallback;
}

// `actor` is 'unknown' for calls refused before the key was proven: anyone on
// the internet can make those, so the log must not say Phoebe did.
async function refuse(res, status, message, code, abilityId, projectId, actor = 'phoebe') {
  await record(abilityId, projectId, 'refused', message, {}, actor);
  return sendErr(res, status, message, { code }), true;
}

const unreadable = (what, code, status) => ({ ok: false, status: Number(status) || 502, message: `The ${what} could not be read right now, so this is not an empty list`, code });

// Each answer is built field by field from named fields, never by passing a row
// through, because these tables sit next to encrypted tokens.
const READS = {
  async 'project.channels.read'(scope) {
    const res = await deps.connections().listConnections(500, scope);
    if (!res.ok) return unreadable('connected channels', 'CHANNELS_UNREADABLE', res.status);
    const connections = (Array.isArray(res.data) ? res.data : []).map((c) => ({
      provider: c.provider,
      accountLabel: c.accountLabel,
      status: c.status,
      expiresAt: c.expiresAt || '',
      lastVerifiedAt: c.lastVerifiedAt || '',
      lastError: c.lastError || '',
    }));
    let page = { connected: false, pageId: '', pageName: '', connectedAt: '' };
    try {
      const fb = deps.facebook();
      page = fb.publicFacebookPageSummary(await fb.getFacebookPage(scope.projectId));
    } catch { return unreadable('Facebook Page link', 'CHANNELS_UNREADABLE', 502); }
    return { ok: true, data: { connections, facebookPage: page }, why: `${connections.length} connection(s)` };
  },
  async 'project.posts.read'(scope) {
    const res = await deps.posts().listPostsResult(scope);
    if (!res.ok) return unreadable('posts', 'POSTS_UNREADABLE', res.status);
    const data = res.data.map((p) => ({
      id: p.id, channel: p.channel, campaignId: p.campaignId, text: p.text, status: p.status,
      scheduledFor: p.scheduledFor, publishedAt: p.publishedAt, error: p.error,
    }));
    return { ok: true, data, why: `${data.length} post(s)` };
  },
  async 'project.campaigns.read'(scope) {
    const store = deps.campaigns();
    const [camps, posts] = await Promise.all([store.listCampaigns(scope), deps.posts().listPostsResult(scope)]);
    if (!camps.ok) return unreadable('campaigns', 'CAMPAIGNS_UNREADABLE', camps.status);
    if (!posts.ok) return unreadable('posts behind the campaigns', 'POSTS_UNREADABLE', posts.status);
    const now = Date.now();
    const data = (Array.isArray(camps.data) ? camps.data : []).map((row) => {
      const c = store.rowToCampaign(row);
      const mine = posts.data.filter((p) => p.campaignId && p.campaignId === c.id);
      const scheduled = mine.filter((p) => p.status === 'scheduled');
      const upcoming = scheduled.map((p) => p.scheduledFor).filter((t) => t && new Date(t).getTime() >= now).sort();
      return {
        id: c.id, name: c.name, status: c.status,
        createdAt: c.createdAt || '',
        lastSentAt: c.lastSentAt || '',
        scheduled: scheduled.length,
        sent: mine.filter((p) => p.status === 'published' || p.status === 'sent').length,
        failed: mine.filter((p) => p.status === 'failed').length,
        nextFires: upcoming[0] || '',
      };
    });
    return { ok: true, data, why: `${data.length} campaign(s)` };
  },
};

// Writes. Each answers like a read: { ok, data, why } or { ok:false, status, message, code }.
const WRITES = {
  // A DRAFT: the sender only takes `scheduled` posts, so this never fires.
  async 'project.post.add'(scope, body) {
    const b = body && typeof body === 'object' ? body : {};
    const channel = String(b.channel || '').trim().toLowerCase();
    const text = String(b.text || '').trim();
    const bad = (message, code) => ({ ok: false, status: 400, message, code });
    const channelProblem = rules.unsendableChannelProblem(channel);
    if (channelProblem) return bad(channelProblem, 'CHANNEL_NOT_SENDABLE');
    const textProblem = rules.postTextProblem(channel, text);
    if (textProblem) return bad(textProblem, 'VALIDATION_ERROR');
    const res = await deps.posts().createPostResult({
      channel, text, status: 'draft',
      imageUrl: String(b.imageUrl || '').trim(),
      imageAlt: String(b.imageAlt || '').trim(),
    }, scope);
    if (!res.ok) return { ok: false, status: 502, message: 'The post was not saved', code: 'POST_NOT_SAVED' };
    const p = res.data;
    return {
      ok: true,
      status: 201,
      data: { id: p.id, channel: p.channel, text: p.text, status: p.status, imageUrl: p.imageUrl, imageAlt: p.imageAlt, createdAt: p.createdAt },
      why: `draft ${p.channel} post ${p.id}`,
    };
  },
  // A DRAFT campaign with no segment: nothing here can be sent as email.
  async 'project.campaign.create'(scope, body) {
    const b = body && typeof body === 'object' ? body : {};
    const input = campaignRules.socialCampaignInput(b.name, b.description);
    const v = validate(campaignRules.CAMPAIGN_CREATE_SCHEMA, input);
    if (!v.ok) return { ok: false, status: 400, message: v.errors[0], code: 'VALIDATION_ERROR' };
    const store = deps.campaigns();
    const res = await store.createCampaign({ id: `campaign_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, ...v.data, segmentId: null }, scope);
    const row = res.ok ? (Array.isArray(res.data) ? res.data[0] : res.data) : null;
    if (!row) return { ok: false, status: 502, message: 'The campaign was not saved', code: 'CAMPAIGN_NOT_SAVED' };
    const c = store.rowToCampaign(row);
    return { ok: true, status: 201, data: { id: c.id, name: c.name, status: c.status, createdAt: c.createdAt || '' }, why: `campaign ${c.id}` };
  },

  // A batch of captured items. The store owns de-duplication by URL and the
  // batch limit; this only adds the optional tag names, after the items exist.
  async 'project.activity.add'(scope, body) {
    const store = deps.activity();
    const bad = (status, message, code) => ({ ok: false, status, message, code });
    const items = Array.isArray(body?.items) ? body.items : null;
    if (!items || !items.length) return bad(400, 'Send a JSON body like { "items": [{ "kind": "video", "url": "https://...", "title": "...", "source": "youtube" }] }', 'ITEMS_REQUIRED');
    if (items.length > store.MAX_BATCH) return bad(400, `Send at most ${store.MAX_BATCH} items in one call; this was ${items.length}. Nothing was written.`, 'BATCH_TOO_LARGE');
    // Tag names are checked before anything is written, so a bad name leaves nothing behind.
    const tagUrls = new Map();
    for (const [i, item] of items.entries()) {
      if (!item || typeof item !== 'object' || item.tags === undefined) continue;
      if (!Array.isArray(item.tags)) return bad(400, `Item ${i}: tags must be a list of names. Nothing was written.`, 'TAGS_INVALID');
      const url = store.normalizeUrl(item.url);
      for (const raw of item.tags) {
        const checked = store.checkTagName(raw);
        if (checked.error) return bad(400, `Item ${i}: ${checked.error}. Nothing was written.`, 'TAGS_INVALID');
        if (!url.ok) continue;
        const key = checked.tag.toLowerCase();
        if (!tagUrls.has(key)) tagUrls.set(key, { name: checked.tag, urls: new Set() });
        tagUrls.get(key).urls.add(url.url);
      }
    }
    const added = await store.addItems(items, scope);
    if (!added.ok) return bad(Number(added.status) === 400 ? 400 : 502, Number(added.status) === 400 ? String(added.error) : 'The items were not saved', 'ACTIVITY_NOT_SAVED');
    let tagged = 0;
    if (tagUrls.size) {
      const ids = await store.idsByUrl([...tagUrls.values()].flatMap((t) => [...t.urls]), scope);
      if (!ids.ok) return bad(502, 'The items were saved but their tags were not (sending the same batch again is safe)', 'TAGS_NOT_SAVED');
      for (const { name, urls } of tagUrls.values()) {
        const itemIds = [...urls].map((u) => ids.data[u]).filter(Boolean);
        for (let at = 0; at < itemIds.length; at += 500) {
          const res = await store.changeTags({ itemIds: itemIds.slice(at, at + 500), add: [name] }, scope);
          if (!res.ok) return bad(502, 'The items were saved but their tags were not (sending the same batch again is safe)', 'TAGS_NOT_SAVED');
          tagged += res.data.tagged;
        }
      }
    }
    const d = added.data;
    return {
      ok: true, status: 200,
      data: { total: d.total, added: d.added, updated: d.updated, unchanged: d.unchanged, repeatsInBatch: d.repeatsInBatch, refused: d.refused, tagsAdded: tagged },
      why: `${d.added} added, ${d.updated} updated, ${d.refused.length} refused`,
    };
  },

  // Sets each draft post's campaign. All-or-nothing: every post is checked
  // before any is changed, and the first problem is named by id.
  async 'project.campaign.posts.add'(scope, body, params) {
    const campaignId = params[1];
    const bad = (status, message, code) => ({ ok: false, status, message, code });
    const ids = Array.isArray(body?.postIds) ? body.postIds.map((x) => String(x || '').trim()) : [];
    if (!ids.length || ids.some((x) => !x)) return bad(400, 'Send a JSON body like { "postIds": ["spost_..."] } naming the posts to put in the campaign', 'POST_IDS_REQUIRED');
    if (new Set(ids).size !== ids.length) return bad(400, 'postIds names the same post twice', 'POST_IDS_REPEATED');
    const camps = await deps.campaigns().listCampaigns(scope);
    if (!camps.ok) return unreadable('campaigns', 'CAMPAIGNS_UNREADABLE', camps.status);
    if (!(Array.isArray(camps.data) ? camps.data : []).some((r) => r && String(r.id) === String(campaignId))) {
      return bad(404, 'no such campaign in this project', 'NO_SUCH_CAMPAIGN');
    }
    const store = deps.posts();
    for (const id of ids) {
      const post = await store.getPost(id, scope);
      if (!post) return bad(404, `Post ${id} is not in this project`, 'NO_SUCH_POST');
      if (post.status !== 'draft') return bad(409, `Post ${id} is ${post.status}, not a draft, so it was left alone and nothing was changed`, 'POST_NOT_DRAFT');
    }
    const saved = [];
    for (const id of ids) {
      const back = await updateOrNull(store, id, { campaignId }, scope);
      if (!back || back.campaignId !== campaignId) {
        return bad(502, `Post ${id} could not be put in the campaign${saved.length ? ` (already moved: ${saved.map((p) => p.id).join(', ')})` : ''}`, 'POST_NOT_MOVED');
      }
      saved.push({ id: back.id, channel: back.channel, status: back.status, campaignId: back.campaignId });
    }
    return { ok: true, status: 200, data: saved, why: `${saved.length} post(s) into campaign ${campaignId}` };
  },
  // The step that makes a post fire. Every entry is checked (time, campaign,
  // status) before any post is changed, and the first problem is named by post
  // id, so a bad request changes nothing. Each change is then read back; if a
  // write fails part-way, the answer names the posts already changed.
  async 'project.campaign.schedule'(scope, body, params) {
    const campaignId = params[1];
    const bad = (status, message, code) => ({ ok: false, status, message, code });
    const entries = Array.isArray(body?.posts) ? body.posts : [];
    if (!entries.length || entries.some((e) => !e || typeof e !== 'object' || !String(e.id || '').trim())) {
      return bad(400, 'Send a JSON body like { "posts": [{ "id": "spost_...", "at": "2026-12-21 09:00" }] }; use "at": null to take a time away', 'SCHEDULE_REQUIRED');
    }
    const ids = entries.map((e) => String(e.id).trim());
    if (new Set(ids).size !== ids.length) return bad(400, 'posts names the same post twice', 'POST_IDS_REPEATED');
    const camps = await deps.campaigns().listCampaigns(scope);
    if (!camps.ok) return unreadable('campaigns', 'CAMPAIGNS_UNREADABLE', camps.status);
    if (!(Array.isArray(camps.data) ? camps.data : []).some((r) => r && String(r.id) === String(campaignId))) {
      return bad(404, 'no such campaign in this project', 'NO_SUCH_CAMPAIGN');
    }
    // The project's own timezone, or a refusal. Never a quiet 'UTC': a "09:00"
    // that meant Mountain would be saved as 2 AM Mountain and answered 200.
    const mineRes = await deps.projects().listProjectsForUser(scope.userId);
    if (!mineRes.ok) return bad(502, "the project's timezone could not be read, nothing was changed", 'TIMEZONE_UNREADABLE');
    const row = (Array.isArray(mineRes.data) ? mineRes.data : []).find((r) => r && String(r.id) === String(scope.projectId));
    const tz = String(row?.timezone || '').trim();
    if (!tz) return bad(502, "the project's timezone could not be read (it has none set), nothing was changed", 'TIMEZONE_UNREADABLE');
    if (!isValidIanaTimeZone(tz)) return bad(502, `the project's timezone "${tz}" is not a timezone name StarCaster knows, so nothing was changed`, 'TIMEZONE_INVALID');
    const store = deps.posts();
    const now = Date.now();
    const plan = [];
    for (const e of entries) {
      const id = String(e.id).trim();
      const post = await store.getPost(id, scope);
      if (!post) return bad(404, `Post ${id} is not in this project`, 'NO_SUCH_POST');
      if (String(post.campaignId || '') !== String(campaignId)) return bad(409, `Post ${id} is not in this campaign, so it was left alone and nothing was changed`, 'POST_NOT_IN_CAMPAIGN');
      if (post.status !== 'draft' && post.status !== 'scheduled') return bad(409, `Post ${id} is ${post.status}, so it was left alone and nothing was changed`, 'POST_NOT_SCHEDULABLE');
      if (e.at === null) {
        plan.push({ id, patch: { status: 'draft', scheduledFor: '', error: '' } });
        continue;
      }
      const wall = String(e.at ?? '').trim().replace(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/, '$1T$2');
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wall)) {
        return bad(400, `Post ${id}: "at" must be a clock time like "2026-12-21 09:00" in the project's timezone (${tz}), or null`, 'TIME_INVALID');
      }
      const iso = wallLocalToUtcIso(wall, tz);
      if (!iso) return bad(400, `Post ${id}: ${wall.replace('T', ' ')} does not exist in the project's timezone (${tz}), for example the hour skipped when clocks go forward. Nothing was changed`, 'TIME_INVALID');
      if (new Date(iso).getTime() <= now) return bad(400, `Post ${id}: ${wall.replace('T', ' ')} (${tz}) is in the past, so it was left a draft and nothing was changed`, 'TIME_IN_PAST');
      plan.push({ id, patch: { status: 'scheduled', scheduledFor: iso, error: '' } });
    }
    const saved = [];
    for (const { id, patch } of plan) {
      const back = await updateOrNull(store, id, patch, scope);
      const wantTime = patch.scheduledFor ? new Date(patch.scheduledFor).getTime() : null;
      const confirmed = back && back.status === patch.status
        && (wantTime === null ? !back.scheduledFor : new Date(back.scheduledFor).getTime() === wantTime);
      if (!confirmed) {
        return bad(502, `Post ${id} could not be ${patch.status === 'scheduled' ? 'scheduled' : 'unscheduled'}${saved.length ? ` (already changed: ${saved.map((p) => p.id).join(', ')})` : ''}`, 'POST_NOT_SCHEDULED');
      }
      const p = back.scheduledFor ? partsInTimeZone(new Date(back.scheduledFor).getTime(), tz) : null;
      const pad = (n) => String(n).padStart(2, '0');
      saved.push({
        id: back.id, channel: back.channel, status: back.status,
        scheduledFor: back.scheduledFor || '',
        at: p ? `${p.y}-${pad(p.mo)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}` : '',
        timezone: tz,
      });
    }
    return { ok: true, status: 200, data: saved, why: `${saved.filter((p) => p.status === 'scheduled').length} scheduled, ${saved.filter((p) => p.status === 'draft').length} unscheduled in campaign ${campaignId}` };
  },
};

async function handle(req, res, pathname, method) {
  if (!String(pathname || '').startsWith(door.PREFIX)) return false;
  const verb = String(method || '').toUpperCase();

  // The dispatcher already counted the global limit; only the door's own one here.
  if (checkLimit(req, res, 'phoebeDoor')) return true;

  if (!String(process.env.PHOEBE_DOOR_TOKEN || '').trim()) {
    return refuse(res, 503, 'Phoebe\'s door is closed: PHOEBE_DOOR_TOKEN is not set', 'DOOR_CLOSED', null, null, 'unknown');
  }
  if (!hasDoorToken(req)) return refuse(res, 401, 'Not authenticated', 'AUTH_REQUIRED', null, null, 'unknown');

  const userId = String(process.env.PHOEBE_DOOR_USER_ID || '').trim();
  if (!userId) {
    return refuse(res, 503, 'Phoebe\'s door has no one to act as: PHOEBE_DOOR_USER_ID is not set', 'DOOR_NO_USER', null, null);
  }

  const hit = door.matchAbility(verb, pathname);
  if (!hit) return refuse(res, 404, `Phoebe's door has no ${verb} ${pathname}`, 'NOT_ON_THE_LIST', null, null);

  const { ability, params } = hit;
  const projectId = params[0] || null;
  if (!door.allowedAbilities().has(ability.id)) {
    return refuse(res, 403, `Phoebe may not ${ability.id} yet: it is not turned on in PHOEBE_DOOR_ALLOWED`, 'NOT_TURNED_ON', ability.id, projectId);
  }

  const projects = deps.projects();

  if (ability.id === 'projects.read') {
    const result = await projects.listProjectsForUser(userId);
    if (!result.ok) return refuse(res, result.status || 502, safeStoreMessage(result, 'Could not read the projects'), 'PROJECTS_UNREADABLE', ability.id, null);
    const data = (Array.isArray(result.data) ? result.data : []).map((p) => ({ id: p.id, name: p.name, domain: p.domain || '' }));
    await record(ability.id, null, 'allowed', `${data.length} project(s)`);
    return sendOk(res, 200, data), true;
  }

  if (ability.id === 'project.domain.set') {
    let body;
    try { body = await parseJsonBody(req); } catch { body = null; }
    if (!body || typeof body !== 'object' || typeof body.domain !== 'string' || !body.domain.trim()) {
      // "set" never means "clear": an empty domain would take a live site off its address.
      return refuse(res, 400, 'Send a JSON body like { "domain": "example.com" } with a domain in it. This ability sets a domain; it cannot clear one.', 'DOMAIN_REQUIRED', ability.id, projectId);
    }
    // Check the CLEANED value: "https://", "www.", "/x" and ":443" all clean to
    // "", which the store would save as a cleared domain.
    if (!projects.normalizeDomain(body.domain)) {
      return refuse(res, 400, 'That is not a domain: nothing is left once the scheme, "www.", path and port are removed. This ability sets a domain; it cannot clear one.', 'DOMAIN_REQUIRED', ability.id, projectId);
    }
    const result = await projects.updateProjectForUser(projectId, { domain: body.domain }, userId, { nameDomainHolder: true, platformAdmin: true });
    if (!result.ok) return refuse(res, result.status || 502, safeStoreMessage(result), 'DOMAIN_NOT_SAVED', ability.id, projectId);
    const saved = { id: result.data.id, name: result.data.name, domain: result.data.domain || '' };
    await record(ability.id, projectId, 'allowed', `domain is now ${saved.domain || '(empty)'}`);
    return sendOk(res, 200, saved), true;
  }

  if (READS[ability.id] || WRITES[ability.id]) {
    // Only projects Dane's user belongs to: any other id reads nothing.
    const mine = await projects.listProjectsForUser(userId);
    if (!mine.ok) return refuse(res, mine.status || 502, 'Could not read the projects', 'PROJECTS_UNREADABLE', ability.id, projectId);
    if (!(Array.isArray(mine.data) ? mine.data : []).some((p) => p && String(p.id) === String(projectId))) {
      return refuse(res, 404, 'no such project for Phoebe', 'NO_SUCH_PROJECT', ability.id, projectId);
    }
    const scope = { projectId, userId };
    let out;
    if (WRITES[ability.id]) {
      let body;
      try { body = await parseJsonBody(req); } catch { body = null; }
      out = await WRITES[ability.id](scope, body, params);
    } else {
      out = await READS[ability.id](scope);
    }
    if (!out.ok) return refuse(res, out.status || 502, out.message, out.code, ability.id, projectId);
    await record(ability.id, projectId, 'allowed', out.why);
    return sendOk(res, out.status || 200, out.data), true;
  }

  return refuse(res, 404, `Phoebe's door has no handler for ${ability.id}`, 'NOT_ON_THE_LIST', ability.id, projectId);
}

module.exports = { handle, manifest, hasDoorToken, deps };
