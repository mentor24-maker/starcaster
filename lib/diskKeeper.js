'use strict';

/**
 * The Mini's disk keeper — the decision half (SC-988).
 *
 * WHY IT EXISTS. Reel Spinner's worker refuses to take in a recording when less
 * than 50 GB is free. On 2026-12-11 the Mini sat below that three times in one
 * day, and each time an agent session cleared space by hand. Measured cause:
 * macOS keeps an hourly local Time Machine snapshot, and each one holds every
 * block deleted or rewritten since (Docker's disk is rewritten constantly), so
 * three snapshots held 14.9 GiB.
 *
 * WHAT IT DECIDES. Pure function, no disk and no tmutil, so a test can cover
 * every branch: given free bytes and the floor, say what to do. The thing that
 * calls `tmutil` is scripts/disk_keeper.mjs.
 *
 * NEVER A SECOND COPY OF THE FLOOR: the caller passes the worker's own
 * resolved floor (workers/studio/ingest.js).
 */

const GIB = 1024 * 1024 * 1024;
const DEFAULT_MARGIN_BYTES = 20 * GIB;

/**
 * @param {{ freeBytes: number|null, floorBytes: number, marginBytes?: number }} input
 * @returns {{ action: 'nothing'|'thin'|'cannot-tell', thresholdBytes?: number, needBytes?: number, why: string }}
 */
function decide({ freeBytes, floorBytes, marginBytes = DEFAULT_MARGIN_BYTES }) {
  if (typeof freeBytes !== 'number' || !Number.isFinite(freeBytes) || freeBytes < 0) {
    return { action: 'cannot-tell', why: 'the free space on the disk could not be read' };
  }
  if (typeof floorBytes !== 'number' || !Number.isFinite(floorBytes) || floorBytes < 0) {
    return { action: 'cannot-tell', why: 'the floor could not be read' };
  }
  const thresholdBytes = floorBytes + marginBytes;
  if (freeBytes >= thresholdBytes) {
    return { action: 'nothing', thresholdBytes, needBytes: 0, why: 'free space is above the margin' };
  }
  return {
    action: 'thin',
    thresholdBytes,
    needBytes: Math.ceil(thresholdBytes - freeBytes),
    why: 'free space is below the margin',
  };
}

/** The verdict after a run: 0 at or above the floor, 1 still below it. */
function verdictAfter({ freeBytes, floorBytes }) {
  if (typeof freeBytes !== 'number' || !Number.isFinite(freeBytes)) return 2;
  return freeBytes >= floorBytes ? 0 : 1;
}

const gb = (n) => (n / GIB).toFixed(1);

module.exports = { GIB, DEFAULT_MARGIN_BYTES, decide, verdictAfter, gb };
