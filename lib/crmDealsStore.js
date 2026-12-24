'use strict';

/**
 * The CRM sales pipeline (SC-1141, CRM overhaul 3 of 7): board columns
 * ("stages") per CRM list, one card ("deal") per opportunity, and a record of
 * every arrival and move so the contact's timeline can show it.
 *
 * A deal is its OWN record (one person can have several), and names its
 * contact and its stage by id, never by a copy of a name (landmine 19).
 *
 * Supabase only: a data/*.json fallback would vanish on Vercel (landmine 6),
 * and a refusal comes back as `{ ok: false }`, never as the caller's input
 * (landmine 15). Every function returns `{ ok, status, data, error }`.
 * Both tenant columns are written on every row directly (landmine 12).
 */

const { nextId } = require('../routes/http');
const { sbQuery, tableConfig, isConfigured } = require('./supabase');
const { isMissingTable } = require('./missingTable');

const OUTCOMES = ['open', 'won', 'lost'];
const MAX_NAME = 80;
const MAX_STAGES = 12;
const MAX_TITLE = 200;
const NOT_SET_UP = 'The sales pipeline is not set up on this site yet';

/** The columns a new CRM list starts with. Each site can rename, add or remove them. */
const DEFAULT_STAGES = Object.freeze([
  { key: 'new', name: 'New lead', outcome: 'open' },
  { key: 'contacted', name: 'Contacted', outcome: 'open' },
  { key: 'proposal', name: 'Proposal sent', outcome: 'open' },
  { key: 'won', name: 'Won', outcome: 'won' },
  { key: 'lost', name: 'Lost', outcome: 'lost' },
]);

function tables() {
  const cfg = tableConfig();
  return {
    stages: cfg.crmDealStages || 'crm_deal_stages',
    deals: cfg.crmDeals || 'crm_deals',
    moves: cfg.crmDealMoves || 'crm_deal_moves',
  };
}
function text(v) { return String(v ?? '').trim(); }
function enc(v) { return encodeURIComponent(String(v)); }
function fail(status, error, extra = {}) { return { ok: false, status, error, data: null, ...extra }; }

function gate(scope) {
  if (!text(scope?.projectId)) return fail(400, 'No project is selected');
  if (!isConfigured()) return fail(503, 'Database is not configured');
  return null;
}

/** A failed database call as an envelope; a confirmed missing table says "not set up". */
function dbFailure(res, fallback) {
  if (isMissingTable(res.error, res.raw)) return fail(503, NOT_SET_UP, { notSetUp: true });
  return fail(res.status || 500, res.error || fallback);
}

function sanitizeStage(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: text(row.id),
    crmConfigId: text(row.crm_config_id),
    name: text(row.name),
    position: Number(row.position) || 0,
    outcome: OUTCOMES.includes(row.outcome) ? row.outcome : 'open',
  };
}

function sanitizeDeal(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: text(row.id),
    crmConfigId: text(row.crm_config_id),
    crmContactId: text(row.crm_contact_id),
    stageId: text(row.stage_id),
    title: text(row.title),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}

function sanitizeMove(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: text(row.id),
    dealId: text(row.deal_id),
    crmContactId: text(row.crm_contact_id),
    fromStageName: text(row.from_stage_name),
    toStageName: text(row.to_stage_name),
    note: text(row.note),
    createdBy: text(row.created_by),
    createdAt: text(row.created_at),
  };
}

function rowBase(scope) {
  return { project_id: text(scope.projectId), owner_user_id: text(scope.userId) };
}

function cleanName(input) {
  const name = text(input).replace(/\s+/g, ' ');
  if (!name) return { error: 'Give the column a name' };
  if (name.length > MAX_NAME) return { error: `A column name can be at most ${MAX_NAME} characters` };
  return { value: name };
}

// ── Stages ──────────────────────────────────────────────────────────────────

async function readStages(configId, scope) {
  const res = await sbQuery({
    table: tables().stages,
    query: `select=*&crm_config_id=eq.${enc(configId)}&project_id=eq.${enc(scope.projectId)}&order=position.asc,created_at.asc&limit=100`,
  });
  if (!res.ok) return dbFailure(res, 'Failed to read the pipeline columns');
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitizeStage).filter(Boolean) };
}

