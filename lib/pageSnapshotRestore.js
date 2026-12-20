'use strict';

/**
 * Restore the pages of a saved page archive, a few at a time (SC-1040).
 *
 * Two things the route used to get wrong: it opened one database write per
 * page all at once (a 300-page archive meant 300 writes in the same instant,
 * the load that exhausted the disk budget on 2026-08-17), and it answered 200
 * "restored 0" even when every page had failed.
 */

const RESTORE_CONCURRENCY = 5;

/**
 * @param {Array} pages            pages stored in the archive
 * @param {Function} updatePage    async (id, page) => { ok, status?, error? }
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, restored: number, failed: number, results: Array, message: string }>}
 */
async function restorePagesFromSnapshot(pages, updatePage, opts = {}) {
  const list = Array.isArray(pages) ? pages : [];
  const limit = Math.max(1, Number(opts.limit) || RESTORE_CONCURRENCY);
  const results = new Array(list.length);
  let next = 0;

  async function worker() {
    while (next < list.length) {
      const index = next++;
      const snapPage = list[index] || {};
      const id = String(snapPage.id || '');
      if (!id) {
        results[index] = { id, ok: false, status: 400, error: 'missing id' };
        continue;
      }
      try {
        const res = await updatePage(id, snapPage);
        results[index] = {
          id,
          name: snapPage.name,
          ok: Boolean(res && res.ok),
          status: res && res.status ? res.status : null,
          error: res && res.ok ? null : (res && res.error) || 'Could not write the page',
        };
      } catch (err) {
        results[index] = { id, name: snapPage.name, ok: false, status: 500, error: (err && err.message) || 'Could not write the page' };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));

  const restored = results.filter((r) => r.ok).length;
  const failed = results.length - restored;

  if (list.length === 0) {
    return { ok: true, status: 200, restored: 0, failed: 0, results, message: 'This archive was empty, so no pages were restored.' };
  }
  if (restored === 0) {
    const first = results.find((r) => !r.ok);
    const status = first && first.status && first.status >= 400 ? first.status : 502;
    return {
      ok: false,
      status,
      restored: 0,
      failed,
      results,
      message: `No pages were restored: all ${failed} failed. First reason: ${first.error}`,
    };
  }
  if (failed > 0) {
    const first = results.find((r) => !r.ok);
    return { ok: true, status: 200, restored, failed, results, message: `Restored ${restored} page(s); ${failed} failed. First reason: ${first.error}` };
  }
  return { ok: true, status: 200, restored, failed: 0, results, message: `Restored ${restored} page(s).` };
}

module.exports = { restorePagesFromSnapshot, RESTORE_CONCURRENCY };
