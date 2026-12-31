'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { ChatJournal } = require('./chat-journal.cjs');
const { ChatUsage } = require('./chat-usage.cjs');
const { DEFAULT_BUDGET } = require('./chat-maintenance.cjs');
const { tokens, LIMITS } = require('./chat-policy.cjs');
const { rpcDiagnostic } = require('./chat-transport.cjs');

const fail = code => { throw Object.assign(new Error(code), { code }); };
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const nativeIdentifier = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\0\r\n]/.test(value);
const OUTPUT_ERRORS = new Set(['CHAT_GENERATION_OUTPUT', 'CHAT_GENERATION_OUTPUT_BUDGET', 'CHAT_GENERATION_SCHEMA']);
const errorCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(value) ? value : null;
function generationLocator(value = {}) {
  return Object.fromEntries(['threadId', 'turnId', 'requestId'].filter(key => nativeIdentifier(value[key])).map(key => [key, value[key]]));
}
function readGenerationOwnedThreads(projectRoot, { fs } = {}) {
  const journal = new ChatJournal(projectRoot, { fs }), job = journal.read('memory/maintenance/workflow.jsonl');
  if (!job?.id) return [];
  const task = journal.read(`memory/maintenance/generation/${identifier(job.id)}.jsonl`);
  if (!task) return [];
  if (task.schema !== 'codex-maid-generation/1' || task.id !== job.id || !task.batches) fail('CHAT_GENERATION_LEDGER_INVALID');
  return [...new Set(Object.values(task.batches).map(batch => batch.locator?.threadId || batch.threadId).filter(nativeIdentifier))].map(threadId => ({ threadId, projectRoot }));
}
function identifier(value) { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) fail('CHAT_GENERATION_ID'); return value; }
function validate(value, schema, depth = 0) {
  if (!schema || depth > 32) fail('CHAT_GENERATION_SCHEMA');
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('CHAT_GENERATION_OUTPUT');
    const properties = schema.properties || {};
    if (Object.keys(value).some(key => !Object.hasOwn(properties, key)) || (schema.required || []).some(key => !Object.hasOwn(value, key))) fail('CHAT_GENERATION_OUTPUT');
    for (const [key, item] of Object.entries(value)) validate(item, properties[key], depth + 1);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length < (schema.minItems || 0) || value.length > (schema.maxItems ?? 10000)) fail('CHAT_GENERATION_OUTPUT');
    for (const item of value) validate(item, schema.items, depth + 1);
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || value.length < (schema.minLength || 0) || value.length > (schema.maxLength ?? 1000000)) fail('CHAT_GENERATION_OUTPUT');
  } else if (schema.type === 'boolean') { if (typeof value !== 'boolean') fail('CHAT_GENERATION_OUTPUT'); }
  else if (schema.type === 'integer') { if (!Number.isSafeInteger(value)) fail('CHAT_GENERATION_OUTPUT'); }
  else if (schema.type === 'number') { if (!Number.isFinite(value)) fail('CHAT_GENERATION_OUTPUT'); }
  else if (schema.type === 'null') { if (value !== null) fail('CHAT_GENERATION_OUTPUT'); }
  else fail('CHAT_GENERATION_SCHEMA');
  if (schema.enum && !schema.enum.includes(value)) fail('CHAT_GENERATION_OUTPUT');
  return value;
}
function safeUsage(value) {
  const output = {};
  for (const key of ['inputTokens', 'cachedInputTokens', 'outputTokens', 'reasoningOutputTokens', 'totalTokens']) if (Number.isSafeInteger(value?.[key]) && value[key] >= 0) output[key] = value[key];
  return output;
}