/**
 * The board's columns. A CRM list with none yet gets the default set, written
 * once — only after a CLEAN read that found nothing, so a database that could
 * not be asked never looks like "no columns" (landmine 15). The default ids
 * are fixed per list and the insert ignores duplicates, so two screens opening
 * at once cannot seed it twice.
 */
async function listStages(configId, scope) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const cid = text(configId);
  if (!cid) return fail(400, 'configId is required');
  const first = await readStages(cid, scope);
  if (!first.ok || first.data.length) return first;
  const rows = DEFAULT_STAGES.map((s, i) => ({
    id: `stg_${cid}_${s.key}`,
    ...rowBase(scope),
    crm_config_id: cid,
    name: s.name,
    position: i,
    outcome: s.outcome,
    created_at: new Date().toISOString(),
  }));
  const wrote = await sbQuery({
    method: 'POST',
    table: tables().stages,
    query: 'on_conflict=id',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: rows,
  });
  if (!wrote.ok) return dbFailure(wrote, 'Failed to set up the default pipeline columns');
  const again = await readStages(cid, scope);
  if (again.ok && !again.data.length) return fail(500, 'The default pipeline columns were written but could not be read back');
  return again;
}

async function getStage(stageId, scope) {
  const res = await sbQuery({
    table: tables().stages,
    query: `select=*&id=eq.${enc(text(stageId))}&project_id=eq.${enc(scope.projectId)}&limit=1`,
  });
  if (!res.ok) return dbFailure(res, 'Failed to read the pipeline column');
  const stage = sanitizeStage(Array.isArray(res.data) ? res.data[0] : null);
  return stage ? { ok: true, status: 200, data: stage } : fail(404, 'That column does not exist');
}

async function addStage(configId, input, scope) {
  const name = cleanName(input?.name);
  if (name.error) return fail(400, name.error);
  const outcome = text(input?.outcome) || 'open';
  if (!OUTCOMES.includes(outcome)) return fail(400, `outcome must be one of ${OUTCOMES.join(', ')}`);
  const refused = gate(scope);
  if (refused) return refused;
  const listed = await listStages(configId, scope);
  if (!listed.ok) return listed;
  if (listed.data.length >= MAX_STAGES) return fail(400, `A board can have at most ${MAX_STAGES} columns`);
  // New open columns go before Won and Lost, so the board still ends in its outcomes.
  const firstClosed = listed.data.find((s) => s.outcome !== 'open');
  const position = outcome === 'open' && firstClosed ? firstClosed.position : Math.max(-1, ...listed.data.map((s) => s.position)) + 1;
  if (outcome === 'open' && firstClosed) {
    for (const s of listed.data.filter((x) => x.position >= position)) {
      const bumped = await sbQuery({
        method: 'PATCH', table: tables().stages,
        query: `id=eq.${enc(s.id)}&project_id=eq.${enc(scope.projectId)}`,
        body: { position: s.position + 1 },
      });
      if (!bumped.ok) return dbFailure(bumped, 'Failed to make room for the new column');
    }
  }
  const row = {
    id: nextId('crmstage'),
    ...rowBase(scope),
    crm_config_id: text(configId),
    name: name.value,
    position,
    outcome,
    created_at: new Date().toISOString(),
  };
  const res = await sbQuery({ method: 'POST', table: tables().stages, query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) return dbFailure(res, 'Failed to add the column');
  const saved = sanitizeStage(Array.isArray(res.data) ? res.data[0] : res.data);
  return saved ? { ok: true, status: 201, data: saved } : fail(500, 'The column was written but could not be read back');
}

async function renameStage(stageId, input, scope) {
  const name = cleanName(input?.name);
  if (name.error) return fail(400, name.error);
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'PATCH', table: tables().stages,
    query: `id=eq.${enc(text(stageId))}&project_id=eq.${enc(scope.projectId)}&select=*`,
    headers: { Prefer: 'return=representation' },
    body: { name: name.value },
  });
  if (!res.ok) return dbFailure(res, 'Failed to rename the column');
  const saved = sanitizeStage(Array.isArray(res.data) ? res.data[0] : null);
  return saved ? { ok: true, status: 200, data: saved } : fail(404, 'That column does not exist');
}

