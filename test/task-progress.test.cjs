'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const source = name => fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8');
const script = new vm.Script(source('task-progress.cjs'));
function fixture({ available = true } = {}) {
  const events = [], keys = [], timers = new Map();
  let now = 10000, next = 0, hotkey, disabled = 0, visible = true;
  // No filesystem, environment, log folders or network primitives in this VM.
  const context = { module: {}, Date: { now: () => now }, clearTimeout: key => timers.delete(key),
    setTimeout(fn, delay) { timers.set(++next, { fn, at: now + delay }); return next; } };
  script.runInNewContext(context);
  const advance = ms => {
    now += ms;
    for (const [key, { fn, at }] of timers) if (at <= now) { timers.delete(key); fn(); }
  };
  const win = new EventEmitter();
  win.webContents = Object.assign(new EventEmitter(), { send(channel, value) { events.push([channel, value]); } });
  const runtime = { child: { pid: 42 }, ready: true, authChanged: false, authRevision: 1,
    owned: new Set(['one', 'two']), active: new Map() };
  const chat = { threadId: 'one', transport: runtime, connection: { state: 'ready' }, simulation: false,
    get messageBuffer() { assert.fail('must not inspect messages'); },
    get rawAnswers() { assert.fail('must not inspect responses'); } };
  const shortcut = {
    register(key, fn) { keys.push(key); hotkey = fn; return available; },
    unregister(key) { keys.push('-' + key); },
  };
  const progress = context.module.exports.attach({ chat: () => chat, widget: () => visible ? win : null,
    shortcut, disable() { disabled++; progress.close(); } });
  function turn(status = 'inProgress', id = 'turn-1') {
    chat.activeTurnId = id; chat.activeTurnStatus = status;
    runtime.active.set(chat.threadId, { threadId: chat.threadId, id, status,
      get text() { assert.fail('must not read text'); }, get items() { assert.fail('must not read items'); } });
  }
  turn();
  function start() { progress.begin()?.('one', 'turn-1'); }
  return { chat, win, runtime, events, keys, timers, advance, hotkey, progress, turn, start,
    get disabled() { return disabled; }, hide() { visible = false; } };
}

test('only a local foreground acknowledgement can start progress and only fixed phases reach the widget', () => {
  const f = fixture(), p = f.progress;
  p.sync(); p.writing('one', 'turn-1');
  const confirm = p.begin();
  p.sync(); p.writing('one', 'turn-1');
  assert.deepEqual(f.events, []);
  confirm('one', 'turn-1');
  p.writing('two', 'turn-1'); p.writing('one', 'turn-2');
  assert.deepEqual(f.events, [['task-progress', 'working']]);
  for (let i = 0; i < 10000; i++) { p.writing('one', 'turn-1'); p.sync(); }
  f.turn('completed'); p.sync(); p.sync(); p.writing('one', 'turn-1');
  assert.deepEqual(f.events, ['working', 'writing', 'done'].map(x => ['task-progress', x]));
  assert.equal(f.timers.size, 1);
  f.advance(4500); p.sync();
  assert.deepEqual(f.events.at(-1), ['task-progress', null]);
  assert.equal(f.win.listenerCount('hide') + f.win.listenerCount('closed') +
    f.win.webContents.listenerCount('did-start-loading') + f.timers.size, 0);
});

test('unknown provenance, malformed acknowledgements and restored or foreign turns stay silent', () => {
  for (const mutate of [
    f => { f.runtime.child = null; }, f => { f.runtime.child = { pid: 0 }; },
    f => { f.runtime.child.killed = true; }, f => { f.runtime.authChanged = true; },
    f => { f.runtime.ready = false; }, f => { f.chat.simulation = true; },
    f => { f.runtime.child.signalCode = 'SIGTERM'; }, f => { f.runtime.closed = true; },
    f => { f.runtime.authRevision = -1; }, f => { f.runtime.owned = {}; }, f => { f.runtime.active = {}; },
    f => { f.chat.reconcileRunning = true; }, f => { f.chat.unknownExecution = true; },
    f => { f.chat.connection.state = 'error'; }, f => f.runtime.owned.clear(), f => f.hide(),
    f => f.turn('unknown'), f => f.turn('SYNTHETIC_INJECTED_TEXT'), f => f.runtime.active.clear(),
  ]) {
    const f = fixture(); mutate(f); f.start(); f.progress.sync();
    assert.deepEqual(f.events, []); f.progress.close();
  }
  for (const bad of [[], ['two','turn-1'], ['one','turn-2'], ['one',null], ['one',{}], ['one','x'.repeat(257)]]) {
    const f = fixture(); f.progress.begin()(...bad); f.progress.sync();
    assert.deepEqual(f.events, []); assert.equal(f.timers.size, 0);
  }
});

