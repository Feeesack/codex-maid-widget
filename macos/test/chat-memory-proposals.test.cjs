'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MemoryStore, compareArchivedEvidence } = require('../src/chat-memory.cjs');

function fixture(t, options = {}) {
  const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maid-proposal-'))), root = path.join(sandbox, '自定义盘 中文 folder');
  fs.mkdirSync(root);
  t.after(() => { assert.equal(fs.realpathSync(path.dirname(root)), sandbox); fs.rmSync(sandbox, { recursive: true, force: true }); });
  const io = Object.create(fs);
  const resolveSource = source => ({ verified: true, originalTurnId: `turn-${source.messageId}`, eventId: `event-${source.messageId}`, complete: true, ...(source.conversationId === 'C-timed' ? { at: '2026-11-02T10:00:00Z', localDate: '2026-11-02' } : {}) });
  const store = new MemoryStore({ projectRoot: root, fs: io, clock: () => '2026-10-31T10:00:00Z', countTokens: value => Buffer.byteLength(value), resolveSource, ...options });
  store.initialize({ pet_name: '龙', user_nickname: '合成用户' });
  const artifact = 'memory/maintenance/results/synthetic.jsonl';
  fs.mkdirSync(path.dirname(path.join(root, artifact)), { recursive: true }); fs.writeFileSync(path.join(root, artifact), '{"output":"synthetic"}\n');
  return { root, store, io, artifact };
}
const source = (messageId = 'M10', conversationId = 'C-fixture', extra = {}) => ({ type: 'chat', conversationId, messageId, ...extra });
const fact = (id = 'F-new', content = '合成明确事项。', sources = [source()], extra = {}) => ({ module: 'facts', action: 'upsert', automatic: true, payload: { entry: { id, kind: 'fact', certainty: 'explicit', content, sources, ...extra } } });
const growth = (extra = {}) => ({ module: 'userView', action: 'upsert', automatic: true, originalTurnId: 'turn-M10', payload: { entry: { id: 'V-new', kind: 'impression', certainty: 'tentative', content: '仅用于隔离验证的初步观察。', sources: [source()] } }, ...extra });
function input(f, patches, taskId = 'CP-review', tolerant = true) {
  const state = f.store.getState();
  return { taskId, operationWatermark: state.operationWatermark, baseVersions: Object.fromEntries(Object.entries(state.modules).map(([key, value]) => [key, value.version])), sourceWatermark: 'frozen-synthetic-archive', patches,
    ...(tolerant ? { proposalContext: { artifact: f.artifact, reviewPath: `memory/maintenance/reviews/${taskId}.jsonl`, changeIndexes: patches.map((_, index) => index) } } : {}) };
}
function commitReviewed(f, work) {
  const before = fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), inspection = f.store.inspectCheckpointPatches(work);
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), before);
  const review = path.join(f.root, work.proposalContext.reviewPath); fs.mkdirSync(path.dirname(review), { recursive: true }); fs.writeFileSync(review, JSON.stringify({ decisions: inspection.decisions }) + '\n');
  const result = f.store.commitCheckpoint({ ...work, expectedDecisionDigest: inspection.decisionDigest });
  assert.equal(result.decisionDigest, inspection.decisionDigest);
  return result;
}

