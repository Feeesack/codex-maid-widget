'use strict';

// Only the private app-server pipe supplies live chat. History reads have a
// separate path and can add identities to the deny list, never start a stream.
const nativeId = value => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/.test(value);
const terminal = new Set(['completed', 'failed', 'interrupted', 'cancelled']);
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value, fields) => record(value) && Object.keys(value).every(key => fields.includes(key));
// Keep the RPC envelope strict. CLI payloads can gain unrelated telemetry
// between releases; ignore it, but reject additional provenance or state claims.
const ownership = /(?:id$|source|origin|actor|author|role|owner|scope|replay|remote|device|host|instance|thread|session|account|client|request|turn|status|method|timestamp|startedAt|completedAt)/i;
const payload = (value, fields) => record(value) && Object.keys(value).every(key => fields.includes(key) || !ownership.test(key));
const matches = (value, key, expected) => !Object.hasOwn(value, key) || value[key] === expected;
const scope = ['threadId', 'turnId', 'clientUserMessageId', 'clientMessageId'];
const turnFields = [...scope, 'id', 'clientTurnId', 'rootTurnId', 'status', 'startedAt', 'completedAt', 'durationMs', 'items', 'itemsView', 'error'];
const lifecycleFields = [...scope, 'turn'];
const deltaFields = [...scope, 'itemId', 'delta'];
const itemFields = [...scope, 'item', 'itemId', 'startedAtMs', 'completedAtMs', 'contentTokenCount'];
// Newer CLI frames include delivery metadata and timestamps on the item.
// The transport projects only chat content. No metadata crosses the badge IPC.
const visibleFields = [...scope, 'type', 'id', 'clientId', 'text', 'phase', 'memoryCitation', 'content', 'summary',
  'startedAtMs', 'completedAtMs', 'moderation', 'delivery', 'questions', 'fileEnvironment'];
const timeMs = value => value < 1e11 ? value * 1000 : value;

function scoped(value, stream, id) {
  return matches(value, 'threadId', stream.threadId) && matches(value, 'turnId', id) &&
    matches(value, 'clientUserMessageId', stream.clientId) && matches(value, 'clientMessageId', stream.clientId);
}

function validTurn(value, stream) {
  if (!payload(value, lifecycleFields) || !payload(value.turn, turnFields)) return false;
  const { id, status, startedAt, completedAt } = value.turn;
  if (!nativeId(id) || !scoped(value, stream, id) || !scoped(value.turn, stream, id) ||
      !(status === 'inProgress' || terminal.has(status)) || (status === 'inProgress' && completedAt != null)) return false;
  // We never dispatch on behalf of a different root or set a client turn ID.
  if (value.turn.clientTurnId != null || (value.turn.rootTurnId != null && value.turn.rootTurnId !== id)) return false;
  if ((status === 'inProgress' || status === 'completed') && value.turn.error != null) return false;
  if (value.turn.items !== undefined && (!Array.isArray(value.turn.items) || value.turn.items.some(item =>
      !record(item) || !matches(item, 'threadId', stream.threadId) || !matches(item, 'turnId', id) ||
      (item.clientId != null && !stream.clients.has(item.clientId))))) return false;
  // A timestamp, if supplied, can disqualify an old frame. It can never
  // establish ownership. Accept both seconds and milliseconds from the CLI.
  for (const stamp of [startedAt, completedAt]) {
    if (stamp != null && (!Number.isSafeInteger(stamp) || timeMs(stamp) < stream.sentAt - 2000 ||
        timeMs(stamp) > Date.now() + 2000)) return false;
  }
  return startedAt == null || completedAt == null || timeMs(completedAt) >= timeMs(startedAt);
}

function validNotification(method, params, stream) {
  if (method === 'turn/started' || method === 'turn/completed') {
    return validTurn(params, stream) && (method === 'turn/started') === (params.turn.status === 'inProgress');
  }
  if (!nativeId(params.turnId) || !scoped(params, stream, params.turnId)) return false;
  if (method === 'item/agentMessage/delta') {
    return payload(params, deltaFields) && nativeId(params.itemId) && typeof params.delta === 'string' && params.delta.length > 0;
  }
  // These optional item fields are epoch milliseconds. They may invalidate a
  // frame, never prove that it belongs to the current live dispatch.
  const { item, contentTokenCount } = params;
  if ((method !== 'item/started' && method !== 'item/completed') || !payload(params, itemFields) ||
      !payload(item, visibleFields) || !nativeId(item.id) || !matches(params, 'itemId', item.id)) return false;
  if (contentTokenCount != null && (method !== 'item/completed' || !Number.isSafeInteger(contentTokenCount) || contentTokenCount < 0)) return false;
  const latest = Date.now() + 2000;
  for (const { startedAtMs, completedAtMs } of [params, item]) {
    if (method === 'item/started' && completedAtMs != null) return false;
    for (const stamp of [startedAtMs, completedAtMs]) {
      if (stamp != null && (!Number.isSafeInteger(stamp) || stamp < stream.sentAt - 2000 || stamp > latest)) return false;
    }
  }
  const start = Math.max(params.startedAtMs ?? 0, item.startedAtMs ?? 0);
  const end = Math.min(params.completedAtMs ?? Infinity, item.completedAtMs ?? Infinity);
  if (end < start || item.delivery != null || (item.moderation != null &&
      (item.moderation.moderated !== false || (item.moderation.display != null && item.moderation.display.mode !== 'show')))) return false;
  return scoped(item, stream, params.turnId) && ['userMessage', 'agentMessage', 'contextCompaction'].includes(item.type) &&
    (item.clientId == null || (item.type === 'userMessage' && stream.clients.has(item.clientId)));
}

// A single stdio read can contain notifications and the response in either
// order. Hold sanitized chat events privately until the RPC binds their turn.
// No event is published speculatively. Overflow requires reconciliation.
class PendingEvents {
  constructor() { this.events = []; this.bytes = 0; }
  add(kind, event) {
    if (this.overflow) return;
    // Avoid reserializing image buffers. Use the same aggregate ceiling
    // as the native frame reader, plus the independent event count bound.
    this.bytes += 1024 + Buffer.byteLength(event.delta || '');
    for (const part of event.content || []) this.bytes += Buffer.byteLength(part.text || '') + (part.image?.bytes?.length || 0);
    if (this.events.length >= 128 || this.bytes > 8 * 1024 * 1024) {
      this.events.length = 0;
      this.overflow = true;
    } else this.events.push([kind, event]);
  }
}

function consistentStart(early, turn) {
  let end;
  for (const [kind, event] of early) {
    if (kind !== 'turn') continue;
    if (event.id !== turn.id) {
      if (event.status === 'inProgress') return false;
      continue;
    }
    if (end && end !== event.status) return false;
    if (terminal.has(event.status)) end = event.status;
  }
  return !end || turn.status === 'inProgress' || turn.status === end;
}

module.exports = { nativeId, only, validTurn, validNotification, consistentStart, PendingEvents };
