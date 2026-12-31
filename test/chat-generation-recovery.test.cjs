'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { EventEmitter } = require('node:events');
const schema = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false };
for (const variant of ['..', '../macos']) {
  const { ChatGeneration, readGenerationOwnedThreads } = require(path.join(__dirname, variant, 'src/chat-generation.cjs'));
  const { ChatRuntime } = require(path.join(__dirname, variant, 'src/chat-runtime.cjs'));
  function fixture(t, runtime) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maid-维护恢复 custom '));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const worker = new ChatGeneration({ projectRoot: root, runtime, countTokens: value => Buffer.byteLength(value) });
    worker.begin({ id: 'task', sourceWatermark: 'synthetic-source' });
    const request = { taskId: 'task', batchId: 'one', stage: 'memory', instructions: 'Synthetic extraction only.', input: 'synthetic-source', outputSchema: schema, maxOutputTokens: 1000 };
    return { root, worker, request };
  }
  test(variant + ': a lost acknowledgement persists its exact locator and reuses a confirmed terminal without another generation', async t => {
    let calls = 0, reads = 0, requestId;
    const runtime = { generate: async input => {
      calls++; requestId = input.requestId;
      input.onEvent({ type: 'locator', threadId: 'synthetic-maintenance', requestId });
      input.onEvent({ type: 'locator', threadId: 'synthetic-maintenance', turnId: 'synthetic-turn', requestId });
      throw Object.assign(new Error('Synthetic disconnect'), { executionState: 'unknown', locator: { threadId: 'synthetic-maintenance', turnId: 'synthetic-turn', requestId } });
    }, reconcileGeneration: async locator => {
      reads++; assert.equal(locator.threadId, 'synthetic-maintenance'); assert.equal(locator.turnId, 'synthetic-turn'); assert.equal(locator.requestId, requestId);
      return { ...locator, status: 'completed', finalText: '{"text":"recovered"}' };
    } };
    const { root, worker, request } = fixture(t, runtime);
    await assert.rejects(worker.request(request), { executionState: 'unknown' });
    const batch = worker.task('task').batches.one;
    assert.equal(batch.locator.turnId, 'synthetic-turn'); assert.deepEqual(batch.outputSchema, schema); assert.ok(batch.usageRecordId);
    worker.journal.write('memory/maintenance/workflow.jsonl', { id: 'task' });
    assert.deepEqual(readGenerationOwnedThreads(root), [{ threadId: 'synthetic-maintenance', projectRoot: root }]);
    const reopened = new ChatGeneration({ projectRoot: root, runtime, countTokens: value => Buffer.byteLength(value) });
    assert.deepEqual(await reopened.reconcileTask('task'), { resolved: ['one'], unresolved: [], invalid: [] });
    assert.equal((await reopened.request(request)).output.text, 'recovered'); assert.equal(calls, 1); assert.equal(reads, 1);
    assert.equal(reopened.usageLedger.list({}).summary.requests, 1);
  });
  test(variant + ': invalid final JSON remains an output error, while a confirmed interruption remains terminal', async t => {
    let calls = 0;
    const { worker, request } = fixture(t, { generate: async () => { calls++; return { status: 'completed', finalText: 'invalid synthetic JSON' }; } });
    await assert.rejects(worker.request(request), { code: 'CHAT_GENERATION_OUTPUT' });
    await assert.rejects(worker.request(request), { code: 'CHAT_GENERATION_OUTPUT' });
    assert.equal(worker.task('task').batches.one.status, 'invalid-output'); assert.equal(calls, 1);
    worker.runtime.generate = async () => ({ status: 'interrupted', finalText: '' });
    await assert.rejects(worker.request({ ...request, batchId: 'interrupted' }), { code: 'CHAT_GENERATION_INTERRUPTED' });
    assert.equal(worker.task('task').batches.interrupted.status, 'interrupted');
  });
  test(variant + ': legacy hashed usage metadata is matched only against owned identities and waits for the original schema', async t => {
    let calls = 0, reads = 0;
    const runtime = { generate: async input => {
      calls++; input.onEvent({ type: 'locator', threadId: 'synthetic-owned', turnId: 'synthetic-turn' });
      throw Object.assign(new Error('Synthetic offline'), { executionState: 'unknown' });
    }, recoveryMetadata: () => ({ ownedThreads: [{ threadId: 'synthetic-owned' }, { threadId: 'unrelated' }] }), reconcileGeneration: async locator => {
      reads++; assert.equal(locator.threadId, 'synthetic-owned'); assert.match(locator.turnKey, /^[a-f0-9]{64}$/);
      return { status: 'completed', threadId: 'synthetic-owned', turnId: 'synthetic-turn', finalText: '{"text":"legacy recovered"}' };
    } };
    const { worker, request } = fixture(t, runtime);
    await assert.rejects(worker.request(request));
    const task = worker.task('task'); delete task.batches.one.locator; delete task.batches.one.outputSchema; delete task.batches.one.freshThread;
    worker.journal.write('memory/maintenance/generation/task.jsonl', task);
    assert.deepEqual((await worker.reconcileTask('task')).unresolved, [{ batchId: 'one', reason: 'output-schema-required' }]);
    assert.equal(reads, 0); assert.equal((await worker.request(request)).output.text, 'legacy recovered'); assert.equal(calls, 1); assert.equal(reads, 1);
  });
  test(variant + ': unresolved maintenance never authorizes another paid request or invents missing locators', async t => {
    let calls = 0;
    const { worker, request } = fixture(t, { generate: async () => { calls++; throw Object.assign(new Error('Synthetic unknown'), { executionState: 'unknown' }); } });
    await assert.rejects(worker.request(request));
    await assert.rejects(worker.request(request), { code: 'CHAT_EXECUTION_UNKNOWN' });
    assert.equal(calls, 1); assert.equal(worker.task('task').used.calls, 1);
    assert.deepEqual((await worker.reconcileTask('task')).unresolved, [{ batchId: 'one', reason: 'execution-locator-unavailable' }]);
  });
  test(variant + ': a failed continuation gets one bounded follow-up without releasing the old budget or allowing a third branch', async t => {
    const { worker, root } = fixture(t, { generate: async () => ({ status: 'unknown' }) });
    const task = worker.task('task'), batch = task.batches.one = { stage: 'memory', status: 'unknown', attempts: 1, input: 10, output: 100, startedAt: 1, finishedAt: 2 };
    batch.stage = 'memory'; batch.status = 'unknown'; batch.attempts = 1; batch.outputSchema = schema; batch.locator = { threadId: 'synthetic-thread', requestId: 'synthetic-request' }; batch.reason = 'RPC_ERROR';
    task.used = { calls: 2, input: 20, output: 200, activeMs: 2 }; task.retryOf = 'legacy-task'; task.retryDepth = 0;
    worker.journal.write('memory/maintenance/generation/task.jsonl', task);
    const before = structuredClone(worker.task('task').used), follow = worker.beginFollowup({ id: 'followup-task', previousTaskId: 'task' });
    assert.equal(follow.retryOf, 'task'); assert.equal(follow.retryDepth, 1); assert.deepEqual(follow.used, before);
    assert.throws(() => worker.beginFollowup({ id: 'third-task', previousTaskId: 'followup-task' }), /FOLLOWUP_UNAVAILABLE/);
    assert.equal(worker.task('task').batches.one.status, 'unknown'); assert.deepEqual(worker.task('task').used, before);
    assert.equal(worker.task('followup-task').batches ? Object.keys(worker.task('followup-task').batches).length : 0, 0);
    assert.ok(worker.journal.read('memory/maintenance/generation-continuations/task.jsonl'));
  });
  test(variant + ': native reconciliation requires a complete, stable, exact terminal and never sends', async () => {
    const turn = { id: 'synthetic-turn', status: 'completed', fullItems: true, items: [{ role: 'assistant', phase: 'final_answer', content: [{ text: '{"text":"confirmed"}' }] }] };
    let state = 'idle', turns = [turn], reads = 0;
    const runtime = { start: async () => {}, sending: new Set(), active: new Map(), readOwnThread: async (threadId, options) => {
      reads++; assert.equal(threadId, 'synthetic-maintenance');
      return options?.kind === 'thread/turns/list' ? { data: turns, nextCursor: null, sourceRecoveryVerified: true } : { status: state };
    } };
    const exact = { threadId: 'synthetic-maintenance', turnId: 'synthetic-turn' };
    const recovered = await ChatRuntime.prototype.reconcileGeneration.call(runtime, exact);
    assert.equal(recovered.finalText, '{"text":"confirmed"}'); assert.equal(recovered.status, 'completed');
    state = 'active'; await assert.rejects(ChatRuntime.prototype.reconcileGeneration.call(runtime, exact), { code: 'TERMINAL_NOT_CONFIRMED' });
    state = 'idle'; turns = [{ ...turn, status: 'inProgress' }]; await assert.rejects(ChatRuntime.prototype.reconcileGeneration.call(runtime, exact), { code: 'TERMINAL_NOT_CONFIRMED' });
    turns = []; await assert.rejects(ChatRuntime.prototype.reconcileGeneration.call(runtime, exact), { code: 'TERMINAL_NOT_CONFIRMED' });
    const before = reads, empty = await ChatRuntime.prototype.reconcileGeneration.call(runtime, { threadId: 'synthetic-maintenance', freshThread: true });
    assert.equal(empty.status, 'not-executed'); assert.equal(reads - before, 5);
    runtime.readOwnThread = async (threadId, options) => options?.kind === 'thread/turns/list' ? { data: [], nextCursor: null, sourceRecoveryVerified: true } : { status: ++reads % 2 ? 'idle' : 'active' };
    await assert.rejects(ChatRuntime.prototype.reconcileGeneration.call(runtime, { threadId: 'synthetic-maintenance', freshThread: true }), { code: 'TERMINAL_NOT_CONFIRMED' });
  });
  test(variant + ': final notification after terminal is retained and missing final output is recoverable rather than invalid JSON', async () => {
    const runtime = new EventEmitter();
    Object.assign(runtime, { start: async () => {}, selection: (model, effort) => ({ model, effort }), startThread: async () => ({ threadId: 'synthetic-maintenance' }), dreamGuards: new Map(),
      send: async () => { setImmediate(() => { runtime.emit('turn', { threadId: 'synthetic-maintenance', id: 'synthetic-turn', status: 'completed' }); setTimeout(() => runtime.emit('message', { threadId: 'synthetic-maintenance', id: 'answer', role: 'assistant', completed: true, phase: 'final_answer', content: [{ text: '{"text":"late final"}' }] }), 10); }); return { id: 'synthetic-turn', status: 'inProgress' }; },
      readOwnThread: async () => ({ data: [{ id: 'synthetic-turn', status: 'completed', items: [] }] }) });
    const result = await ChatRuntime.prototype._generate.call(runtime, { input: 'synthetic', instructions: 'synthetic', maxOutputTokens: 1000 });
    assert.equal(result.finalText, '{"text":"late final"}'); assert.equal(runtime.listenerCount('message'), 0);
    runtime.send = async () => ({ id: 'synthetic-turn', status: 'completed' });
    await assert.rejects(ChatRuntime.prototype._generate.call(runtime, { input: 'synthetic', maxOutputTokens: 1000 }), { code: 'GENERATION_RESULT_UNAVAILABLE', executionState: 'unknown' });
  });
  test(variant + ': an unmatched request never adopts the sole foreign turn and legacy inference requires a stable turn set', async () => {
    const turn = { id: 'synthetic-turn', status: 'completed', fullItems: true, items: [
      { role: 'user', clientId: 'another-writer-request', content: [{ text: 'synthetic' }] },
      { role: 'assistant', phase: 'final_answer', content: [{ text: '{"text":"foreign"}' }] }
    ] };
    let changed = false, pages = 0;
    const runtime = { start: async () => {}, sending: new Set(), active: new Map(), readOwnThread: async (threadId, options) => {
      if (options?.kind !== 'thread/turns/list') return { status: 'idle' };
      pages++; return { data: changed && options.itemsView === 'notLoaded' ? [turn, { ...turn, id: 'new-foreign-turn' }] : [turn], nextCursor: null, sourceRecoveryVerified: true };
    } };
    const locator = { threadId: 'synthetic-maintenance', freshThread: true };
    await assert.rejects(ChatRuntime.prototype.reconcileGeneration.call(runtime, { ...locator, requestId: 'expected-request' }), { code: 'TERMINAL_NOT_CONFIRMED' });
    assert.equal(runtime.active.size, 0);
    const recovered = await ChatRuntime.prototype.reconcileGeneration.call(runtime, locator);
    assert.equal(recovered.turnId, turn.id); assert.equal(pages, 3);
    changed = true; runtime.active.clear();
    await assert.rejects(ChatRuntime.prototype.reconcileGeneration.call(runtime, locator), { code: 'TERMINAL_NOT_CONFIRMED' });
    assert.equal(runtime.active.size, 0);
  });
  test(variant + ': explicit legacy continuation preserves every old byte and reservation and cannot branch or chain', async t => {
    let calls = 0;
    const { worker } = fixture(t, { generate: async () => { calls++; return { status: 'completed', finalText: '{"text":"explicit continuation"}' }; } });
    const previous = worker.task('task'); previous.used = { calls: 1, input: 400, output: 1000, activeMs: 2480 };
    previous.batches = { legacy: { status: 'unknown', stage: 'memory', attempts: 1, input: 400, output: 1000 } };
    worker.journal.write('memory/maintenance/generation/task.jsonl', previous);
    const oldPath = worker.journal.file('memory/maintenance/generation/task.jsonl'), bytes = fs.readFileSync(oldPath);
    const request = { id: 'continued', previousTaskId: 'task', authorization: 'explicit-legacy-maintenance-retry' };
    assert.throws(() => worker.beginContinuation({ ...request, authorization: undefined }), { code: 'CHAT_GENERATION_CONTINUATION_AUTHORIZATION' });
    const next = worker.beginContinuation(request);
    assert.equal(next.retryOf, 'task'); assert.deepEqual(next.used, previous.used); assert.deepEqual(next.limits, previous.limits); assert.deepEqual(next.batches, {});
    assert.ok(fs.readFileSync(oldPath).equals(bytes)); assert.deepEqual(worker.beginContinuation(request), next);
    assert.throws(() => worker.beginContinuation({ ...request, id: 'second-branch' }), { code: 'CHAT_GENERATION_CONTINUATION_EXISTS' });
    assert.throws(() => worker.beginContinuation({ ...request, id: 'chain', previousTaskId: 'continued' }), { code: 'CHAT_GENERATION_CONTINUATION_UNAVAILABLE' });
    const result = await worker.request({ taskId: 'continued', batchId: 'first', stage: 'memory', instructions: 'Synthetic explicit continuation.', input: 'synthetic', outputSchema: schema, maxOutputTokens: 1000 });
    assert.equal(result.output.text, 'explicit continuation'); assert.equal(calls, 1); assert.equal(worker.task('continued').used.calls, 2);
    assert.ok(worker.task('continued').used.output >= previous.used.output + 1000); assert.ok(fs.readFileSync(oldPath).equals(bytes));
  });
  test(variant + ': legacy continuation cannot bypass a known locator, completed artifact, or exhausted inherited budget', async t => {
    let calls = 0;
    const { worker } = fixture(t, { generate: async () => { calls++; return { status: 'completed', finalText: '{"text":"not dispatched"}' }; } });
    const previous = worker.task('task'); previous.used = { calls: 1, input: 100, output: 1000, activeMs: 2480 }; previous.limits.calls = 1;
    previous.batches = { legacy: { status: 'unknown', stage: 'memory', attempts: 1 } };
    const request = { id: 'continued', previousTaskId: 'task', authorization: 'explicit-legacy-maintenance-retry' };
    for (const change of [{ locator: { requestId: 'known' } }, { outputSchema: schema }, { artifact: 'saved-result' }]) {
      worker.journal.write('memory/maintenance/generation/task.jsonl', { ...previous, batches: { legacy: { ...previous.batches.legacy, ...change } } });
      assert.throws(() => worker.beginContinuation(request), { code: 'CHAT_GENERATION_CONTINUATION_UNAVAILABLE' });
    }
    worker.journal.write('memory/maintenance/generation/task.jsonl', previous); worker.beginContinuation(request);
    await assert.rejects(worker.request({ taskId: 'continued', batchId: 'first', stage: 'memory', instructions: 'Synthetic.', input: '', outputSchema: schema, maxOutputTokens: 1000 }), { code: 'CHAT_GENERATION_TASK_BUDGET' });
    assert.equal(calls, 0); assert.equal(worker.task('continued').used.calls, 1);
  });
  test(variant + ': an interrupted continuation claim resumes only the same new identity', t => {
    const { worker } = fixture(t, { generate: async () => { throw Error('No dispatch expected'); } });
    const previous = worker.task('task'); previous.used = { calls: 1, input: 100, output: 1000, activeMs: 2480 };
    previous.batches = { legacy: { status: 'unknown', stage: 'memory', attempts: 1 } };
    worker.journal.write('memory/maintenance/generation/task.jsonl', previous);
    const bytes = fs.readFileSync(worker.journal.file('memory/maintenance/generation/task.jsonl'));
    const request = { id: 'continued', previousTaskId: 'task', authorization: 'explicit-legacy-maintenance-retry' }, write = worker.journal.write.bind(worker.journal);
    let interrupted = true;
    worker.journal.write = (relative, value, options) => {
      if (interrupted && relative === 'memory/maintenance/generation/continued.jsonl') { interrupted = false; throw Error('Synthetic interruption after claim'); }
      return write(relative, value, options);
    };
    assert.throws(() => worker.beginContinuation(request), /Synthetic interruption/);
    assert.equal(worker.task('continued'), null);
    assert.throws(() => worker.beginContinuation({ ...request, id: 'second-branch' }), { code: 'CHAT_GENERATION_CONTINUATION_EXISTS' });
    const next = worker.beginContinuation(request); assert.equal(next.id, 'continued'); assert.deepEqual(next.used, previous.used);
    assert.ok(fs.readFileSync(worker.journal.file('memory/maintenance/generation/task.jsonl')).equals(bytes));
  });
  test(variant + ': generation stores bounded RPC diagnostics and drops arbitrary method names or server messages', async t => {
    const { worker, request } = fixture(t, { generate: async () => { throw Object.assign(new Error('PRIVATE_NATIVE_REPLY'), { code: 'RPC_ERROR', executionState: 'not-executed', rpcMethod: 'thread/metadata/update', nativeCode: -32603 }); } });
    await assert.rejects(worker.request(request), { code: 'RPC_ERROR' });
    const first = worker.task('task').batches.one;
    assert.equal(first.status, 'failed'); assert.equal(first.rpcMethod, 'thread/metadata/update'); assert.equal(first.nativeCode, -32603); assert.equal(first.failureStage, 'native-preflight');
    assert.equal(JSON.stringify(first).includes('PRIVATE'), false);
    worker.runtime.generate = async () => { throw Object.assign(new Error('PRIVATE_REPLY'), { code: 'RPC_ERROR', executionState: 'not-executed', rpcMethod: 'PRIVATE_METHOD', nativeCode: 'PRIVATE_TOKEN' }); };
    await assert.rejects(worker.request({ ...request, batchId: 'other' }));
    const other = worker.task('task').batches.other;
    assert.equal(other.rpcMethod, undefined); assert.equal(other.nativeCode, undefined); assert.equal(JSON.stringify(other).includes('PRIVATE'), false);
  });
}