test('a thread switch, same-PID replacement, login change, reload or hide invalidates the previous slot', () => {
  for (const change of [
    f => { f.chat.threadId = 'two'; }, f => { f.runtime.child = { pid: 42 }; }, f => f.runtime.authRevision++,
    f => f.win.emit('hide'), f => f.win.emit('closed'), f => f.win.webContents.emit('did-start-loading'),
    f => f.win.emit('minimize'), f => f.win.webContents.emit('render-process-gone'),
    f => f.turn('completed', 'another-turn'), f => f.hide(), f => { f.chat.connection.state = 'error'; },
    f => { f.chat.closing = true; }, f => { f.runtime.active.get('one').threadId = 'two'; },
  ]) {
    const f = fixture(); f.start(); change(f); f.progress.sync(); f.progress.writing('one', 'turn-1');
    assert.deepEqual(f.events, [['task-progress','working'], ['task-progress',null]]);
    assert.equal(f.timers.size, 0);
  }
});

test('a destroyed window or a broken optional observer cannot throw into a chat operation', () => {
  for (const method of ['begin', 'confirm', 'sync', 'writing']) {
    const f = fixture(), p = f.progress;
    const confirm = method !== 'begin' && p.begin();
    if (method === 'sync' || method === 'writing') confirm('one', 'turn-1');
    Object.defineProperty(f.win, 'webContents', { get() { throw new Error('window destroyed'); } });
    if (method === 'confirm') confirm('one', 'turn-1');
    else p[method]('one', 'turn-1');
    assert.equal(f.timers.size, 0);
    assert.equal(f.win.eventNames().length, 0);
    assert.ok(!f.events.length || f.events.at(-1)[1] === null);
  }
  const f = fixture();
  f.win.webContents.send = () => { throw new Error('renderer gone'); };
  f.start();
  assert.equal(f.timers.size, 0);
  assert.deepEqual(f.win.webContents.eventNames(), []);
});

test('an expired, disabled or superseded request cannot reappear or keep extending a deadline', () => {
  const f = fixture(), p = f.progress;
  const late = p.begin(); f.advance(30000); late('one', 'turn-1');
  const old = p.begin(), current = p.begin();
  old('one', 'turn-1');
  assert.deepEqual(f.events, []);
  current('one', 'turn-1'); f.advance(119999); p.sync(); f.advance(1); p.sync();
  assert.deepEqual(f.events, [['task-progress','working'], ['task-progress',null]]);
  const disabled = p.begin(); f.hotkey(); disabled('one','turn-1'); p.sync(); f.hotkey(); p.close();
  assert.equal(f.disabled, 1); assert.equal(f.timers.size, 0); assert.equal(f.events.length, 2);
  assert.deepEqual(f.keys, ['Control+Alt+J','-Control+Alt+J']);
});

test('a shortcut conflict leaves tray control intact and never unregisters another owner', () => {
  for (const [status, label] of [['failed','failed'],['cancelled','stopped'],['interrupted','stopped'],['completed','done']]) {
    const f = fixture({ available: false }); f.turn(status); f.start(); f.progress.close();
    assert.deepEqual(f.events, [['task-progress',label], ['task-progress',null]]);
    assert.equal(f.progress.registered, false); assert.deepEqual(f.keys, ['Control+Alt+J']);
  }
});

