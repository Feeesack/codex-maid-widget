'use strict';

// The ledger and both renderers share one definition of an observed quota.
// Times are Unix seconds. A clock belongs only to the window that reported it.
(function expose(root) {
  const timestamp = value => Number.isFinite(value) && value > 0 && value <= 253402300799 ? value : null;
  const percentage = value => Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  const duration = value => Number.isSafeInteger(value) && value > 0 ? value : null;

  function remaining(window) {
    const amount = percentage(window?.remainingPercent), used = percentage(window?.usedPercent);
    return amount === null && used !== null ? 100 - used : amount;
  }
  function formatPercent(value) {
    if (percentage(value) === null) return '--';
    // Subtracting 99.9 used from 100 can leave 0.09999999999999432.
    if (value > 0 && value < 0.1 - 100 * Number.EPSILON) return '<0.1';
    if (value > 99.9 && value < 100) return '>99.9';
    const rounded = Number(value.toFixed(1));
    return value < 20 && rounded === 20 ? '<20' : String(rounded);
  }
  function deadline(value, minutes, observedAt) {
    if (timestamp(value) === null || duration(minutes) === null || timestamp(observedAt) === null) return null;
    // Accept a just-expired window and the app-server's minute of clock skew.
    const span = minutes * 60;
    return value >= observedAt - span && value <= observedAt + span + 60 ? value : null;
  }
  function period(window, observedAt, now, paused = false) {
    if (!window) return null;
    const minutes = duration(window.windowDurationMins);
    const reset = deadline(window.resetsAt, minutes, observedAt);
    const amount = remaining(window);
    const seconds = paused || reset === null ? null : Math.max(0, Math.ceil(reset - now));
    const percent = reset !== null && reset <= now ? null : amount;
    return { minutes, reset, seconds, percent, known: reset !== null || amount !== null };
  }
  function pair(bucket, observedAt, now, paused = false) {
    const primary = period(bucket?.primary, observedAt, now, paused);
    const secondary = period(bucket?.secondary, observedAt, now, paused);
    // A time-only primary is still meaningful. Never splice its reset together
    // with a different window's amount.
    if (!primary?.known && secondary?.known) return { first:secondary, second:null, promoted:true };
    return { first:primary, second:secondary, promoted:false };
  }

  function selectWindow(buckets, minutes = 300) {
    if (!Array.isArray(buckets)) return null;
    const candidates = [];
    for (const bucket of buckets.slice(0, 100)) {
      if (!bucket || typeof bucket !== 'object') continue;
      const bucketId = typeof bucket.id === 'string' ? bucket.id.slice(0, 160) : '';
      for (const kind of ['primary', 'secondary']) {
        const window = bucket[kind];
        if (window && typeof window === 'object' && window.windowDurationMins === minutes) {
          candidates.push({ bucketId, kind, window });
        }
      }
    }
    // The general Codex bucket wins, followed by a stable bucket/slot order.
    // Match the exact duration: weekly and five-hour quotas never substitute.
    candidates.sort((a, b) => Number(b.bucketId === 'codex') - Number(a.bucketId === 'codex') ||
      (a.bucketId < b.bucketId ? -1 : a.bucketId > b.bucketId ? 1 : 0) ||
      Number(a.kind === 'secondary') - Number(b.kind === 'secondary'));
    return candidates[0]?.window || null;
  }

  const api = Object.freeze({ timestamp, percentage, remaining, formatPercent, deadline, period, pair, selectWindow });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MaidQuotaWindow = api;
})(globalThis);
