'use strict';

/** The most any import request may ask for (SC-1104). Larger numbers are lowered. */
const CAP_CEILINGS = Object.freeze({
  maxPages: 500,
  maxDepth: 8,
  maxBrowserSeconds: 3600,
  maxTotalAssetBytes: 2 * 1024 * 1024 * 1024,
  maxSingleAssetBytes: 200 * 1024 * 1024,
  pageTimeoutMs: 120 * 1000,
});

/** Names of the caps a request asked for above the ceiling, so the answer can say so. */
function capsLowered(raw) {
  const lowered = [];
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(CAP_CEILINGS)) {
      const value = Number(raw[key]);
      if (Number.isFinite(value) && value > 0 && Math.floor(value) > CAP_CEILINGS[key]) lowered.push(key);
    }
  }
  return lowered;
}

module.exports = { CAP_CEILINGS, capsLowered };