test('one planner defers stale names, accepts unchanged names and commits unrelated facts and growth', t => {
  const f = fixture(t);
  f.store.save({ operationId: 'OP-names', module: 'persona', baseVersion: 1, action: 'upsert', payload: { names: { pet_name: '保存后的龙', user_nickname: '合成用户' } } });
  const names = value => ({ module: 'persona', action: 'upsert', automatic: false, sources: [source()], payload: { names: { pet_name: value } } });
  const work = input(f, [names('更早的不同称呼'), names('保存后的龙'), fact(), growth()]);
  work.proposalContext.changeIndexes = [1, 4, 7, 9];
  const result = commitReviewed(f, work);
  assert.equal(result.accepted, 3); assert.equal(result.deferred, 1); assert.equal(result.conflicts, 0);
  assert.deepEqual(result.review, [{ index: 1, module: 'persona', disposition: 'deferred', reason: 'stale-names' }]);
  assert.equal(f.store.getModule('persona').names.pet_name, '保存后的龙');
  assert.equal(f.store.getModule('facts').entries.length, 1); assert.equal(f.store.getModule('userView').entries.length, 1);
  assert.equal(f.store.automaticGrowthUsage('turn-M10'), 1);
  assert.equal(f.store.commitCheckpoint({ ...work, expectedDecisionDigest: result.decisionDigest }).duplicate, true);
  assert.equal(f.store.automaticGrowthUsage('turn-M10'), 1);
});

test('strict checkpoints retain original error codes and remain atomic', t => {
  const f = fixture(t);
  f.store.save({ operationId: 'OP-names', module: 'persona', baseVersion: 1, action: 'upsert', payload: { names: { pet_name: '新称呼' } } });
  const before = fs.readFileSync(path.join(f.root, 'memory/head.jsonl'));
  const work = input(f, [fact(), { module: 'persona', action: 'upsert', automatic: false, sources: [source()], payload: { names: { pet_name: '旧称呼' } } }], 'CP-strict', false);
  assert.throws(() => f.store.commitCheckpoint(work), { code: 'MEMORY_STALE' });
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), before);
  assert.equal(f.store.getModule('facts').entries.length, 0);
});

const proposalCases = [
  ['protected-core', () => ({ ...growth(), module: 'persona', payload: { entry: { ...growth().payload.entry, id: 'P-core', kind: 'core' } } }), 'protected-persona-core'],
  ['automatic-names', () => ({ module: 'persona', action: 'upsert', automatic: true, sources: [source()], payload: { names: { pet_name: '候选' } } }), 'protected-persona-names'],
  ['different-ids', () => ({ ...fact(), payload: { id: 'F-old', entry: fact().payload.entry } }), 'invalid-entry-id'],
  ['invalid-kind', () => fact('F-invalid', '合成内容。', [source()], { kind: 'preference' }), 'invalid-entry-content'],
  ['empty-content', () => fact('F-invalid', ''), 'invalid-entry-content'],
  ['invalid-status', () => fact('F-invalid', '合成内容。', [source()], { status: 'not-a-state' }), 'invalid-entry-state'],
  ['invalid-time', () => fact('F-invalid', '合成内容。', [source()], { valid_from: '明天' }), 'invalid-entry-time'],
  ['unknown-field', () => fact('F-invalid', '合成内容。', [source()], { unexpected: true }), 'invalid-entry-field'],
  ['nested-protocol-field', () => fact('F-invalid', '合成内容。', [source()], { importance: { reasoning: '禁止写入记忆的合成字段' } }), 'invalid-proposal-data'],
  ['invalid-dependency', () => fact('F-invalid', '合成内容。', [source()], { dependsOn: ['not-a-ref'] }), 'invalid-entry-dependencies'],
  ['invalid-event-state', () => fact('F-invalid', '合成内容。', [source()], { event_status: 'guessed' }), 'invalid-event-state'],
  ['missing-target', () => ({ ...fact('F-missing'), action: 'correct' }), 'missing-target-entry'],
  ['unsupported-action', () => ({ ...fact(), action: 'withdraw' }), 'invalid-checkpoint-action'],
  ['unsupported-module', () => ({ ...fact(), module: 'other' }), 'invalid-module'],
  ['incomplete-formation', () => growth({ originalTurnId: 'turn-fabricated' }), 'incomplete-original-turn'],
  ['insufficient-support', () => ({ ...growth(), payload: { entry: { ...growth().payload.entry, certainty: 'supported' } } }), 'insufficient-independent-evidence'],
];
for (const [label, candidate, reason] of proposalCases) test(`proposal guard ${label} defers only its own immutable candidate`, t => {
  const f = fixture(t), result = commitReviewed(f, input(f, [candidate(), fact('F-unrelated')]));
  assert.equal(result.accepted, 1); assert.equal(result.deferred, 1); assert.equal(result.review[0].reason, reason);
  assert.deepEqual(f.store.getModule('facts').entries.map(entry => entry.id), ['F-unrelated']);
  assert.equal(f.store.automaticGrowthUsage('turn-M10'), 0);
});

