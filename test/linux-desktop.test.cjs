'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { prepareLinux, standalone, linuxSurface } = require('../src/linux-desktop.cjs');
const { findCodexCandidate, resolveCodexExecutable } = require('../src/codex-cli.cjs');
const { control, desktopId, normalizeAppPermissions } = require('../distribution/linux/build.cjs');

test('Ubuntu offers manual selection only and never turns a stale saved ID into an automatic selection', () => {
  const text = fs.readFileSync(path.join(__dirname, '../src/widget.js'), 'utf8');
  const picker = text.slice(text.indexOf('function populateConversationChoices('), text.indexOf('async function inspectConversation('));
  const options = [];
  const select = { replaceChildren() { options.length = 0; }, append(o) { options.push(o); } };
  const context = { current: { linuxStandalone: true }, document: { createElement: () => ({}) }, $: () => select, t: s => s };
  vm.runInNewContext("'use strict'; let conversationSelectionMode, lastConversationChoices;\n" + picker, context);
  const threads = [{ id: 'one', title: 'Synthetic chat' }];
  assert.equal(context.populateConversationChoices({ selectionMode: 'auto', selectedId: 'one', threads }), '');
  assert.deepEqual(options.map(o => o.value), ['', 'one']);
  assert.equal(context.populateConversationChoices({ selectionMode: 'manual', selectedId: 'one', threads }), 'one');
  assert.equal(context.populateConversationChoices({ selectionMode: 'manual', selectedId: 'one', threads: [] }), '');
  assert.equal(options.length, 1);
  context.current.linuxStandalone = false;
  assert.equal(context.populateConversationChoices({ selectionMode: 'auto', threads }), '@auto');
  assert.deepEqual(options.map(o => o.value), ['@auto', '', 'one']);
});

test('Linux chooses XWayland when present, respects explicit Ozone and anchors configured paths', () => {
  const switches = new Map();
  const app = { commandLine: {
    hasSwitch: name => switches.has(name),
    appendSwitch: (name, value) => switches.set(name, value),
  } };
  prepareLinux(app, { WAYLAND_DISPLAY: 'wayland-0' });
  assert.equal(switches.size, 0);
  const env = { DISPLAY: ':93', WAYLAND_DISPLAY: 'wayland-0',
    CODEX_HOME: './中文 路径', CODEX_MAID_CODEX_PATH: './bin 目录/codex' };
  prepareLinux(app, env);
  assert.deepEqual([...switches], [['ozone-platform', 'x11']]);
  assert.equal(env.CODEX_HOME, path.resolve('./中文 路径'));
  assert.equal(env.CODEX_MAID_CODEX_PATH, path.resolve('./bin 目录/codex'));
  switches.set('ozone-platform', 'wayland');
  env.CODEX_MAID_CODEX_PATH = 'codex';
  prepareLinux(app, env);
  assert.equal(switches.get('ozone-platform'), 'wayland');
  assert.equal(env.CODEX_MAID_CODEX_PATH, 'codex');
});

test('Linux CLI lookup skips relative and non-executable PATH entries and handles GUI login environments', async () => {
  const tried = [], files = new Set(['/home/名字/.local/bin/codex', '/opt/tool bin/codex', '/snap/bin/codex']);
  const fileSystem = {
    statSync(file) { tried.push(file); return { isFile: () => true }; },
    accessSync(file, mode) {
      assert.equal(mode, fs.constants.X_OK);
      if (!files.has(file)) throw new Error('EACCES');
    },
  };
  const env = { HOME: '/home/名字', PATH: '.::relative:/opt/missing:/opt/tool bin' };
  const options = { env, platform: 'linux', fileSystem };
  assert.equal(findCodexCandidate(null, options), '/opt/tool bin/codex');
  assert.deepEqual(tried, ['/opt/missing/codex', '/opt/tool bin/codex']);
  env.PATH = '/bin';
  assert.equal(findCodexCandidate(null, options), '/home/名字/.local/bin/codex');
  assert.equal(findCodexCandidate(null, { ...options, excludedPaths: ['/home/名字/.local/bin/codex'] }), '/snap/bin/codex');
  files.clear();
  let probes = 0;
  await assert.rejects(resolveCodexExecutable(null, { platform: 'linux',
    find: () => findCodexCandidate(null, options), queryDesktop() { probes++; } }), { code: 'CLI_MISSING' });
  assert.equal(probes, 0);
});