async function deleteStage(stageId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const stage = await getStage(stageId, scope);
  if (!stage.ok) return stage;
  const used = await sbQuery({
    table: tables().deals,
    query: `select=id&stage_id=eq.${enc(stage.data.id)}&project_id=eq.${enc(scope.projectId)}&limit=1000`,
  });
  if (!used.ok) return dbFailure(used, 'Failed to check the column for cards');
  const count = Array.isArray(used.data) ? used.data.length : 0;
  if (count) return fail(409, `"${stage.data.name}" still holds ${count} card${count === 1 ? '' : 's'}. Move or remove them first.`);
  const siblings = await readStages(stage.data.crmConfigId, scope);
  if (!siblings.ok) return siblings;
  if (siblings.data.length <= 1) return fail(400, 'A board needs at least one column');
  const res = await sbQuery({
    method: 'DELETE', table: tables().stages,
    query: `id=eq.${enc(stage.data.id)}&project_id=eq.${enc(scope.projectId)}&select=id`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return dbFailure(res, 'Failed to delete the column');
  return { ok: true, status: 200, data: { deleted: true } };
}

// ── Deals ───────────────────────────────────────────────────────────────────

async function listDeals(configId, scope) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const res = await sbQuery({
    table: tables().deals,
    query: `select=*&crm_config_id=eq.${enc(text(configId))}&project_id=eq.${enc(scope.projectId)}&order=updated_at.desc&limit=2000`,
  });
  if (!res.ok) return { ...dbFailure(res, 'Failed to read the cards'), data: [] };
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitizeDeal).filter(Boolean) };
}

async function getDeal(dealId, scope) {
  const res = await sbQuery({
    table: tables().deals,
    query: `select=*&id=eq.${enc(text(dealId))}&project_id=eq.${enc(scope.projectId)}&limit=1`,
  });
  if (!res.ok) return dbFailure(res, 'Failed to read the card');
  const deal = sanitizeDeal(Array.isArray(res.data) ? res.data[0] : null);
  return deal ? { ok: true, status: 200, data: deal } : fail(404, 'That card does not exist');
}

/** Write one history row. Returns whether it was written; the card itself is already saved. */
async function recordMove(deal, fromName, toName, note, scope) {
  const res = await sbQuery({
    method: 'POST', table: tables().moves, query: 'select=id',
    headers: { Prefer: 'return=representation' },
    body: [{
      id: nextId('crmmove'),
      ...rowBase(scope),
      deal_id: deal.id,
      crm_contact_id: deal.crmContactId,
      from_stage_name: fromName,
      to_stage_name: toName,
      note: text(note).slice(0, 200),
      created_by: text(scope.userEmail),
      created_at: new Date().toISOString(),
    }],
  });
  if (!res.ok) console.error(`[crm pipeline] card ${deal.id} changed but its history entry was NOT written: ${res.error}`);
  return res.ok;
}

/**
 * Put a contact on the board. `stageId` blank means the first column. The
 * contact must already be this project's (the route proves it).
 */
async function createDeal(input, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const configId = text(input?.crmConfigId);
  const contactId = text(input?.crmContactId);
  if (!configId || !contactId) return fail(400, 'crmConfigId and crmContactId are required');
  const title = text(input?.title);
  if (title.length > MAX_TITLE) return fail(400, `A card title can be at most ${MAX_TITLE} characters`);
  const listed = await listStages(configId, scope);
  if (!listed.ok) return listed;
  const stage = text(input?.stageId) ? listed.data.find((s) => s.id === text(input.stageId)) : listed.data[0];
  if (!stage) return fail(400, 'That column does not exist on this board');
  const now = new Date().toISOString();
  const row = {
    id: nextId('crmdeal'),
    ...rowBase(scope),
    crm_config_id: configId,
    crm_contact_id: contactId,
    stage_id: stage.id,
    title,
    created_at: now,
    updated_at: now,
  };
  const res = await sbQuery({ method: 'POST', table: tables().deals, query: 'select=*', headers: { Prefer: 'return=representation' }, body: [row] });
  if (!res.ok) return dbFailure(res, 'Failed to add the card');
  const saved = sanitizeDeal(Array.isArray(res.data) ? res.data[0] : res.data);
  if (!saved) return fail(500, 'The card was written but could not be read back');
  const historyRecorded = await recordMove(saved, '', stage.name, input?.note || 'Added to the pipeline', scope);
  return { ok: true, status: 201, data: saved, historyRecorded };
}

