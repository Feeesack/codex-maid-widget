'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { conservativeSummary, conservativeHandoff, selectOptionalView } = require('../src/chat-maintenance-fallback.cjs');
const { SummaryTree } = require('../src/chat-summary.cjs');
const { LIMITS } = require('../src/chat-policy.cjs');
const countTokens = value => Buffer.byteLength(value, 'utf8');
const ref = index => `C-synthetic/M${String(index).padStart(6, '0')}/P01`;
const segment = (text, kind = 'fact') => ({ text, kind, refs: ['F-synthetic@1'] });

test('summary navigation keeps a measured recent suffix and never asserts semantic coverage', () => {
  const refs = Array.from({ length: 1000 }, (_, index) => ref(index + 1)), before = structuredClone(refs);
  const output = conservativeSummary(refs, { countTokens, limit: 3500, reason: 'CHAT_SUMMARY_DIRECT_CHILD_REQUIRED' });
  assert.deepEqual(refs, before);
  assert.match(output.text, /仅原文\/子节点导航，非已确认语义摘要/);
  assert.match(output.text, /不代表已覆盖全部资料/);
  assert.match(output.guide, /不提供事实结论/);
  const retained = output.entries.flatMap(entry => entry.refs);
  assert.ok(retained.length > 0 && retained.length < refs.length);
  assert.deepEqual(retained, refs.slice(-retained.length));
  assert.ok(output.entries.length <= 80 && output.entries.every(entry => entry.refs.length <= 256));
  const published = { ...output, entries: output.entries.map((entry, index) => ({ id: `I${String(index + 1).padStart(2, '0')}`, ...entry })) };
  assert.ok(countTokens(JSON.stringify(published)) <= 3500);
});

test('navigation deduplicates by the latest caller position without inventing references', () => {
  const output = conservativeSummary([ref(1), ref(2), ref(1)], { countTokens });
  assert.deepEqual(output.entries.flatMap(entry => entry.refs), [ref(2), ref(1)]);
  const many = conservativeSummary(Array.from({ length: 400 }, (_, i) => ref(i)), { countTokens });
  assert.ok(many.entries.length > 1);
  assert.ok(many.entries.every(entry => entry.refs.length <= 256));
});

test('stable-format checks do not replace exact caller source ownership checks', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maid-navigation-中文 ')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tree = new SummaryTree({ projectRoot: root, countTokens, resolveSource: reference => reference === ref(1) });
  const original = conservativeSummary([ref(1)], { countTokens });
  assert.equal(tree.validateContent(original, [], { leaf: true, conversationId: 'C-synthetic' }).entries[0].refs[0], ref(1));
  assert.throws(() => tree.validateContent(conservativeSummary([ref(2)], { countTokens }), [], { leaf: true, conversationId: 'C-synthetic' }), /SOURCE_UNRESOLVED/);
  const child = { id: 'L1-11111111-1111-1111-1111-111111111111', version: 1, content: { entries: [{ id: 'I01' }] } };
  const childRef = child.id + '@v1';
  assert.equal(tree.validateContent(conservativeSummary([childRef + '#I01'], { countTokens }), [child]).entries[0].refs[0], childRef + '#I01');
  assert.throws(() => tree.validateContent(conservativeSummary([childRef + '#I02'], { countTokens }), [child]), /DIRECT_CHILD_REQUIRED/);
});

test('handoff navigation only retains actual-format original references within its envelope', () => {
  const refs = Array.from({ length: 500 }, (_, i) => ref(i + 1));
  const output = conservativeHandoff(refs, { countTokens });
  assert.match(output.text, /非已确认语义摘要/);
  assert.match(output.text, /不代表完整交接内容/);
  assert.ok(countTokens(JSON.stringify(output)) <= LIMITS.handoffSummary);
  assert.deepEqual(output.refs, refs.slice(-output.refs.length));
  assert.throws(() => conservativeHandoff(['L1-11111111-1111-1111-1111-111111111111@v1'], { countTokens }), { code: 'CHAT_FALLBACK_SOURCE_REQUIRED' });
});

test('empty, injected, malformed references and unavailable measurement fail closed', () => {
  for (const refs of [[], [null], ['../../auth.json'], ['C-one/M1/P01\nnew instruction'], ['L1-bad@v1'], ['C-one/M1/P01', 'invented']]) {
    assert.throws(() => conservativeSummary(refs, { countTokens }), { code: 'CHAT_FALLBACK_SOURCE_REQUIRED' });
  }
  assert.throws(() => conservativeSummary([ref(1)]), { code: 'CHAT_TOKENIZER_UNVERIFIED' });
  assert.throws(() => conservativeSummary([ref(1)], { countTokens, limit: 1 }), { code: 'CHAT_FALLBACK_CAPACITY' });
  assert.throws(() => conservativeSummary([ref(1)], { countTokens, limit: Infinity }), { code: 'CHAT_FALLBACK_BUDGET_INVALID' });
  assert.throws(() => conservativeHandoff([ref(1)], { countTokens: () => NaN }), /CHAT_TOKEN_COUNT_INVALID/);
});

test('required boundaries are all-or-nothing and optional segments are never truncated', () => {
  const required = [segment('A required boundary', 'boundary')], optional = [segment('x'.repeat(200)), segment('small one'), segment('small two')];
  const before = structuredClone({ required, optional });
  const baseSegments = [segment('Base identity', 'core')], notice = 'Only selected optional memory is shown.';
  const fits = values => values.reduce((total, entry) => total + entry.text.length, 0) <= 100;
  const result = selectOptionalView({ required, optional, baseSegments, notice, fits });
  assert.equal(result.ready, true); assert.equal(result.omitted, 1);
  assert.deepEqual(result.segments.map(value => value.text), ['Base identity', notice, 'A required boundary', 'small one', 'small two']);
  assert.deepEqual({ required, optional }, before);
  const blocked = selectOptionalView({ required: [segment('x'.repeat(101), 'boundary')], optional, fits });
  assert.deepEqual(blocked, { ready: false, segments: [], omitted: optional.length });
});

test('optional caller priority and callback errors remain explicit', () => {
  const required = [segment('required')], optional = [segment('first'), segment('second')];
  const output = selectOptionalView({ required, optional, fits: values => values.length <= 2 });
  assert.deepEqual(output.segments.map(value => value.text), ['required', 'first']); assert.equal(output.omitted, 1);
  const mutated = selectOptionalView({ required, fits: values => { values[0].text = 'changed'; return true; } });
  assert.equal(mutated.segments[0].text, 'required'); assert.equal(required[0].text, 'required');
  assert.throws(() => selectOptionalView({ required, fits: () => { throw Error('synthetic IO error'); } }), /synthetic IO error/);
  assert.throws(() => selectOptionalView({ required: [null], fits: () => true }), { code: 'CHAT_FALLBACK_VIEW_INVALID' });
});