test('Linux keeps local usage available when the CLI is missing', { skip: process.platform !== 'linux' }, async t => {
  const { CodexDataSource } = require('../src/codex-data.cjs');
  const codexHome = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'Linux 配额 '));
  t.after(() => fs.rmSync(codexHome, { recursive: true, force: true }));
  const source = new CodexDataSource({
    codexHome,
    server: { connect() { throw Object.assign(new Error('missing'), { code: 'CLI_MISSING' }); }, close() {} },
    localReader: { read: async () => ({ today: { tokens: 456 } }) },
  });
  try {
    const data = await source.read();
    assert.equal(data.status, 'partial');
    assert.equal(data.today.tokens, 456);
    assert.equal(data.account, null);
    assert.deepEqual(data.buckets, []);
    assert.match(data.error, /CODEX_MAID_CODEX_PATH/);
    assert.doesNotMatch(data.error, /codex\.exe/);
  } finally { source.close(); }
});

test('Linux does not hide the widget when imported preferences require a Windows host', () => {
  const imported = { followCodex: true, stayInCodexWindow: true, scale: 1.4, alwaysOnTop: false };
  assert.deepEqual(standalone(Object.freeze(imported)), { ...imported, followCodex: false, stayInCodexWindow: false });
  assert.ok(imported.followCodex && imported.stayInCodexWindow);
});

function surface() {
  const win = new EventEmitter();
  const sent = [], ignored = [], shapes = [];
  win.webContents = new EventEmitter();
  win.webContents.send = (...args) => sent.push(args);
  win.setIgnoreMouseEvents = (...args) => ignored.push(args);
  win.setShape = rects => { assert.ok(rects.length, 'never pass an empty native shape'); shapes.push(rects); };
  win.isDestroyed = () => false;
  win.getContentBounds = () => ({ x: -500, y: 25, width: 200, height: 250 });
  return { win, api: linuxSurface(win), sent, ignored, shapes };
}

test('Linux applies only bounded native window shapes, with no cursor polling or input toggling', () => {
  const { api, win, shapes, ignored } = surface();
  const box = { x: 10, y: 25, width: 190, height: 225 };
  api.shape([box]);
  for (const data of [null, {}, [null], Array(13).fill(box), [{ ...box, x: -1 }], [{ ...box, width: 0 }],
    [{ ...box, y: 26 }], [{ ...box, width: 191 }], [{ ...box, height: .99 }], [{ ...box, y: Infinity }]]) api.shape(data);
  api.shape([]);
  win.isDestroyed = () => true;
  api.shape([box]);
  assert.deepEqual(shapes, [[box], [{ x: 0, y: 0, width: 200, height: 250 }]]);
  assert.deepEqual(ignored, []);
});

test('Linux explicit click-through allows unclipped animation and restores the latest shape on exit', () => {
  const { api, win, sent, ignored, shapes } = surface();
  const before = [{ x: 10, y: 10, width: 20, height: 30 }];
  const after = [{ x: 15, y: 25, width: 20, height: 30 }];
  api.shape(before);
  api.setClickThrough(true);
  api.shape(after);
  api.setClickThrough(true);
  assert.deepEqual(ignored, [[true]]);
  const full = [{ x: 0, y: 0, width: 200, height: 250 }];
  assert.deepEqual(shapes, [before, full]);
  win.emit('resize');
  assert.deepEqual(shapes, [before, full, full]);
  api.setOpacity(.45);
  win.webContents.emit('did-finish-load');
  assert.deepEqual(sent, [['linux-opacity', .45], ['linux-opacity', .45]]);
  api.setClickThrough(false);
  assert.deepEqual(ignored, [[true], [false]]);
  assert.deepEqual(shapes, [before, full, full, after]);
});