async function moveDeal(dealId, stageId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const deal = await getDeal(dealId, scope);
  if (!deal.ok) return deal;
  const listed = await listStages(deal.data.crmConfigId, scope);
  if (!listed.ok) return listed;
  const to = listed.data.find((s) => s.id === text(stageId));
  if (!to) return fail(400, 'That column does not exist on this board');
  const from = listed.data.find((s) => s.id === deal.data.stageId);
  if (to.id === deal.data.stageId) return { ok: true, status: 200, data: deal.data, historyRecorded: true, unchanged: true };
  const res = await sbQuery({
    method: 'PATCH', table: tables().deals,
    query: `id=eq.${enc(deal.data.id)}&project_id=eq.${enc(scope.projectId)}&select=*`,
    headers: { Prefer: 'return=representation' },
    body: { stage_id: to.id, updated_at: new Date().toISOString() },
  });
  if (!res.ok) return dbFailure(res, 'Failed to move the card');
  const saved = sanitizeDeal(Array.isArray(res.data) ? res.data[0] : null);
  if (!saved) return fail(404, 'That card does not exist');
  const historyRecorded = await recordMove(saved, from ? from.name : 'a column that no longer exists', to.name, 'Moved by hand', scope);
  return { ok: true, status: 200, data: saved, historyRecorded };
}

/** `record: false` is for a card this same request just made and is undoing: nothing real happened to record. */
async function deleteDeal(dealId, scope, { record = true } = {}) {
  const refused = gate(scope);
  if (refused) return refused;
  const res = await sbQuery({
    method: 'DELETE', table: tables().deals,
    query: `id=eq.${enc(text(dealId))}&project_id=eq.${enc(scope.projectId)}&select=*`,
    headers: { Prefer: 'return=representation' },
  });
  if (!res.ok) return dbFailure(res, 'Failed to remove the card');
  if (!(Array.isArray(res.data) && res.data.length)) return fail(404, 'That card does not exist');
  // The line is built from the row the DELETE itself handed back, so there is no separate read to fail unseen.
  const card = record ? sanitizeDeal(res.data[0]) : null;
  if (card && card.crmContactId) {
    const changes = require('./crmChangesStore');
    const name = changes.shortTitle(card.title);
    await changes.recordEvent(card.crmContactId, {
      recordKind: 'deal', recordId: card.id, action: 'removed',
      summary: name ? `Removed the card "${name}" from the sales board` : "Removed this contact's card from the sales board",
    }, scope);
  }
  return { ok: true, status: 200, data: { deleted: true } };
}

/** Remove every card and history row a contact holds: called when the contact is deleted. */
async function deleteDealsForContact(contactId, scope) {
  const refused = gate(scope);
  if (refused) return refused;
  const id = text(contactId);
  let removed = 0;
  for (const table of [tables().deals, tables().moves]) {
    const res = await sbQuery({
      method: 'DELETE', table,
      query: `crm_contact_id=eq.${enc(id)}&project_id=eq.${enc(scope.projectId)}&select=id`,
      headers: { Prefer: 'return=representation' },
    });
    if (!res.ok) {
      if (isMissingTable(res.error, res.raw)) continue; // nothing was ever kept here
      return fail(res.status || 500, res.error || 'Failed to delete the pipeline cards');
    }
    if (table === tables().deals) removed = Array.isArray(res.data) ? res.data.length : 0;
  }
  return { ok: true, status: 200, data: { deleted: removed } };
}

/**
 * A form submission or a booking drops its contact on the board. Never throws
 * and never blocks the visitor: the contact is already saved. A contact that
 * already has a card is left alone, so a returning visitor does not pile up
 * duplicates. `stageId` is the form's chosen column (blank = first column; a
 * column that was deleted since falls back to the first, and says so in the
 * log). Returns { dropped, why } so the caller and the tests can see what happened.
 */
