'use strict';

// Deterministic navigation only. Callers must still resolve every reference
// against the exact frozen source set before publication. No source body,
// storage or model is available to this module.
const { LIMITS, tokens } = require('./chat-policy.cjs');
const LABEL = '仅原文/子节点导航，非已确认语义摘要。';
const ORIGINAL = /^C-[A-Za-z0-9_-]+\/M\d+(?:\/P\d+)?$/;
const CHILD = /^L[1-9]\d*-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}@v[1-9]\d*(?:#I\d+)?$/;
const fail = code => { throw Object.assign(new Error(code), { code }); };

function checkedReferences(refs, originalsOnly) {
  if (!Array.isArray(refs) || !refs.length || refs.some(ref => typeof ref !== 'string' || ref.length > 512 || !(ORIGINAL.test(ref) || !originalsOnly && CHILD.test(ref)))) fail('CHAT_FALLBACK_SOURCE_REQUIRED');
  // The last occurrence carries the caller's most recent position. Never
  // manufacture a message/part/child identity while deduplicating.
  const seen = new Set(), result = [];
  for (let i = refs.length - 1; i >= 0; i--) if (!seen.has(refs[i])) { seen.add(refs[i]); result.push(refs[i]); }
  return result.reverse();
}
function checkedBudget(countTokens, limit, ceiling) {
  if (typeof countTokens !== 'function') fail('CHAT_TOKENIZER_UNVERIFIED');
  if (!Number.isSafeInteger(limit) || limit < 1) fail('CHAT_FALLBACK_BUDGET_INVALID');
  return Math.min(limit, ceiling);
}
function selectedReferences(refs, { countTokens, limit, ceiling, originalsOnly, content, publication }) {
  const sources = checkedReferences(refs, originalsOnly), maximum = checkedBudget(countTokens, limit, ceiling), selected = [];
  // A contiguous suffix makes the retention rule explicit and deterministic.
  // The candidate is measured in its actual publication envelope each time.
  for (let i = sources.length - 1; i >= 0 && selected.length < 80 * 256; i--) {
    const candidate = [sources[i], ...selected], value = content(candidate);
    if (tokens(publication ? publication(value) : value, countTokens) > maximum) break;
    selected.unshift(sources[i]);
  }
  if (!selected.length) fail('CHAT_FALLBACK_CAPACITY');
  return content(selected);
}
function conservativeSummary(refs, { countTokens, limit = LIMITS.node } = {}) {
  const content = selected => ({
    text: `${LABEL}以下仅列出容量允许的部分最近来源，不代表已覆盖全部资料。`,
    guide: '请按真实来源引用回查原文或直接子节点；本导航不提供事实结论。',
    entries: Array.from({ length: Math.ceil(selected.length / 256) }, (_, index) => ({ text: '来源导航：请回查引用所指的原文或直接子节点。', refs: selected.slice(index * 256, (index + 1) * 256) }))
  });
  return selectedReferences(refs, { countTokens, limit, ceiling: LIMITS.node, originalsOnly: false, content,
    publication: value => ({ ...value, entries: value.entries.map((entry, index) => ({ id: `I${String(index + 1).padStart(2, '0')}`, ...entry })) }) });
}
function conservativeHandoff(refs, { countTokens, limit = LIMITS.handoffSummary } = {}) {
  return selectedReferences(refs, { countTokens, limit, ceiling: LIMITS.handoffSummary, originalsOnly: true,
    content: selected => ({ text: `${LABEL}本项仅保留容量允许的部分最近原话引用，请回查原文；不代表完整交接内容。`, refs: selected }) });
}

function copySegments(values) {
  if (!Array.isArray(values) || values.some(value => !value || typeof value !== 'object' || Array.isArray(value) || typeof value.text !== 'string' || !Array.isArray(value.refs))) fail('CHAT_FALLBACK_VIEW_INVALID');
  return structuredClone(values);
}
function selectOptionalView({ required = [], optional = [], baseSegments = [], notice, fits } = {}) {
  if (typeof fits !== 'function') fail('CHAT_FALLBACK_VIEW_INVALID');
  const mandatory = copySegments(required), candidates = copySegments(optional), base = copySegments(baseSegments);
  const notices = notice === undefined || notice === null ? [] : copySegments([typeof notice === 'string' ? { kind: 'notice', text: notice, refs: [] } : notice]);
  const segments = [...base, ...notices, ...mandatory];
  // Keep the callback observational: its mutations cannot truncate required
  // boundaries or modify the objects ultimately returned to the caller.
  const accepts = value => fits(structuredClone(value)) === true;
  if (!accepts(segments)) return { ready: false, segments: [], omitted: candidates.length };
  let omitted = 0;
  for (const segment of candidates) {
    const next = [...segments, segment];
    if (accepts(next)) segments.push(segment); else omitted++;
  }
  return { ready: true, segments, omitted };
}

module.exports = { conservativeSummary, conservativeHandoff, selectOptionalView };
