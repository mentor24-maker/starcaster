'use strict';

/**
 * Reads the usage rows that name a recording (SC-969) for one project. The
 * arithmetic is lib/studioRecordingCost.js. `llm_tokens` rows are never pruned
 * (lib/usageLogRetention.js), so a recording's cost stays.
 *
 * Every function returns the `{ ok, status, data }` envelope.
 */

const { sbQuery, tableConfig } = require('./supabase');
const { costByRecording } = require('./studioRecordingCost');

/**
 * Tracking began this day (midnight Mountain): no row before it names a
 * recording, so the read starts there (the index is on created_at) and a file
 * added earlier reads "not tracked before" it.
 */
const FIRST_POSSIBLE = '2026-12-09T07:00:00Z';
const PAGE = 1000;
const MAX_PAGES = 10;

async function readRecordingCosts(scope = null, { query = sbQuery } = {}) {
  const projectId = String(scope?.projectId || '').trim();
  if (!projectId) return { ok: false, status: 400, error: 'A project is needed to read what each recording cost' };
  const table = tableConfig().observeUsageLogs;
  const rows = [];
  let truncated = true;
  // Paged by where the last page ended, never by offset: a call written between
  // two reads would shift every offset and be counted twice.
  let after = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await query({
      method: 'GET',
      table,
      schema: 'public',
      query: `select=id,provider,metadata,created_at&project_id=eq.${encodeURIComponent(projectId)}`
        + `&usage_type=eq.llm_tokens&created_at=gte.${encodeURIComponent(FIRST_POSSIBLE)}`
        + `&metadata->>source_id=not.is.null&order=created_at.desc,id.desc&limit=${PAGE}${after}`,
    });
    if (!res.ok) return { ok: false, status: res.status || 500, error: String(res.error?.message || res.error || 'the usage log did not answer') };
    if (!Array.isArray(res.data)) return { ok: false, status: 502, error: 'The usage log answered with something that is not a list' };
    rows.push(...res.data);
    if (res.data.length < PAGE) { truncated = false; break; }
    const last = res.data[res.data.length - 1];
    const at = encodeURIComponent(last.created_at);
    after = `&or=(created_at.lt.${at},and(created_at.eq.${at},id.lt.${encodeURIComponent(last.id)}))`;
  }
  return { ok: true, status: 200, data: { ...costByRecording(rows), since: FIRST_POSSIBLE, truncated } };
}

/**
 * Put each recording's file name on the Observe summary's rows. A name that
 * cannot be read leaves '' and the screen shows the id, never drops the row.
 */
async function nameRecordings(list, scope, { listSources } = {}) {
  if (!Array.isArray(list) || !list.length) return [];
  const read = await (listSources || require('./videoSourcesStore').listSources)(1000, scope);
  const { fileNameOf } = require('./studioFootage');
  const names = new Map((read.ok ? read.data : []).map((s) => [String(s.id).toLowerCase(), fileNameOf(s)]));
  return list.map((row) => ({ ...row, fileName: names.get(row.sourceId) || '' }));
}

module.exports = { readRecordingCosts, nameRecordings, FIRST_POSSIBLE };