async function dropCardForContact({ crmConfigId, crmContactId, stageId, source }, scope) {
  try {
    if (!text(crmContactId) || !text(crmConfigId)) return { dropped: false, why: 'no contact' };
    const existing = await sbQuery({
      table: tables().deals,
      query: `select=id&crm_contact_id=eq.${enc(text(crmContactId))}&project_id=eq.${enc(scope.projectId)}&limit=1`,
    });
    if (!existing.ok) {
      if (!isMissingTable(existing.error, existing.raw)) console.error(`[crm pipeline] could not check ${crmContactId} for an existing card: ${existing.error}`);
      return { dropped: false, why: isMissingTable(existing.error, existing.raw) ? 'pipeline not set up' : 'could not read cards' };
    }
    if (Array.isArray(existing.data) && existing.data.length) return { dropped: false, why: 'already on the board' };
    const note = source ? `Arrived from ${source}` : 'Arrived from the site';
    let made = await createDeal({ crmConfigId, crmContactId, stageId, note }, { ...scope, userEmail: '' });
    // Retry in the first column only when the chosen column is truly gone, never on any other failure.
    if (!made.ok && text(stageId) && made.status === 400 && /does not exist on this board/.test(made.error || '')) {
      console.warn(`[crm pipeline] column ${stageId} is gone; placing ${crmContactId} in the first column`);
      made = await createDeal({ crmConfigId, crmContactId, note }, { ...scope, userEmail: '' });
    }
    if (!made.ok) {
      console.error(`[crm pipeline] could not add ${crmContactId} to the board: ${made.error}`);
      return { dropped: false, why: made.error };
    }
    // A double-clicked Submit can pass the check above twice. Re-check after the insert:
    // the oldest card for this contact stays, any later one removes itself.
    const after = await sbQuery({
      table: tables().deals,
      query: `select=id&crm_contact_id=eq.${enc(text(crmContactId))}&project_id=eq.${enc(scope.projectId)}&order=created_at.asc,id.asc&limit=2`,
    });
    if (after.ok && Array.isArray(after.data) && after.data.length > 1 && after.data[0].id !== made.data.id) {
      await deleteDeal(made.data.id, scope, { record: false });
      // createDeal already wrote an "Added to the pipeline" history row for this card; remove it
      // too, or the contact's History shows an arrival for a card that no longer exists.
      const undone = await sbQuery({
        method: 'DELETE', table: tables().moves,
        query: `deal_id=eq.${enc(made.data.id)}&project_id=eq.${enc(scope.projectId)}&select=id`,
        headers: { Prefer: 'return=representation' },
      });
      if (!undone.ok) console.error(`[crm pipeline] could not remove the history row of a duplicate card ${made.data.id}: ${undone.error}`);
      return { dropped: false, why: 'already on the board' };
    }
    return { dropped: true };
  } catch (err) {
    console.error('[crm pipeline] dropping a card threw:', err?.message || err);
    return { dropped: false, why: 'error' };
  }
}

async function listMovesForContact(contactId, scope, limit = 500) {
  const refused = gate(scope);
  if (refused) return { ...refused, data: [] };
  const cap = Math.max(1, Math.min(Number(limit) || 500, 2000));
  const res = await sbQuery({
    table: tables().moves,
    query: `select=*&crm_contact_id=eq.${enc(text(contactId))}&project_id=eq.${enc(scope.projectId)}&order=created_at.desc&limit=${cap}`,
  });
  if (!res.ok) return { ...dbFailure(res, 'Failed to read pipeline history'), data: [] };
  return { ok: true, status: 200, data: (Array.isArray(res.data) ? res.data : []).map(sanitizeMove).filter(Boolean) };
}

module.exports = {
  NOT_SET_UP, DEFAULT_STAGES, OUTCOMES, MAX_STAGES,
  listStages, addStage, renameStage, deleteStage,
  listDeals, createDeal, moveDeal, deleteDeal, deleteDealsForContact,
  dropCardForContact, listMovesForContact,
};