test('paused, protected explicit and exhausted formation proposals preserve state without spending growth slots', t => {
  const f = fixture(t);
  f.store.save({ operationId: 'OP-explicit', module: 'userView', baseVersion: 1, action: 'upsert', payload: { entry: { id: 'V-new', kind: 'impression', content: '保存的明确要求。' } } });
  let result = commitReviewed(f, input(f, [growth(), fact('F-one')], 'CP-explicit-protected'));
  assert.equal(result.deferred, 1); assert.equal(f.store.getModule('userView').entries[0].content, '保存的明确要求。');
  f.store.save({ operationId: 'OP-pause', module: 'userView', baseVersion: f.store.getModule('userView').version, action: 'pause-automatic', payload: {} });
  result = commitReviewed(f, input(f, [growth(), fact('F-two')], 'CP-paused'));
  assert.equal(result.review[0].reason, 'formation-paused'); assert.equal(result.accepted, 1);
  const other = fixture(t);
  const three = [0, 1, 2].map(index => ({ ...growth(), payload: { entry: { ...growth().payload.entry, id: `V-existing-${index}` } } }));
  other.store.commitCheckpoint(input(other, three, 'CP-three', false));
  result = commitReviewed(other, input(other, [growth(), fact('F-budget')], 'CP-fourth'));
  assert.equal(result.review[0].reason, 'original-turn-growth-limit'); assert.equal(other.store.automaticGrowthUsage('turn-M10'), 3);
});

for (const relation of ['same', 'older', 'unknown-cross-chat', 'same-message-slice', 'event-time']) test(`uncertain explicit fact ${relation} is retained as conflict and leaves neither version authoritative`, t => {
  const f = fixture(t), oldSources = [source('M10')];
  f.store.commitCheckpoint(input(f, [fact('F-conflict', '较早的明确陈述。', oldSources, { event_time: '2026-10-30T10:00:00Z' })], 'CP-original', false));
  const originalVersion = f.store.getModule('facts').version;
  const newSources = relation === 'older' ? [source('M09')] : relation === 'unknown-cross-chat' ? [source('M11', 'C-other')] : relation === 'same-message-slice' ? [source('M10', 'C-fixture', { part: 'P02' })] : relation === 'event-time' ? [source('M11')] : oldSources;
  const result = commitReviewed(f, input(f, [fact('F-conflict', '新的明确陈述也必须保留。', newSources, { event_time: relation === 'event-time' ? '2026-10-29T10:00:00Z' : '2026-10-30T10:00:00Z' }), fact('F-independent', '其他事项继续落盘。', [source('M12')])], 'CP-conflicting'));
  assert.equal(result.conflicts, 1); assert.equal(result.accepted, 1); assert.equal(result.deferred, 0);
  const snapshot = f.store.getModule('facts'), entry = snapshot.entries.find(value => value.id === 'F-conflict');
  assert.equal(entry.rev, 2); assert.equal(entry.status, 'conflict'); assert.equal(entry.content, '新的明确陈述也必须保留。');
  assert.equal(entry.checkpointConflict.previousRef, 'F-conflict@1'); assert.equal(entry.checkpointConflict.changeIndex, 0);
  assert.equal(f.store.revision('facts', originalVersion).snapshot.entries[0].content, '较早的明确陈述。');
  assert.equal(f.store.filterEvidence('F-conflict@1').allowed, false); assert.equal(f.store.filterEvidence('F-conflict@2').allowed, false);
  assert.deepEqual(f.store.currentFacts().entries.map(value => value.id), ['F-independent']);
  for (const ref of [...oldSources, ...newSources]) assert.ok(snapshot.exclusions.some(exclusion => exclusion.scope === 'source' && exclusion.sourceRefs.includes(`${ref.conversationId}/${ref.messageId}`)));
});