const preload = fs.readFileSync(path.join(__dirname, '../src/linux-preload.cjs'), 'utf8');
function preloadContext() {
  const sent = [], style = {}, ipcRenderer = new EventEmitter(), window = new EventEmitter();
  ipcRenderer.send = (...args) => sent.push(JSON.parse(JSON.stringify(args)));
  window.addEventListener = window.on;
  const context = { require: name => { assert.equal(name, 'electron'); return { ipcRenderer }; },
    process: { isMainFrame: true }, location: { protocol: 'file:', pathname: '/app.asar/src/index.html' },
    document: { documentElement: { style } }, window };
  return { context, sent, style, ipcRenderer };
}

test('Linux shape and visual opacity are isolated to the local widget preload', () => {
  const { context, style, ipcRenderer } = preloadContext();
  vm.runInNewContext(preload, { ...context, location: { protocol: 'file:', pathname: '/src/settings.html' } });
  vm.runInNewContext(preload, { ...context, process: { isMainFrame: false } });
  vm.runInNewContext(preload, { ...context, location: { ...context.location, protocol: 'https:' } });
  assert.equal(ipcRenderer.eventNames().length, 0);
  assert.equal(context.window.eventNames().length, 0);
  vm.runInNewContext(preload, context);
  ipcRenderer.emit('linux-opacity', {}, .6);
  ipcRenderer.emit('linux-opacity', {}, NaN);
  assert.equal(style.opacity, '0.6');
});

test('Linux shape includes labels and animated elements and coalesces redundant layout updates', () => {
  const { context, sent } = preloadContext();
  const callbacks = [], observers = [], events = new Map();
  const part = (name, left, top, width, height, opacity = '1') => ({
    classList: { contains: value => value === name },
    bounds: { left, top, width, height, right: left + width, bottom: top + height },
    getBoundingClientRect() { return this.bounds; },
    getAnimations() { return this.animations || []; },
    opacity,
  });
  const character = part('character', 33.2, 107.4, 198, 183);
  const demo = part('demo-label', 10, 1.2, 55, 9);
  const toolbar = part('toolbar', 17.4, 220, 18, 40, '0');
  const motion = part('bubble-motion', 0, 0, 228, 288);
  class Watch {
    constructor(callback) { observers.push(callback); }
    observe() {}
  }
  Object.assign(context, { innerWidth: 228, innerHeight: 288, MutationObserver: Watch, ResizeObserver: Watch,
    requestAnimationFrame: cb => callbacks.push(cb), getComputedStyle: el => el });
  Object.assign(context.document, { querySelectorAll: selector => {
    assert.match(selector, /#task-progress/);
    return [character, demo, toolbar];
  }, addEventListener: (name, cb) => events.set(name, cb),
    getElementById: () => motion, body: {} });
  vm.runInNewContext(preload, context);
  context.window.emit('DOMContentLoaded');
  const flush = () => {
    for (const notify of observers) notify();
    assert.equal(callbacks.length, 1);
    callbacks.shift()();
  };
  flush();
  assert.deepEqual(sent.at(-1), ['linux-shape', [
    { x: 29, y: 103, width: 199, height: 185 }, { x: 7, y: 0, width: 61, height: 14 },
  ]]);
  flush();
  assert.equal(sent.length, 1);
  motion.animations = [{ playState: 'running' }];
  flush();
  assert.deepEqual(sent.at(-1), ['linux-shape', []]);
  motion.animations = [];
  toolbar.opacity = '1';
  flush();
  assert.deepEqual(sent.at(-1)[1][2], { x: 6, y: 209, width: 41, height: 62 });
  const move = events.get('pointermove');
  move({ target: { closest: () => character } });
  flush();
  assert.deepEqual(sent.at(-1), ['linux-shape', []]);
  character.animations = [{ playState: 'running' }];
  flush();
  character.animations = [];
  move({ target: { closest: () => null }, buttons: 1 });
  flush();
  assert.equal(sent.length, 4);
  move({ target: { closest: () => null }, buttons: 0 });
  flush();
  assert.deepEqual(sent.at(-1), sent[2]);
});

test('Linux index can replace a failed child and close cleanly even when the model is unavailable',
  { skip: process.platform !== 'linux', timeout: 45000 }, async t => {
    const { once } = require('node:events');
    const { createChatProject } = require('../src/chat-project.cjs');
    const { ChatHistory } = require('../src/chat-history.cjs');
    const temporary = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'linux-index-restart-'));
    const project = createChatProject({ parentDir: temporary, userNickname: '离线 测试' });
    const history = new ChatHistory({ projectRoot: project.root, measure: Buffer.byteLength,
      semanticOptions: { resourceRoot: temporary } });
    t.after(async () => { await history.close(); fs.rmSync(temporary, { recursive: true, force: true }); });
    await history.syncIndex({ waitSemantic: true });
    const first = history.worker;
    assert.equal(history.health().semantic, 'unavailable');
    const failed = once(first, 'error');
    await first.terminate();
    const [error] = await failed;
    assert.equal(error.message, 'CHAT_HISTORY_WORKER_FAILED');
    assert.equal(history.worker, null);
    await history.syncIndex({ waitSemantic: true });
    assert.notEqual(history.worker, first);
    const exited = once(history.worker, 'exit');
    await history.close();
    assert.deepEqual(await exited, [0]);
    assert.equal(history.worker, null);
  });