// All model work goes through the dedicated runtime. This ledger contains
// reservations/identities, never prompts, source bodies or protocol events.
class ChatGeneration {
  constructor({ runtime, projectRoot, fs, measure, countTokens = measure, model = 'gpt-6.1-sol', effort = 'medium', clock = Date.now, monotonic = () => Number(process.hrtime.bigint()) / 1e6, limits = DEFAULT_BUDGET, onProgress = () => {}, usageLedger } = {}) {
    if (typeof runtime?.generate !== 'function' || typeof countTokens !== 'function') fail('CHAT_GENERATION_DEPENDENCY');
    this.runtime = runtime; this.journal = new ChatJournal(projectRoot, { fs }); this.countTokens = countTokens;
    this.usageLedger = usageLedger || new ChatUsage({projectRoot,fs,clock});
    this.model = model; this.effort = effort; this.clock = clock; this.monotonic = monotonic; this.limits = { ...DEFAULT_BUDGET, ...limits }; this.onProgress = onProgress;
    for (const key of ['calls', 'input', 'output', 'activeMs']) if (!Number.isSafeInteger(this.limits[key]) || this.limits[key] < 1) fail('CHAT_GENERATION_LIMITS');
    this.controllers = new Map(); this.stopped = false;
  }
  _path(id) { return `memory/maintenance/generation/${identifier(id)}.jsonl`; }
  task(id) {
    const task = this.journal.read(this._path(id));
    if (task && (task.schema !== 'codex-maid-generation/1' || task.id !== id || !task.used || !task.batches || !task.limits)) fail('CHAT_GENERATION_LEDGER_INVALID');
    return task;
  }
  begin({ id = randomUUID(), sourceWatermark, operationWatermark = 0 } = {}) {
    identifier(id);
    if (typeof sourceWatermark !== 'string' || !sourceWatermark || !Number.isSafeInteger(operationWatermark)) fail('CHAT_GENERATION_BASELINE');
    return this.journal.locked('memory/maintenance/generation.lock', () => {
      const old = this.task(id);
      if (old) { if (old.sourceWatermark !== sourceWatermark) fail('CHAT_GENERATION_BASELINE'); return old; }
      const task = { schema: 'codex-maid-generation/1', id, sourceWatermark, operationWatermark, model: this.model, effort: this.effort, timePolicy: 'until-stopped',
        limits: this.limits, used: { calls: 0, input: 0, output: 0, activeMs: 0 }, batches: {}, createdAt: this.clock() };
      this.journal.write(this._path(id), task); return task;
    });
  }
  beginContinuation({ id, previousTaskId, authorization } = {}) {
    identifier(id); identifier(previousTaskId);
    if (id === previousTaskId || authorization !== 'explicit-legacy-maintenance-retry') fail('CHAT_GENERATION_CONTINUATION_AUTHORIZATION');
    return this.journal.locked('memory/maintenance/generation.lock', () => {
      const previous = this.task(previousTaskId), batches = Object.values(previous?.batches || {}), batch = batches[0];
      if (!previous || previous.retryOf || batches.length !== 1 || batch.status !== 'unknown' || batch.stage !== 'memory' || batch.attempts !== 1 ||
          batch.outputSchema || batch.artifact || Object.keys(batch.locator || {}).length || batch.threadId || batch.turnId || batch.requestId || previous.used.calls !== 1 ||
          typeof previous.sourceWatermark !== 'string' || !previous.sourceWatermark || !Number.isSafeInteger(previous.operationWatermark)) fail('CHAT_GENERATION_CONTINUATION_UNAVAILABLE');
      for (const key of ['calls', 'input', 'output', 'activeMs']) if (!Number.isSafeInteger(previous.used[key]) || previous.used[key] < 0 || !Number.isSafeInteger(previous.limits[key]) || previous.limits[key] < 1) fail('CHAT_GENERATION_LEDGER_INVALID');
      const receiptPath = `memory/maintenance/generation-continuations/${previousTaskId}.jsonl`, receipt = this.journal.read(receiptPath);
      if (receipt && (receipt.schema !== 'codex-maid-generation-continuation/1' || receipt.previousTaskId !== previousTaskId || receipt.taskId !== id || receipt.authorization !== authorization)) fail('CHAT_GENERATION_CONTINUATION_EXISTS');
      const existing = this.task(id);
      if (existing) {
        if (!receipt || existing.retryOf !== previousTaskId || existing.authorization !== authorization) fail('CHAT_GENERATION_CONTINUATION_EXISTS');
        return existing;
      }
      const authorizedAt = receipt?.authorizedAt || this.clock();
      // Reserve the predecessor's entire charge. Its unknown batch and original
      // bytes remain untouched; this is an explicitly authorized additional call.
      const task = { schema: 'codex-maid-generation/1', id, sourceWatermark: previous.sourceWatermark, operationWatermark: previous.operationWatermark,
        model: this.model, effort: this.effort, limits: clone(previous.limits), used: clone(previous.used), batches: {}, createdAt: this.clock(),
        retryOf: previousTaskId, retryDepth: 0, authorization, authorizedAt, timePolicy: 'until-stopped' };
      // Claim the one continuation before writing its ledger. A crash here can
      // resume this same ID, but cannot authorize another ID or a retry chain.
      if (!receipt) this.journal.write(receiptPath, { schema: 'codex-maid-generation-continuation/1', previousTaskId, taskId: id, authorization, authorizedAt });
      this.journal.write(this._path(id), task); return task;
    });
  }
  beginFollowup({ id, previousTaskId, authorization = 'explicit-maintenance-retry' } = {}) {
    identifier(id); identifier(previousTaskId);
    if (id === previousTaskId || authorization !== 'explicit-maintenance-retry') fail('CHAT_GENERATION_CONTINUATION_AUTHORIZATION');
    return this.journal.locked('memory/maintenance/generation.lock', () => {
      const previous = this.task(previousTaskId), batches = Object.values(previous?.batches || {}), batch = batches[0];
      if (!previous || !previous.retryOf || (previous.retryDepth ?? 0) !== 0 || batches.length !== 1 || batch.status !== 'unknown' || batch.stage !== 'memory' ||
          batch.attempts !== 1 || !batch.outputSchema || batch.artifact || !batch.locator?.threadId || !batch.locator?.requestId || batch.locator.turnId ||
          previous.used.calls < 1 || !Number.isSafeInteger(previous.operationWatermark)) fail('CHAT_GENERATION_FOLLOWUP_UNAVAILABLE');
      for (const key of ['calls', 'input', 'output', 'activeMs']) if (!Number.isSafeInteger(previous.used[key]) || previous.used[key] < 0 || !Number.isSafeInteger(previous.limits[key]) || previous.limits[key] < 1) fail('CHAT_GENERATION_LEDGER_INVALID');
      const receiptPath = `memory/maintenance/generation-continuations/${previousTaskId}.jsonl`, receipt = this.journal.read(receiptPath);
      if (receipt && (receipt.schema !== 'codex-maid-generation-continuation/1' || receipt.previousTaskId !== previousTaskId || receipt.taskId !== id || receipt.authorization !== authorization)) fail('CHAT_GENERATION_CONTINUATION_EXISTS');
      const existing = this.task(id);
      if (existing) {
        if (!receipt || existing.retryOf !== previousTaskId || existing.retryDepth !== 1 || existing.authorization !== authorization) fail('CHAT_GENERATION_CONTINUATION_EXISTS');
        return existing;
      }
      const authorizedAt = receipt?.authorizedAt || this.clock();
      const task = { schema: 'codex-maid-generation/1', id, sourceWatermark: previous.sourceWatermark, operationWatermark: previous.operationWatermark,
        model: this.model, effort: this.effort, limits: clone(previous.limits), used: clone(previous.used), batches: {}, createdAt: this.clock(),
        retryOf: previousTaskId, retryDepth: 1, authorization, authorizedAt, timePolicy: 'until-stopped' };
      if (!receipt) this.journal.write(receiptPath, { schema: 'codex-maid-generation-continuation/1', previousTaskId, taskId: id, authorization, authorizedAt });
      this.journal.write(this._path(id), task); return task;
    });
  }
  stop() { this.stopped = true; for (const controller of this.controllers.values()) controller.abort(); }
  resume() { this.stopped = false; }
  getOwnedThreads(taskId) {
    const task = this.task(taskId);
    return [...new Set(Object.values(task?.batches || {}).map(batch => batch.locator?.threadId || batch.threadId).filter(nativeIdentifier))].map(threadId => ({ threadId, projectRoot: this.journal.root }));
  }
  _saveLocator(taskId, batchId, value, usageRecordId) {
    const incoming = generationLocator(value);
    return this.journal.locked('memory/maintenance/generation.lock', () => {
      const task = this.task(taskId), batch = task?.batches[batchId];
      if (!batch) fail('CHAT_GENERATION_TASK_MISSING');
      const previous = generationLocator({ ...batch, ...batch.locator });
      if (Object.keys(incoming).some(key => previous[key] && previous[key] !== incoming[key])) fail('CHAT_GENERATION_LOCATOR_CHANGED');
      batch.locator = { ...previous, ...incoming };
      if (usageRecordId) batch.usageRecordId = usageRecordId;
      this.journal.write(this._path(taskId), task); return batch.locator;
    });
  }
  _recoveryLocator(batch) {
    const locator = generationLocator({ ...batch, ...batch.locator });
    locator.freshThread = batch.freshThread === true;
    // Older usage rows contain one-way hashes, not native IDs. Match only
    // already-owned metadata; never enumerate conversations to guess an ID.
    if (/^[a-f0-9]{64}$/.test(batch.usageRecordId || '')) {
      const usage = this.journal.read(`memory/usage/requests/${batch.usageRecordId}.jsonl`);
      if (usage?.schema === 'codex-maid-usage/1' && usage.id === batch.usageRecordId && usage.kind === 'maintenance') {
        locator.freshThread ||= usage.freshThread === true;
        if (/^[a-f0-9]{64}$/.test(usage.threadKey || '')) locator.threadKey = usage.threadKey;
        if (/^[a-f0-9]{64}$/.test(usage.turnKey || '')) locator.turnKey = usage.turnKey;
        if (!locator.threadId && /^[a-f0-9]{64}$/.test(usage.threadKey || '')) {
          const metadata = this.runtime.recoveryMetadata?.(), candidates = (metadata?.ownedThreads || []).filter(entry => nativeIdentifier(entry.threadId) && createHash('sha256').update(entry.threadId).digest('hex') === usage.threadKey);
          if (candidates.length === 1) locator.threadId = candidates[0].threadId;
        }
      }
    }
    return locator;
  }
  async _reconcileBatch(taskId, batchId, { outputSchema, signal } = {}) {
    const batch = this.task(taskId)?.batches[batchId];
    if (!batch || !['unknown', 'inflight'].includes(batch.status)) return { batchId, status: batch?.status };
    if (this.controllers.has(`${taskId}/${batchId}`)) return { batchId, status: 'unknown', reason: 'generation-running' };
    if (signal?.aborted) fail('CHAT_MAINTENANCE_STOPPED');
    const schema = outputSchema || batch.outputSchema, locator = this._recoveryLocator(batch);
    if (!schema) return { batchId, status: 'unknown', reason: 'output-schema-required' };
    if (!locator.threadId && !locator.threadKey || !locator.turnId && !locator.requestId && !locator.turnKey && !locator.freshThread) return { batchId, status: 'unknown', reason: 'execution-locator-unavailable' };
    if (typeof this.runtime.reconcileGeneration !== 'function') return { batchId, status: 'unknown', reason: 'native-reconciliation-unavailable' };
    let result;
    try { result = await this.runtime.reconcileGeneration(locator, { signal }); }
    catch (error) { return { batchId, status: 'unknown', reason: errorCode(error.code) || 'native-reconciliation-unavailable' }; }
    if (!result || !['completed', 'failed', 'cancelled', 'interrupted', 'not-executed'].includes(result.status)) return { batchId, status: 'unknown', reason: 'terminal-not-confirmed' };
    this._saveLocator(taskId, batchId, result, batch.usageRecordId);
    try {
      this.reconcile({ taskId, batchId, status: result.status, finalText: result.finalText, outputSchema: schema });
      return { batchId, status: result.status };
    } catch (error) {
      if (!OUTPUT_ERRORS.has(error.code) && !(error instanceof SyntaxError)) throw error;
      this.journal.locked('memory/maintenance/generation.lock', () => {
        const task = this.task(taskId), current = task.batches[batchId];
        current.status = 'invalid-output'; current.reason = error.code || 'CHAT_GENERATION_OUTPUT'; current.finishedAt = this.clock();
        this.journal.write(this._path(taskId), task);
      });
      this.usageLedger.settle(batch.usageRecordId, { status: 'invalid-output' });
      return { batchId, status: 'invalid-output' };
    }
  }
  async reconcileTask(taskId, { signal } = {}) {
    const task = this.task(taskId), result = { resolved: [], unresolved: [], invalid: [] };
    for (const [batchId, batch] of Object.entries(task?.batches || {})) if (['unknown', 'inflight'].includes(batch.status)) {
      const checked = await this._reconcileBatch(taskId, batchId, { signal });
      if (checked.status === 'unknown') result.unresolved.push({ batchId, reason: checked.reason });
      else if (checked.status === 'invalid-output') result.invalid.push(batchId);
      else result.resolved.push(batchId);
    }
    return result;
  }
  output(taskId, batchId) {
    const task = this.task(taskId), candidates = [task?.batches[`${batchId}-repair`], task?.batches[batchId]], batch = candidates.find(value => value?.status === 'completed');
    if (!batch?.artifact) fail('CHAT_GENERATION_RESULT_MISSING');
    const output = this.journal.read(batch.artifact)?.output;
    if (batch.outputDigest && fingerprint(output) !== batch.outputDigest) fail('CHAT_GENERATION_RESULT_CHANGED');
    return clone(output);
  }
  async request({ taskId, batchId, stage, instructions, input, outputSchema, providerOutputSchema, maxOutputTokens = LIMITS.node, inputLimit = LIMITS.sourceBatch, signal } = {}) {
    identifier(taskId); identifier(batchId);
    if (this.stopped || signal?.aborted) fail('CHAT_MAINTENANCE_STOPPED');
    if (typeof instructions !== 'string' || !instructions || !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > LIMITS.node) fail('CHAT_GENERATION_INPUT');
    const serializedInput = typeof input === 'string' ? input : JSON.stringify(input);
    const envelope = { instructions, input: serializedInput, outputSchema }, inputCount = tokens(providerOutputSchema ? { ...envelope, outputSchema: providerOutputSchema } : envelope, this.countTokens);
    if (inputCount > inputLimit) fail('CHAT_GENERATION_INPUT_BUDGET');
    const digest = fingerprint({ envelope, maxOutputTokens, model: this.model, effort: this.effort });
    const prior = this.task(taskId)?.batches[batchId];
    if (prior && prior.fingerprint === digest && ['inflight', 'unknown'].includes(prior.status)) await this._reconcileBatch(taskId, batchId, { outputSchema, signal });
    const reservation = this.journal.locked('memory/maintenance/generation.lock', () => {
      const task = this.task(taskId); if (!task) fail('CHAT_GENERATION_TASK_MISSING');
      const old = task.batches[batchId];
      if (old && old.fingerprint !== digest) fail('CHAT_GENERATION_BATCH_CHANGED');
      if (old?.status === 'completed') return { reuse: true, artifact: old.artifact };
      if (old?.status === 'invalid-output') fail(OUTPUT_ERRORS.has(old.reason) ? old.reason : 'CHAT_GENERATION_OUTPUT');
      if (old && ['inflight', 'unknown'].includes(old.status)) fail('CHAT_EXECUTION_UNKNOWN');
      if (Object.values(task.batches).some(batch => ['inflight', 'unknown'].includes(batch.status))) fail('CHAT_GENERATION_SERIAL_ONLY');
      if ((old?.attempts || 0) >= 2 || task.used.calls + 1 > task.limits.calls || task.used.input + inputCount > task.limits.input ||
          task.used.output + maxOutputTokens > task.limits.output) fail('CHAT_GENERATION_TASK_BUDGET');
      const batch = { fingerprint: digest, stage, status: 'inflight', attempts: (old?.attempts || 0) + 1, input: inputCount, output: maxOutputTokens, outputSchema: clone(outputSchema), freshThread: true, locator: { requestId: randomUUID() }, startedAt: this.clock() };
      task.batches[batchId] = batch; task.used.calls++; task.used.input += inputCount; task.used.output += maxOutputTokens; task.timePolicy = 'until-stopped';
      this.journal.write(this._path(taskId), task); return { reuse: false, attempt: batch.attempts };
    });
    if (reservation.reuse) { const output = this.output(taskId, batchId); validate(output, outputSchema); if (tokens(output, this.countTokens) > maxOutputTokens) fail('CHAT_GENERATION_OUTPUT_BUDGET'); return { status: 'completed', output, reused: true }; }
    const controller = new AbortController(), key = `${taskId}/${batchId}`; this.controllers.set(key, controller);
    const usageId = this.usageLedger.begin({id:key+'/'+reservation.attempt,kind:'maintenance',stage,model:this.model,effort:this.effort,freshThread:true});
    this._saveLocator(taskId, batchId, {}, usageId);
    const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
    const started = this.monotonic();
    this.onProgress({ taskId, stage, batchId, status: 'running' });
    let result, output, status = 'unknown', usageExecutionState, failureCode, failureDiagnostic;
    try {
      result = await this.runtime.generate({ projectRoot: this.journal.root, purpose: 'maintenance', model: this.model, effort: this.effort,
        instructions, input: serializedInput, outputSchema: providerOutputSchema || outputSchema, maxOutputTokens, signal: controller.signal, waitForCompletion: true,
        mandatoryMaintenance: ['memory', 'tree', 'handoff', 'validate', 'load'].includes(stage), requestId: this.task(taskId).batches[batchId].locator.requestId,
        onEvent:event=>{if(event.type==='locator'){this._saveLocator(taskId,batchId,event,usageId);this.usageLedger.bind(usageId,{...event,freshThread:true});this.onProgress({taskId,stage,batchId,status:'running',phase:event.turnId?'generating':'preparing'});}else if(event.type==='usage')this.usageLedger.observe({id:usageId,...event});} });
      status = result?.status;
      if (status !== 'completed') { if (!['failed', 'cancelled', 'interrupted'].includes(status)) status = 'unknown'; fail(status === 'unknown' ? 'CHAT_EXECUTION_UNKNOWN' : status === 'interrupted' ? 'CHAT_GENERATION_INTERRUPTED' : status === 'cancelled' ? 'CHAT_MAINTENANCE_STOPPED' : 'CHAT_GENERATION_FAILED'); }
      try { output = validate(JSON.parse(result.finalText), outputSchema); if (tokens(output, this.countTokens) > maxOutputTokens) fail('CHAT_GENERATION_OUTPUT_BUDGET'); }
      catch (error) { status = 'invalid-output'; throw error; }
      return { status: 'completed', output, reused: false, usage: safeUsage(result.usage) };
    } catch (error) {
      if (error.locator) this._saveLocator(taskId, batchId, error.locator, usageId);
      usageExecutionState = error.executionState;
      failureCode = errorCode(error.code) || (error instanceof SyntaxError ? 'CHAT_GENERATION_OUTPUT' : undefined);
      failureDiagnostic = rpcDiagnostic({}, error.rpcMethod, error.nativeCode);
      if (OUTPUT_ERRORS.has(failureCode) && error.executionState === 'terminal') status = 'invalid-output';
      if (error.executionState === 'not-executed') status = 'failed';
      if (error.executionState === 'unknown') status = 'unknown';
      // V8 JSON errors can quote the returned model text. Never pass that
      // diagnostic through IPC or retain it in the maintenance state.
      if (error instanceof SyntaxError) fail('CHAT_GENERATION_OUTPUT');
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort); this.controllers.delete(key);
      this.journal.locked('memory/maintenance/generation.lock', () => {
        const task = this.task(taskId), batch = task.batches[batchId];
        const elapsed = this.monotonic() - started;
        if (Number.isFinite(elapsed) && elapsed >= 0) task.used.activeMs += Math.ceil(elapsed);
        batch.status = status; batch.finishedAt = this.clock(); batch.usage = safeUsage(result?.usage); batch.usageRecordId = usageId;
        if (failureCode) batch.reason = failureCode;
        if (failureDiagnostic?.rpcMethod) {
          batch.rpcMethod = failureDiagnostic.rpcMethod;
          batch.failureStage = batch.rpcMethod === 'turn/start' ? 'turn-dispatch' : batch.rpcMethod === 'thread/start' ? 'thread-creation' : 'native-preflight';
        }
        if (Number.isSafeInteger(failureDiagnostic?.nativeCode)) batch.nativeCode = failureDiagnostic.nativeCode;
        if (output && status === 'completed') {
          const artifact = `memory/maintenance/results/${taskId}-${batchId}.jsonl`;
          this.journal.write(artifact, { output }); batch.artifact = artifact; batch.outputDigest = fingerprint(output);
        }
        if (typeof result?.threadId === 'string') batch.threadId = result.threadId;
        if (typeof result?.requestId === 'string') batch.requestId = result.requestId;
        if (typeof result?.turnId === 'string') batch.turnId = result.turnId;
        if (result) batch.locator = { ...batch.locator, ...generationLocator(result) };
        this.journal.write(this._path(taskId), task);
      });
      this.usageLedger.settle(usageId,{status:usageExecutionState==='not-executed'?'not-executed':status,tokens:result?.usage,threadId:result?.threadId,turnId:result?.turnId});
      this.onProgress({ taskId, stage, batchId, status });
    }
  }
  // Only an explicit native reconciliation can resolve an interrupted dispatch.
  reconcile({ taskId, batchId, status, finalText, outputSchema } = {}) {
    if (!['completed', 'failed', 'cancelled', 'interrupted', 'not-executed'].includes(status)) fail('CHAT_GENERATION_RECONCILE');
    return this.journal.locked('memory/maintenance/generation.lock', () => {
      const task = this.task(taskId), batch = task?.batches[batchId];
      if (!batch || !['unknown', 'inflight'].includes(batch.status)) fail('CHAT_GENERATION_RECONCILE');
      if (status === 'completed') {
        let parsed;
        try { parsed = JSON.parse(finalText); } catch { fail('CHAT_GENERATION_OUTPUT'); }
        const output = validate(parsed, outputSchema);
        if (tokens(output, this.countTokens) > batch.output) fail('CHAT_GENERATION_OUTPUT_BUDGET');
        batch.artifact = `memory/maintenance/results/${taskId}-${batchId}.jsonl`; this.journal.write(batch.artifact, { output }); batch.outputDigest = fingerprint(output);
      }
      batch.status = status; batch.finishedAt = this.clock(); delete batch.reason;
      this.journal.write(this._path(taskId), task); this.usageLedger.settle(batch.usageRecordId,{status}); return clone(batch);
    });
  }
}
module.exports = { ChatGeneration, validate, fingerprint, safeUsage, readGenerationOwnedThreads };