test('overlapping evidence with a newer message frontier updates rather than creating a false conflict', t => {
  const f = fixture(t);
  f.store.commitCheckpoint(input(f, [fact('F-frontier', '初始状态。', [source('M09'), source('M10')])], 'CP-frontier-first', false));
  const result = commitReviewed(f, input(f, [fact('F-frontier', '后续已明确的状态。', [source('M09'), source('M10'), source('M11')])], 'CP-frontier-later'));
  assert.equal(result.accepted, 1); assert.equal(result.conflicts, 0);
  assert.equal(f.store.currentFacts().entries[0].content, '后续已明确的状态。');
  assert.equal(compareArchivedEvidence([source('M09'), source('M11')], [source('M09'), source('M10')]), 'newer');
});

test('tolerant proposals do not alter management authority or silently revive exclusions', t => {
  const f = fixture(t);
  f.store.save({ operationId: 'OP-managed', module: 'facts', baseVersion: 1, action: 'upsert', payload: { entry: { id: 'F-managed', kind: 'fact', content: '管理保存保持权威。' } } });
  const result = commitReviewed(f, input(f, [fact('F-managed', '模型候选。', [source('M11', 'C-timed')]), fact('F-other')], 'CP-managed'));
  assert.equal(result.deferred, 1); assert.equal(result.conflicts, 0);
  const entry = f.store.currentFacts().entries.find(value => value.id === 'F-managed');
  assert.equal(entry.content, '管理保存保持权威。'); assert.equal(entry.status, 'active'); assert.equal(entry.checkpointConflict, undefined);
});

test('strong conflict source exclusions never migrate into ordinary revision exclusions after explicit resolution', t => {
  const f = fixture(t);
  f.store.commitCheckpoint(input(f, [fact('F-resolve', '原先陈述。', [source('M10')])], 'CP-resolve-first', false));
  commitReviewed(f, input(f, [fact('F-resolve', '同源不同陈述。', [source('M10')])], 'CP-resolve-conflict'));
  const resolve = fact('F-resolve', '后续用户明确要求采用的陈述。', [source('M11')]); resolve.automatic = false;
  commitReviewed(f, input(f, [resolve], 'CP-resolve-explicit'));
  const snapshot = f.store.getModule('facts'), entry = snapshot.entries[0];
  assert.equal(entry.status, 'active'); assert.equal(entry.checkpointConflict, undefined);
  assert.equal(f.store.filterEvidence(`F-resolve@${entry.rev}`).allowed, true);
  const strong = f.store.checkpointExclusions('facts').find(value => value.ref === 'F-resolve@1');
  assert.equal(strong.scope, 'source'); assert.equal(strong.sourceProtection, true);
});