test('Ubuntu packaging fixes writable Electron payloads and rejects links before changing their targets', () => {
  const base = path.resolve('临时 目录', 'Ubuntu app');
  const entries = new Map([
    [base, { dir: ['locales', 'chrome-sandbox', 'libffmpeg.so'], mode: 0o700 }],
    [path.join(base, 'locales'), { dir: ['中文.pak'], mode: 0o777 }],
    [path.join(base, 'locales', '中文.pak'), { mode: 0o666 }],
    [path.join(base, 'chrome-sandbox'), { mode: 0o4755 }],
    [path.join(base, 'libffmpeg.so'), { mode: 0o777 }],
  ]);
  const modes = new Map();
  const fileSystem = {
    lstatSync(target) {
      const item = entries.get(target);
      return { mode: item.mode, nlink: item.nlink ?? 1,
        isDirectory: () => !!item.dir, isFile: () => !item.dir && !item.link };
    },
    readdirSync: target => entries.get(target).dir,
    chmodSync: (target, mode) => modes.set(target, mode),
  };
  normalizeAppPermissions(base, fileSystem);
  assert.equal(modes.size, entries.size);
  for (const target of entries.keys()) assert.equal(modes.get(target), target.endsWith('.pak') ? 0o644 : 0o755);
  const link = path.join(base, 'locales', 'link');
  entries.get(path.dirname(link)).dir.push('link');
  for (const item of [{ link: true }, { nlink: 2, mode: 0o666 }]) {
    entries.set(link, item);
    assert.throws(() => normalizeAppPermissions(base, fileSystem), /link or special file/);
    assert.equal(modes.has(link), false);
  }
});

test('Ubuntu candidate matches desktop launcher, prerequisite versions and native sandbox profile', () => {
  const directory = path.resolve(__dirname, '../distribution/linux');
  const info = control('1.2.3', 456);
  assert.match(info, /^Version: 1\.2\.3~rc1$/m);
  assert.match(info, /^Architecture: amd64$/m);
  assert.match(info, /^Depends: apparmor .*libgtk-3-0t64/m);
  assert.throws(() => control('1.2.3\nDepends: other', 456));
  assert.throws(() => control('1.2.3', -1));
  const filename = require('../package.json').desktopName;
  assert.equal(filename, desktopId + '.desktop');
  const desktop = fs.readFileSync(path.join(directory, filename), 'utf8');
  assert.ok(desktop.split(/\r?\n/).includes('StartupWMClass=' + desktopId));
  assert.deepEqual(desktop.split(/\r?\n/).filter(line => line.startsWith('Exec=')),
    ['Exec=/usr/bin/codex-maid-widget', 'Exec=/usr/bin/codex-maid-widget --settings']);
  const profile = fs.readFileSync(path.join(directory, 'codex-maid-widget.apparmor'), 'utf8');
  assert.match(profile, /profile codex-maid-widget \/opt\/codex-maid-widget\/codex-maid-widget flags=/);
  assert.match(profile, /^\s*userns,$/m);
  for (const file of ['build.cjs', 'postinst', 'prerm', filename]) {
    assert.doesNotMatch(fs.readFileSync(path.join(directory, file), 'utf8'), /--no-sandbox|--disable-setuid-sandbox|apparmor_restrict_unprivileged_userns/);
  }
});
