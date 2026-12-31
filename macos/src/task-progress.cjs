'use strict';

// Session-only tray opt-in. A local foreground send owns one short-lived slot.
// Never infer progress from recent files, a restored turn, or unsolicited IPC.
const valid = id => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,256}$/.test(id);
const phases = new Map([
  ['inProgress', 'working'], ['completed', 'done'], ['failed', 'failed'],
  ['interrupted', 'stopped'], ['cancelled', 'stopped'],
]);
const shortcutKey = 'Control+Alt+J';

function attach({ chat, widget, shortcut, disable, hostGeneration }) {
  let slot, timer, registered = false, closed = false;
  function clear() {
    const old = slot;
    slot = null;
    clearTimeout(timer);
    timer = undefined;
    if (!old) return;
    old.window.off('hide', clear);
    old.window.off('minimize', clear);
    old.window.off('closed', clear);
    old.contents.off('did-start-loading', clear);
    old.contents.off('render-process-gone', clear);
    if (old.phase) {
      try { old.contents.send('task-progress', null); }
      catch {
        // Independent reset if the normal clear throws. The preload also
        // drops its short lease if neither channel can reach the renderer.
        try { old.contents.send('task-progress-reset'); } catch { /* Window gone. */ }
      }
    }
  }
  // Losing an optional surface during a send must never change chat delivery.
  function guarded(fn) {
    return (...args) => {
      try { return fn(...args); } catch { clear(); }
    };
  }
  function expire(ms) {
    clearTimeout(timer);
    slot.since = Date.now();
    slot.lifetime = ms;
    timer = setTimeout(clear, ms);
  }
  function source() {
    if (closed) return null;
    const service = chat(), runtime = service?.transport, child = runtime?.child;
    if (!Number.isSafeInteger(child?.pid) || child.pid <= 0 || child.killed || child.exitCode != null ||
        child.signalCode != null || runtime.closed ||
        runtime.ready !== true || runtime.authChanged !== false || !Number.isSafeInteger(runtime.authRevision) || runtime.authRevision < 0 ||
        service.simulation !== false || service.closed || service.closing || service.unknownExecution ||
        service.reconcileRunning || service.connection?.state !== 'ready' || !valid(service.threadId) ||
        !runtime.owned?.has(service.threadId)) return null;
    const win = widget();
    const contents = win?.webContents;
    if (!win?.once || !win.off || !contents?.once || !contents.off || !contents.send) return null;
    return { window: win, contents, child, service, runtime, host: hostGeneration?.(),
      revision: runtime.authRevision, threadId: service.threadId };
  }
  function sync(writing = false) {
    if (!slot) return;
    const owner = source(), age = Date.now() - slot.since;
    if (!owner || owner.service !== slot.service || owner.runtime !== slot.runtime || owner.host !== slot.host ||
        owner.window !== slot.window || owner.contents !== slot.contents || owner.child !== slot.child ||
        owner.threadId !== slot.threadId || owner.revision !== slot.revision || age < 0 || age >= slot.lifetime) return clear();
    if (!slot.turnId) return;
    const service = chat(), active = service.transport.active?.get(slot.threadId);
    if (active?.threadId !== slot.threadId || active.id !== slot.turnId || service.activeTurnId !== slot.turnId ||
        active.status !== service.activeTurnStatus) return clear();
    let phase = phases.get(active.status);
    if (!phase) return clear();
    if (phase === 'working' && (writing || slot.phase === 'writing')) phase = 'writing';
    if (slot.phase === phase) return;
    if (slot.terminal) return clear();
    slot.terminal = phase !== 'working' && phase !== 'writing';
    if (slot.terminal) expire(Math.min(4500, slot.lifetime - age));
    slot.phase = phase;
    try { slot.contents.send('task-progress', phase); } catch { clear(); }
  }
  function begin() {
    clear();
    const owner = source();
    if (!owner) return;
    const ticket = Symbol();
    slot = { ...owner, ticket };
    owner.window.once('hide', clear);
    owner.window.once('minimize', clear);
    owner.window.once('closed', clear);
    owner.contents.once('did-start-loading', clear);
    owner.contents.once('render-process-gone', clear);
    expire(30000);
    // Only the response to this process's foreground turn/start can bind the ID.
    // A disable, hide, reconnect or later dispatch invalidates late responses.
    return guarded((threadId, turnId, writing = false) => {
      if (slot?.ticket !== ticket || slot.turnId) return;
      sync();
      if (!slot || threadId !== slot.threadId || !valid(turnId)) return clear();
      slot.turnId = turnId;
      expire(120000);
      sync(writing === true);
    });
  }
  try { registered = shortcut.register(shortcutKey, () => { if (!closed) disable(); }) === true; }
  catch { /* The tray remains usable if the shortcut is taken. */ }
  return { begin: guarded(begin), registered, clear, sync: guarded(() => sync()),
    current: guarded(contents => {
      sync();
      return slot && slot.contents === contents ? slot.phase || null : null;
    }),
    writing: guarded((threadId, turnId) => {
      if (slot?.phase === 'working' && slot.threadId === threadId && slot.turnId === turnId) sync(true);
    }),
    close() {
      if (closed) return;
      closed = true;
      clear();
      if (registered) try { shortcut.unregister(shortcutKey); } catch { /* Shutdown. */ }
    },
  };
}

module.exports = { attach };