test('CAS, decision mismatch, receipt conflict, source exceptions and corrupt source metadata remain hard failures', t => {
  const f = fixture(t), work = input(f, [fact()]);
  const before = fs.readFileSync(path.join(f.root, 'memory/head.jsonl'));
  assert.throws(() => f.store.commitCheckpoint({ ...work, expectedDecisionDigest: '0'.repeat(64) }), { code: 'MEMORY_STALE' });
  assert.throws(() => f.store.inspectCheckpointPatches({ ...work, operationWatermark: work.operationWatermark + 1 }), { code: 'MEMORY_STALE' });
  assert.throws(() => f.store.inspectCheckpointPatches({ ...work, baseVersions: { ...work.baseVersions, facts: 99 } }), { code: 'MEMORY_STALE' });
  const resolve = f.store.resolveSource;
  f.store.resolveSource = () => { throw Object.assign(new Error('synthetic adapter failure'), { code: 'MEMORY_STALE' }); };
  assert.throws(() => f.store.inspectCheckpointPatches(work), /synthetic adapter failure/);
  f.store.resolveSource = () => ({ verified: true, at: 'invalid-original-time' });
  assert.throws(() => f.store.inspectCheckpointPatches(work), { code: 'MEMORY_INPUT' });
  f.store.resolveSource = () => false;
  assert.throws(() => f.store.inspectCheckpointPatches(work), { code: 'MEMORY_EVIDENCE' });
  f.store.resolveSource = () => f.store._entry('facts', {}, null, {});
  assert.throws(() => f.store.inspectCheckpointPatches(work), { code: 'MEMORY_INPUT', message: 'The archived source adapter could not verify evidence' });
  f.store.resolveSource = resolve;
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), before);
  commitReviewed(f, work);
  assert.throws(() => f.store.commitCheckpoint({ ...work, sourceWatermark: 'changed-archive' }), { code: 'MEMORY_ID_CONFLICT' });
});

test('artifact context and committed-byte or IO failures cannot be converted into candidate deferrals', t => {
  const f = fixture(t), work = input(f, [fact()]);
  assert.throws(() => f.store.inspectCheckpointPatches({ ...work, proposalContext: { ...work.proposalContext, changeIndexes: [] } }), { code: 'MEMORY_INPUT' });
  assert.throws(() => f.store.inspectCheckpointPatches({ ...work, proposalContext: { ...work.proposalContext, artifact: '../outside.jsonl' } }), { code: 'MEMORY_INPUT' });
  assert.throws(() => f.store.inspectCheckpointPatches({ ...work, proposalContext: { ...work.proposalContext, artifact: 'memory/maintenance/results/missing.jsonl' } }), { code: 'ENOENT' });
  const before = fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), rename = f.io.renameSync;
  f.io.renameSync = (from, to) => { if (to === path.join(f.root, 'memory/head.jsonl')) throw Object.assign(new Error('synthetic-io-failure'), { code: 'EIO' }); return rename(from, to); };
  assert.throws(() => f.store.commitCheckpoint(work), { code: 'EIO' });
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), before);
  f.io.renameSync = rename;
  const descriptor = f.store._head().modules.facts;
  fs.appendFileSync(path.join(f.root, descriptor.path), 'damaged');
  assert.throws(() => f.store.inspectCheckpointPatches(work), { code: 'MEMORY_CORRUPT' });
});

function automaticInput(f, patches, taskId) {
  const work = input(f, patches, taskId); work.proposalContext.mode = 'automatic'; return work;
}

test('automatic checkpoint applies valid updates and tentative growth without a human review queue', t => {
  const f = fixture(t);
  f.store.save({ operationId: 'OP-auto-names', module: 'persona', baseVersion: 1, action: 'upsert', payload: { names: { pet_name: '当前手动名称' } } });
  const names = { module: 'persona', action: 'upsert', automatic: false, sources: [source()], payload: { names: { pet_name: '过时名称' } } };
  const supported = { ...growth(), payload: { entry: { ...growth().payload.entry, certainty: 'supported' } } };
  const result = commitReviewed(f, automaticInput(f, [names, fact('F-auto-valid'), supported], 'CP-automatic'));
  assert.equal(result.accepted, 2); assert.equal(result.skipped, 1); assert.equal(result.normalized, 1);
  assert.equal(result.deferred, 0); assert.equal(result.conflicts, 0);
  assert.deepEqual(result.decisions.map(value => value.disposition), ['skipped', 'accepted', 'normalized']);
  assert.equal(f.store.getModule('persona').names.pet_name, '当前手动名称');
  assert.equal(f.store.currentFacts().entries[0].id, 'F-auto-valid');
  assert.equal(f.store.getModule('userView').entries[0].certainty, 'tentative');
  assert.equal(f.store.automaticGrowthUsage('turn-M10'), 1);
});

