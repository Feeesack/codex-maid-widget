'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const { EventEmitter } = require('node:events');
for (const variant of ['..', '../macos']) {
  const { ChatRuntime } = require(path.join(__dirname, variant, 'src/chat-runtime.cjs'));
  function fixture(t) {
    // No project, home, data directory, CLI, or account is accessed. Only the
    // production generation method and its timers run against synthetic events.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const runtime = new EventEmitter(), calls = { starts: 0, threads: 0, sends: 0, interrupts: 0 }, events = [];
    Object.assign(runtime, { options: {}, dreamGuards: new Map(), start: async () => { calls.starts++; }, selection: (model, effort) => ({ model, effort }),
      startThread: async () => { calls.threads++; return { threadId: 'synthetic-thread' }; },
      send: async () => { calls.sends++; return { id: 'synthetic-turn', status: 'inProgress' }; },
      interrupt: async (threadId, turnId) => { assert.equal(threadId, 'synthetic-thread'); assert.equal(turnId, 'synthetic-turn'); calls.interrupts++; return { requested: true, terminalConfirmed: false }; }
    });
    runtime._generate = input => ChatRuntime.prototype._generate.call(runtime, input);
    const start = options => {
      const result = ChatRuntime.prototype.generate.call(runtime, { input: 'Synthetic maintenance only.', instructions: 'Return synthetic JSON.', onEvent: event => events.push(event), ...options });
      result.catch(() => {}); return result;
    };
    const acknowledged = async () => { for (let i = 0; i < 20 && !events.some(event => event.type === 'locator' && event.turnId); i++) await Promise.resolve(); assert.ok(events.some(event => event.type === 'locator' && event.turnId)); };
    const complete = () => { runtime.emit('message', { threadId: 'synthetic-thread', id: 'synthetic-answer', role: 'assistant', completed: true, phase: 'final_answer', content: [{ text: '{"synthetic":true}' }] }); runtime.emit('turn', { threadId: 'synthetic-thread', id: 'synthetic-turn', status: 'completed' }); };
    return { runtime, calls, start, acknowledged, complete };
  }
  test(variant + ': an explicit task remainder can exceed both former caps without interrupting or replaying', async t => {
    const f = fixture(t), result = f.start({ timeoutMs: 775881 }); await f.acknowledged();
    t.mock.timers.tick(120001); assert.equal(f.calls.interrupts, 0);
    t.mock.timers.tick(180001); assert.equal(f.calls.interrupts, 0);
    t.mock.timers.tick(400000); assert.equal(f.calls.interrupts, 0);
    f.complete(); assert.equal((await result).status, 'completed'); assert.equal(f.calls.sends, 1); assert.equal(f.runtime.listenerCount('turn'), 0);
    t.mock.timers.tick(900000); assert.equal(f.calls.interrupts, 0);
  });
  test(variant + ': the standalone default still expires at 120 seconds and preserves its unresolved locator', async t => {
    const f = fixture(t), result = f.start(); await f.acknowledged();
    t.mock.timers.tick(119999); assert.equal(f.calls.interrupts, 0);
    t.mock.timers.tick(1);
    await assert.rejects(result, error => { assert.equal(error.code, 'GENERATION_TIMEOUT'); assert.equal(error.executionState, 'unknown'); assert.equal(error.locator.threadId, 'synthetic-thread'); assert.equal(error.locator.turnId, 'synthetic-turn'); return true; });
    assert.equal(f.calls.interrupts, 1); assert.equal(f.calls.sends, 1); assert.equal(f.runtime.listenerCount('turn'), 0);
  });
  test(variant + ': an explicit short remainder is not rounded past the task deadline', async t => {
    const f = fixture(t), result = f.start({ timeoutMs: 25 }); await f.acknowledged();
    t.mock.timers.tick(24); assert.equal(f.calls.interrupts, 0); t.mock.timers.tick(1);
    await assert.rejects(result, { code: 'GENERATION_TIMEOUT', executionState: 'unknown' }); assert.equal(f.calls.interrupts, 1); assert.equal(f.calls.sends, 1);
  });
  test(variant + ': signal cancellation interrupts and a confirmed native terminal remains interrupted', async t => {
    const f = fixture(t), controller = new AbortController(), result = f.start({ timeoutMs: 900000, signal: controller.signal }); await f.acknowledged();
    t.mock.timers.tick(120001); controller.abort(); assert.equal(f.calls.interrupts, 1);
    f.runtime.emit('turn', { threadId: 'synthetic-thread', id: 'synthetic-turn', status: 'interrupted' });
    assert.equal((await result).status, 'interrupted'); assert.equal(f.calls.sends, 1);
    t.mock.timers.tick(900000); assert.equal(f.calls.interrupts, 1);
  });
  test(variant + ': invalid timeout values are rejected before any native startup or dispatch', async t => {
    const f = fixture(t);
    for (const timeoutMs of [null, NaN, Infinity, -1, 0, 0.5, '120000', 900001, Number.MAX_SAFE_INTEGER]) await assert.rejects(f.start({ timeoutMs }), { code: 'INVALID_GENERATION_TIMEOUT', executionState: 'not-executed' });
    assert.deepEqual(f.calls, { starts: 0, threads: 0, sends: 0, interrupts: 0 });
  });
  for (const phase of ['quota', 'project']) test(variant + ': a signal exhausted during ' + phase + ' preflight cannot cross the native dispatch boundary', async t => {
    const f = fixture(t), controller = new AbortController(); let release, entered = false;
    f.runtime.send = async (threadId, options) => {
      entered = true; await new Promise(resolve => { release = resolve; });
      ChatRuntime.prototype._beforeDispatch.call(f.runtime, threadId, options.clientMessageId, 'send');
      f.calls.sends++; return { id: 'synthetic-turn', status: 'inProgress' };
    };
    const result = f.start({ timeoutMs: 775881, signal: controller.signal });
    for (let i = 0; i < 20 && !entered; i++) await Promise.resolve(); assert.ok(entered);
    t.mock.timers.tick(120001); controller.abort(); release();
    await assert.rejects(result, { code: 'CANCELLED', executionState: 'not-executed' });
    assert.equal(f.calls.sends, 0); assert.equal(f.calls.interrupts, 0); assert.equal(f.runtime.generationDispatchGuards.size, 0);
  });
  test(variant + ': a standalone watchdog exhausted during preflight also forbids a late native dispatch', async t => {
    const f = fixture(t); let release, entered = false;
    f.runtime.send = async (threadId, options) => {
      entered = true; await new Promise(resolve => { release = resolve; });
      ChatRuntime.prototype._beforeDispatch.call(f.runtime, threadId, options.clientMessageId, 'send');
      f.calls.sends++; return { id: 'synthetic-turn', status: 'inProgress' };
    };
    const result = f.start({ timeoutMs: 25 });
    for (let i = 0; i < 20 && !entered; i++) await Promise.resolve(); assert.ok(entered);
    t.mock.timers.tick(25); release();
    await assert.rejects(result, { code: 'GENERATION_TIMEOUT', executionState: 'not-executed' });
    assert.equal(f.calls.sends, 0); assert.equal(f.runtime.generationDispatchGuards.size, 0);
  });
  test(variant + ': explicit maintenance waiting survives every former time limit and completes without interrupt or replay', async t => {
    const f = fixture(t), controller = new AbortController(), result = f.start({ waitForCompletion: true, signal: controller.signal }); await f.acknowledged();
    for (const elapsed of [120001, 300001, 900001, 3600000]) { t.mock.timers.tick(elapsed); assert.equal(f.calls.interrupts, 0); }
    f.complete(); assert.equal((await result).status, 'completed'); assert.equal(f.calls.sends, 1); assert.equal(f.runtime.generationDispatchGuards.size, 0);
  });
  test(variant + ': waiting maintenance responds to user stop and retains the confirmed interrupted terminal', async t => {
    const f = fixture(t), controller = new AbortController(), result = f.start({ waitForCompletion: true, signal: controller.signal }); await f.acknowledged();
    t.mock.timers.tick(1800001); controller.abort(); assert.equal(f.calls.interrupts, 1);
    f.runtime.emit('turn', { threadId: 'synthetic-thread', id: 'synthetic-turn', status: 'interrupted' });
    assert.equal((await result).status, 'interrupted'); assert.equal(f.calls.sends, 1); assert.equal(f.runtime.listenerCount('turn'), 0);
  });
  test(variant + ': cancelling waiting maintenance during preparation never sends a native turn', async t => {
    const f = fixture(t), controller = new AbortController(); let entered = false, release;
    f.runtime.send = async (threadId, options) => {
      entered = true; await new Promise(resolve => { release = resolve; });
      ChatRuntime.prototype._beforeDispatch.call(f.runtime, threadId, options.clientMessageId, 'send');
      f.calls.sends++; return { id: 'synthetic-turn', status: 'inProgress' };
    };
    const result = f.start({ waitForCompletion: true, signal: controller.signal });
    for (let i = 0; i < 20 && !entered; i++) await Promise.resolve(); assert.ok(entered);
    controller.abort(); release();
    await assert.rejects(result, { code: 'CANCELLED', executionState: 'not-executed' });
    assert.equal(f.calls.sends, 0); assert.equal(f.calls.interrupts, 0); assert.equal(f.runtime.generationDispatchGuards.size, 0);
  });
  test(variant + ': waiting maintenance disconnect stays unknown with its exact locator and is never replayed', async t => {
    const f = fixture(t), controller = new AbortController(), result = f.start({ waitForCompletion: true, signal: controller.signal }); await f.acknowledged();
    t.mock.timers.tick(900001); f.runtime.emit('disconnected', { code: 'DISCONNECTED' });
    await assert.rejects(result, error => { assert.equal(error.code, 'UNKNOWN_EXECUTION'); assert.equal(error.executionState, 'unknown'); assert.equal(error.locator.turnId, 'synthetic-turn'); return true; });
    assert.equal(f.calls.sends, 1); assert.equal(f.runtime.generationDispatchGuards.size, 0);
  });
  test(variant + ': waiting policy requires maintenance and a genuine cancellation signal before native startup', async t => {
    const f = fixture(t), controller = new AbortController();
    const invalid = [{ waitForCompletion: 'true', signal: controller.signal }, { waitForCompletion: true }, { waitForCompletion: true, signal: {} },
      { waitForCompletion: true, signal: { aborted: false, addEventListener() {}, removeEventListener() {} } },
      ...['dream', 'dreaming', 'chat', 'other'].map(purpose => ({ waitForCompletion: true, purpose, signal: controller.signal }))];
    for (const options of invalid) await assert.rejects(f.start(options), { code: 'INVALID_GENERATION_WAIT_POLICY', executionState: 'not-executed' });
    assert.deepEqual(f.calls, { starts: 0, threads: 0, sends: 0, interrupts: 0 });
    controller.abort(); await assert.rejects(f.start({ waitForCompletion: true, signal: controller.signal }), { code: 'CANCELLED', executionState: 'not-executed' });
    assert.equal(f.calls.starts, 0);
  });
}