test('preload revalidates hints, dropped clears expire and stale reads cannot reopen the badge', async () => {
  let api, current, sequence = 0;
  const ipc = new EventEmitter(), timers = new Map();
  ipc.invoke = async channel => { assert.equal(channel, 'task-progress-current'); return current; };
  const bridge = { exposeInMainWorld(_name, value) { api = value; } };
  const run = platform => vm.runInNewContext(source('preload.cjs'), {
    process: { platform }, require(name) { assert.equal(name, 'electron'); return { ipcRenderer: ipc, contextBridge: bridge }; },
    setTimeout(fn, ms) { timers.set(++sequence, { fn, ms }); return sequence; }, clearTimeout(id) { timers.delete(id); },
  });
  run('darwin'); assert.equal(typeof api.onTaskProgress, 'function');
  run('win32');
  const seen = [], off = api.onTaskProgress((...args) => seen.push(args));
  const flush = () => new Promise(resolve => setImmediate(resolve));
  for (const value of ['writing', { text: 'PRIVATE', kind: 'done' }, 'constructor', ['working'], null])
    ipc.emit('task-progress', {}, value, 'EXTRA_PRIVATE_ARGUMENT');
  assert.deepEqual(seen, Array.from({ length: 5 }, () => [null]));
  current = null;
  ipc.emit('task-progress', {}, 'writing'); await flush(); assert.deepEqual(seen.at(-1), [null]);
  current = 'writing';
  ipc.emit('task-progress', {}, 'writing'); await flush(); assert.deepEqual(seen.at(-1), ['writing']);
  const timeout = [...timers.values()].find(entry => entry.ms === 1500);
  let late;
  current = new Promise(resolve => { late = resolve; });
  [...timers.values()].find(entry => entry.ms === 600).fn();
  timeout.fn(); late('writing'); await flush();
  assert.deepEqual(seen.at(-1), [null]); assert.equal(timers.size, 0);
  current = 'done';
  ipc.emit('task-progress', {}, 'done'); ipc.emit('task-progress-reset', {}); await flush();
  assert.deepEqual(seen.at(-1), [null]);
  off(); ipc.emit('task-progress', {}, 'working');
  assert.equal(ipc.listenerCount('task-progress') + ipc.listenerCount('task-progress-reset') + timers.size, 0);
});

test('readback is widget-specific, observes instance replacement and cannot extend the two-minute deadline', () => {
  const f = fixture();
  f.start();
  assert.equal(f.progress.current({}), null);
  assert.equal(f.progress.current(f.win.webContents), 'working');
  f.advance(119999); f.turn('completed'); f.progress.sync();
  assert.equal(f.progress.current(f.win.webContents), 'done');
  f.advance(1); assert.equal(f.progress.current(f.win.webContents), null);
  const other = fixture(); other.start();
  other.chat.transport = { ...other.runtime };
  assert.equal(other.progress.current(other.win.webContents), null);
  assert.deepEqual(other.events.at(-1), ['task-progress', null]);
});

test('Tray opt-in is independent of stored preferences, demo mode and local control', () => {
  const main = source('main.cjs');
  for (const [platform, demoMode] of [['darwin',false], ['linux',false], ['win32',true], ['win32',false]]) {
    let menu, registrations = 0, unregisters = 0, loads = 0;
    const noTray = platform === 'linux';
    const context = { process: { platform }, linux: platform === 'linux', demoMode, quitting: false, settings: { taskProgress: true, sound: false },
      widget: null, chatService: null, taskProgress: undefined, t: s => s, i18n: {},
      settingsWindow: noTray ? { isDestroyed: () => false, setTitle() {}, setMenu(items) { menu = items[0].submenu; } } : null,
      globalShortcut: { register() { registrations++; return true; }, unregister() { unregisters++; } },
      tray: noTray ? null : { setToolTip() {}, setContextMenu(value) { menu = value; } }, Menu: { buildFromTemplate: x => x },
      show() {}, hide() {}, openSettings() {}, openChatManager() {}, resetPosition() {}, characterMenuItems: () => [],
      require(id) { assert.equal(id, './task-progress.cjs'); loads++; return require('../src/task-progress.cjs'); } };
    vm.runInNewContext(main.slice(main.indexOf('function setTaskProgress('),main.indexOf('function characterMenuItems(')) + '\nupdateTray();', context);
    const item = () => menu.find(entry => entry.label?.includes('聊天进度'));
    assert.equal(loads + registrations, 0);
    if (demoMode) { assert.equal(item(), undefined); continue; }
    assert.equal(item().checked, false);
    item().click({ checked: true }); assert.equal(item().checked, true); assert.equal(registrations, 1);
    item().click({ checked: false }); assert.equal(item().checked, false); assert.equal(unregisters, 1);
    assert.deepEqual(context.settings,{ taskProgress: true, sound: false });
    assert.doesNotMatch(main.slice(main.indexOf('function action('), main.indexOf('let conversationServices')), /taskProgress|task-progress/);
    assert.doesNotMatch(main.slice(main.indexOf('async function startControl()'), main.indexOf('if (!app.requestSingleInstanceLock()')), /taskProgress|task-progress/);
  }
});