for (const relation of ['same', 'older', 'unknown-cross-chat', 'event-time']) test(`automatic ${relation} fact proposal preserves the authoritative fact and proceeds`, t => {
  const f = fixture(t);
  commitReviewed(f, automaticInput(f, [fact('F-current', '当前已核实的事项。', [source('M10')], { event_time: '2026-10-30T10:00:00Z' })], 'CP-auto-original'));
  const sources = relation === 'older' ? [source('M09')] : relation === 'unknown-cross-chat' ? [source('M11', 'C-other')] : relation === 'event-time' ? [source('M11')] : [source('M10')];
  const result = commitReviewed(f, automaticInput(f, [fact('F-current', '不可证为后续的候选。', sources, { event_time: relation === 'event-time' ? '2026-10-29T10:00:00Z' : '2026-10-30T10:00:00Z' }), fact('F-independent')], 'CP-auto-later'));
  assert.equal(result.accepted, 1); assert.equal(result.skipped, 1); assert.equal(result.deferred, 0); assert.equal(result.conflicts, 0);
  const entry = f.store.currentFacts().entries.find(value => value.id === 'F-current');
  assert.equal(entry.rev, 1); assert.equal(entry.content, '当前已核实的事项。'); assert.equal(entry.status, 'active');
  assert.equal(f.store.filterEvidence('F-current@1').allowed, true);
  assert.equal(f.store.getModule('facts').entries.length, 2);
});

test('automatic consecutive batches apply every provably newer fact while keeping protected changes resolved', t => {
  const f = fixture(t);
  f.store.save({ operationId: 'OP-stable-name', module: 'persona', baseVersion: 1, action: 'upsert', payload: { names: { pet_name: '明确保存的名字' } } });
  for (let index = 0; index < 5; index++) {
    const patches = [fact('F-progress', `真实后续状态${index}。`, [source(`M${10 + index}`)]), { module: 'persona', action: 'upsert', automatic: false, sources: [source('M01')], payload: { names: { pet_name: `更旧候选${index}` } } }];
    const work = automaticInput(f, patches, `CP-auto-batch-${index}`), result = commitReviewed(f, work);
    assert.equal(result.accepted, 1); assert.equal(result.skipped, 1); assert.equal(result.deferred, 0); assert.equal(result.conflicts, 0);
    assert.equal(f.store.commitCheckpoint({ ...work, expectedDecisionDigest: result.decisionDigest }).duplicate, true);
    const entry = f.store.currentFacts().entries.find(value => value.id === 'F-progress');
    assert.equal(entry.rev, index + 1); assert.equal(entry.content, `真实后续状态${index}。`);
  }
  assert.equal(f.store.getModule('persona').names.pet_name, '明确保存的名字');
});

test('automatic mode still rejects source adapter failures and invalid mode rather than hiding them as skipped', t => {
  const f = fixture(t), work = automaticInput(f, [fact()], 'CP-auto-hard');
  assert.throws(() => f.store.inspectCheckpointPatches({ ...work, proposalContext: { ...work.proposalContext, mode: 'approve-everything' } }), { code: 'MEMORY_INPUT' });
  const before = fs.readFileSync(path.join(f.root, 'memory/head.jsonl'));
  f.store.resolveSource = () => { throw Object.assign(new Error('synthetic source IO'), { code: 'EIO' }); };
  assert.throws(() => f.store.commitCheckpoint(work), { code: 'EIO' });
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), before);
});

function legacyConflict(f, taskId = 'CP-old-conflict') {
  f.store.commitCheckpoint(input(f, [fact('F-old-conflict', '原先有效的明确事实。', [source('M10')])], `${taskId}-original`, false));
  const work = input(f, [fact('F-old-conflict', '同来源的不同模型结论。', [source('M10')]), fact('F-old-independent')], `${taskId}-m0`);
  const inspection = f.store.inspectCheckpointPatches(work), report = path.join(f.root, work.proposalContext.reviewPath);
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, JSON.stringify({ schema: 'codex-maid-extraction-review/1', taskId, batchId: 'extract-old', artifact: f.artifact, decisionDigest: inspection.decisionDigest, review: inspection.review }) + '\n');
  f.store.commitCheckpoint({ ...work, expectedDecisionDigest: inspection.decisionDigest });
  return work;
}

