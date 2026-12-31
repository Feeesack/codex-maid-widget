'use strict';
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { ChatJournal } = require('./chat-journal.cjs');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const modules = new Set(['persona', 'userView', 'facts']);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value);

// Automatic processing history, scoped to this project. Rejected proposals
// retain their immutable source artifact; they never create a user work queue.
class ChatMemoryReviews {
  constructor({ projectRoot, memory, fs: io = fs, clock = Date.now } = {}) {
    this.journal = new ChatJournal(projectRoot, { fs: io }); this.memory = memory; this.io = io; this.clock = clock;
  }
  _records() {
    const marker = this.journal.file('memory/maintenance/reviews/.listing');
    if (!marker) return [];
    const directory = require('node:path').dirname(marker);
    if (!this.io.existsSync(directory)) return [];
    const records = [];
    for (const name of this.io.readdirSync(directory).filter(name => /^[A-Za-z0-9_-]+-\d+\.jsonl$/.test(name)).sort()) {
      const report = this.journal.read(`memory/maintenance/reviews/${name}`);
      if (report?.schema !== 'codex-maid-extraction-review/1' || !identifier(report.taskId) || !identifier(report.batchId) || !Array.isArray(report.review)) fail('CHAT_REVIEW_INVALID');
      const suffix = name.slice(report.taskId.length);
      if (!name.startsWith(`${report.taskId}-`) || !new RegExp(`^-\\d+\\.jsonl$`).test(suffix)) fail('CHAT_REVIEW_INVALID');
      const batchIndex = Number(suffix.slice(1, -6));
      // A prepared report is not proof that its memory transaction committed.
      const receipt = this.memory.operationReceipt(`${report.taskId}-m${batchIndex}`);
      if (!receipt) continue;
      if (report.mode === 'automatic' && receipt.decisionDigest !== report.decisionDigest) fail('CHAT_REVIEW_INVALID');
      for (const item of report.mode === 'automatic' ? report.decisions || report.review : report.review) {
        if (!['accepted', 'skipped', 'normalized', 'deferred', 'conflict'].includes(item.disposition)) fail('CHAT_REVIEW_INVALID');
        if (!Number.isSafeInteger(item.index) || item.index < 0 || item.index > 255 || !modules.has(item.module) || typeof item.reason !== 'string' || item.reason.length > 160) fail('CHAT_REVIEW_INVALID');
        const reviewId = digest({ taskId: report.taskId, batchId: report.batchId, index: item.index });
        const decision = this.journal.read(`memory/maintenance/review-decisions/${reviewId}.jsonl`);
        if (decision && (decision.reviewId !== reviewId || !['dismissed', 'automatic-skipped', 'automatic-reconciled'].includes(decision.decision))) fail('CHAT_REVIEW_INVALID');
        const resolved = report.mode === 'automatic' || ['accepted', 'normalized'].includes(item.disposition) || decision?.decision?.startsWith('automatic-');
        const resolution = item.disposition === 'accepted' ? 'applied' : item.disposition === 'normalized' ? 'normalized' :
          /^(?:invalid-|unresolved-|missing-)/.test(item.reason) ? 'ignored' : 'kept-current';
        records.push({ reviewId, module: item.module, reason: item.reason, disposition: item.disposition,
          status: resolved ? 'resolved' : decision ? 'dismissed' : 'pending', resolution, report, item });
      }
    }
    return records;
  }
  reconcile() {
    // Older versions left protected or obsolete proposals for a human to
    // approve. Finish those decisions locally without another model request.
    const restored = this.memory.reconcileCheckpointConflicts?.() || { restored: 0 };
    let resolved = 0;
    for (const item of this._records().filter(item => item.status === 'pending')) {
      this.journal.write(`memory/maintenance/review-decisions/${item.reviewId}.jsonl`, {
        schema: 'codex-maid-review-decision/1', reviewId: item.reviewId,
        decision: item.disposition === 'conflict' ? 'automatic-reconciled' : 'automatic-skipped',
        policy: 'automatic-memory/1', reason: item.reason, at: this.clock()
      });
      resolved++;
    }
    return { resolved, restored: restored.restored };
  }
  summary() {
    this.reconcile();
    const items = this._records();
    return { available: true, automatic: true, pending: 0, deferred: 0, conflicts: 0,
      applied: items.filter(item => ['applied', 'normalized'].includes(item.resolution)).length,
      skipped: items.filter(item => ['kept-current', 'ignored'].includes(item.resolution)).length,
      normalized: items.filter(item => item.resolution === 'normalized').length };
  }
  list({ offset = 0, limit = 30 } = {}) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail('CHAT_INPUT_INVALID');
    this.reconcile();
    const records = this._records(), items = records.slice(offset, offset + limit).map(({ report, item, ...metadata }) => metadata);
    return { items, total: records.length, offset, nextOffset: offset + items.length < records.length ? offset + items.length : null };
  }
  _find(reviewId) {
    if (typeof reviewId !== 'string' || !/^[a-f0-9]{64}$/.test(reviewId)) fail('CHAT_INPUT_INVALID');
    this.reconcile();
    const item = this._records().find(item => item.reviewId === reviewId);
    if (!item) fail('CHAT_REVIEW_MISSING');
    return item;
  }
  read({ reviewId } = {}) {
    const item = this._find(reviewId), { report } = item;
    const ledger = this.journal.read(`memory/maintenance/generation/${report.taskId}.jsonl`);
    if (ledger?.schema !== 'codex-maid-generation/1' || ledger.id !== report.taskId) fail('CHAT_REVIEW_INVALID');
    const batch = [ledger.batches?.[`${report.batchId}-repair`], ledger.batches?.[report.batchId]].find(batch => batch?.status === 'completed');
    if (!batch?.artifact || batch.artifact !== report.artifact) fail('CHAT_REVIEW_INVALID');
    const output = this.journal.read(batch.artifact)?.output;
    if (!output || batch.outputDigest && digest(output) !== batch.outputDigest) fail('CHAT_GENERATION_RESULT_CHANGED');
    const change = output.changes?.[item.item.index];
    if (!change || change.module !== item.module || typeof change.payload !== 'string') fail('CHAT_REVIEW_INVALID');
    let proposal; try { proposal = JSON.parse(change.payload); } catch { proposal = { unparsed: true, raw: change.payload }; }
    const snapshot = this.memory.getModule(item.module), targetId = proposal?.id || proposal?.entry?.id;
    const current = proposal?.names ? { names: snapshot.names } : { entry: snapshot.entries.find(entry => entry.id === targetId) || null };
    if (current.entry?.checkpointConflict?.previousRef) {
      const previousRef = current.entry.checkpointConflict.previousRef;
      for (const revision of this.memory.history(item.module, { entryId: current.entry.id, limit: 100 }).revisions) {
        const entry = this.memory.revision(item.module, revision.revision).snapshot.entries.find(entry => `${entry.id}@${entry.rev}` === previousRef);
        if (entry) { current.previousEntry = entry; current.authority = 'conflict-not-current'; break; }
      }
    }
    return { reviewId, module: item.module, reason: item.reason, disposition: item.disposition, status: item.status, resolution: item.resolution, current, proposal,
      sources: Array.isArray(change.refs) ? change.refs : [] };
  }
  dismiss({ reviewId } = {}) {
    const item = this._find(reviewId);
    if (item.status === 'resolved') return { reviewId, status: 'resolved', memoryUnchanged: true };
    const relative = `memory/maintenance/review-decisions/${reviewId}.jsonl`;
    if (item.status !== 'dismissed') this.journal.write(relative, { schema: 'codex-maid-review-decision/1', reviewId, decision: 'dismissed', at: this.clock() }, { exclusive: true });
    return { reviewId, status: 'dismissed', memoryUnchanged: true };
  }
}
module.exports = { ChatMemoryReviews };