test('automatic upgrade restores only a verified machine conflict and keeps immutable conflict history', t => {
  const f = fixture(t); legacyConflict(f);
  const before = f.store.getState(), conflictVersion = before.modules.facts.version, conflict = before.modules.facts.entries.find(value => value.id === 'F-old-conflict');
  assert.equal(conflict.status, 'conflict');
  assert.throws(() => f.store.reconcileCheckpointConflicts({ expectedRevision: before.revision + 1 }), { code: 'MEMORY_STALE' });
  const result = f.store.reconcileCheckpointConflicts({ expectedRevision: before.revision });
  assert.equal(result.restored, 1); assert.equal(result.skipped, 0);
  const restored = f.store.currentFacts().entries.find(value => value.id === 'F-old-conflict');
  assert.equal(restored.rev, 3); assert.equal(restored.content, '原先有效的明确事实。'); assert.equal(restored.status, 'active');
  assert.equal(restored.checkpointConflict, undefined); assert.equal(f.store.filterEvidence('F-old-conflict@3').allowed, true);
  assert.equal(f.store.filterEvidence('F-old-conflict@1').allowed, false); assert.equal(f.store.filterEvidence('F-old-conflict@2').allowed, false);
  assert.equal(f.store.revision('facts', conflictVersion).snapshot.entries.find(value => value.id === restored.id).status, 'conflict');
  assert.equal(f.store.reconcileCheckpointConflicts().saved, false);
  commitReviewed(f, automaticInput(f, [fact('F-old-conflict', '后续真实更新仍然自动应用。', [source('M11')])], 'CP-auto-after-upgrade'));
  assert.equal(f.store.currentFacts().entries.find(value => value.id === restored.id).content, '后续真实更新仍然自动应用。');
});

test('automatic upgrade never restores a subsequently withdrawn or edited conflict', t => {
  for (const action of ['withdraw', 'upsert']) {
    const f = fixture(t); legacyConflict(f, `CP-${action}-conflict`);
    const before = f.store.getModule('facts');
    f.store.save({ operationId: `OP-${action}-after-conflict`, module: 'facts', baseVersion: before.version, action, payload: action === 'withdraw' ? { id: 'F-old-conflict' } : { entry: { id: 'F-old-conflict', kind: 'fact', content: '后续用户管理保存。' } } });
    const bytes = fs.readFileSync(path.join(f.root, 'memory/head.jsonl'));
    assert.equal(f.store.reconcileCheckpointConflicts().restored, 0);
    assert.deepEqual(fs.readFileSync(path.join(f.root, 'memory/head.jsonl')), bytes);
    if (action === 'withdraw') assert.ok(!f.store.currentFacts().entries.some(value => value.id === 'F-old-conflict'));
    else assert.equal(f.store.currentFacts().entries.find(value => value.id === 'F-old-conflict').content, '后续用户管理保存。');
  }
});

test('automatic upgrade refuses changed report provenance and preserves hard immutable history errors', t => {
  const f = fixture(t), work = legacyConflict(f);
  const report = path.join(f.root, work.proposalContext.reviewPath), bytes = fs.readFileSync(report);
  const changed = JSON.parse(bytes); changed.decisionDigest = '0'.repeat(64); fs.writeFileSync(report, JSON.stringify(changed) + '\n');
  assert.equal(f.store.reconcileCheckpointConflicts().restored, 0);
  fs.writeFileSync(report, bytes);
  const current = f.store.getModule('facts'); fs.appendFileSync(path.join(f.root, current.previous.path), 'damaged');
  assert.throws(() => f.store.reconcileCheckpointConflicts(), { code: 'MEMORY_CORRUPT' });
});
