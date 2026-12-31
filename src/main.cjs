'use strict';
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, globalShortcut, dialog, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');
const i18n = require('./i18n.js');
const { t } = i18n;
const { readSettings, writeSettings, sanitize, widgetDimensions, bubbleLayout, constrainPosition, snapBounds, mirrorForBounds, bottomCorner, cornerPeekOffset, projectVisualBounds } = require('./settings.cjs');
const { CharacterLibrary } = require('./character-library.cjs');
const { CodexDataSource } = require('./codex-data.cjs');
const { CodexDesktopMonitor, buildLaunchArgs } = require('./codex-desktop.cjs');
const { watchAuthChanges } = require('./auth-change-watch.cjs');
const { launchThroughExplorer } = require('./windows-launch.cjs');
const { prepareDataHome } = require('./data-home.cjs');
const { readDesktopObservation } = require('./desktop-observation.cjs');
app.setName('codex-maid-widget');
const demoMode = process.argv.includes('--demo');
const root = path.join(__dirname, '..');
const windowIcon = process.platform === 'win32' ? path.join(root, 'assets', 'app-icon.ico') : path.join(root, 'assets', 'icons', 'app-256.png');
const dataDir = prepareDataHome({legacyDir:app.getPath('userData')});
process.env.CODEX_MAID_HOME = dataDir;
fs.mkdirSync(dataDir,{recursive:true});
app.setPath('userData',dataDir);
const settingsFile = path.join(dataDir, 'settings.json');
const linux = process.platform === 'linux' ? require('./linux-desktop.cjs') : null;
let settings = readSettings(settingsFile);
const stored = settings;
if (linux) settings = linux.standalone(settings);
let linuxWindow;
i18n.setLocale(settings.language);
let settingsRevision = 0;
let accountRegistry, accountAlarm, accountStorageError = false;
function accountManagement() {
  const view = accountRegistry?.snapshot(demoMode ? null : source?.accountIdentity) || { accounts: [], count: 0 };
  return { ...view, storageError: accountStorageError || view.storageError === true };
}
function notifyAccountReset(event) {
  if (quitting) return;
  const account = accountManagement().accounts.find(value => value.id === event.id);
  if (widget && !widget.isDestroyed()) widget.webContents.send('account-reset', {
    id: event.id, label: account ? i18n.accountLabel(account) : event.label, resetsAt: event.resetsAt, estimated: event.estimated,
  });
  broadcast();
}
let widget, settingsWindow, chatWindow, chatService, tray, source, timer, controlServer, library, desktopMonitor, stopAuthWatch, authRefreshTimer;
let resetForecastSource, taskProgress;
let ipPuritySource;
let followRegistered = null, followLaunchGeneration = 0, refreshGeneration = 0;
const followSupported = process.platform === 'win32' && app.isPackaged && !demoMode;
let followError = '';
let snapshot = { status: 'connecting', buckets: [], today: null, lastTurn: null };
let quitting = false, quotaQuitPending = false, drag = null, refreshing = null, ownsControl = false;
let chatQuitPreparing = false, chatQuitPrepared = false;
let widgetInputSequence = 0;
let windowMode = null;
let widgetManuallyHidden = false;
let lastCorner = null;
let visualMotion = null, poseTimer = null, poseResume = null, poseEpoch = 0;
let cornerPeekPreview = null, appearancePreview = null, appearancePreviewOrigin = null;
// The last target display, in DIP. Host containment owns its own size policy.
let desktopArea = null;
function save() {
  // Keep imported Windows preferences intact when using a shared profile.
  writeSettings(settingsFile, linux ? { ...settings, followCodex: stored.followCodex,
    stayInCodexWindow: stored.stayInCodexWindow } : settings);
}
function state() {
  const characters = library.list();
  const active = characters.find(item => item.id === settings.activeCharacterId && item.available) || characters.find(item => item.id === library.defaultId);
  const dock = cornerDockState();
  const { scale, bubbleScale } = effectiveAppearanceSettings();
  return { settings, settingsRevision, linuxStandalone: !!linux, bubbleLayout: bubbleLayout(scale, bubbleScale, layoutArea()), snapshot, resetForecast: resetForecastSource?.snapshot() || { status: 'connecting', source: 'https://codex-reset.com/' }, ipPurity: ipPuritySource?.snapshot() || { status: 'idle' }, demo: demoMode, version: app.getVersion(), characters, followSupported, followError: t(followError), windowContainment: windowModeState(), cornerDock: dock, visualPose: visualPoseState(dock),
    activeCharacterId: active.id, characterUrl: active.url, characterName: i18n.characterName(active), accountManagement: accountManagement() };
}
function broadcast() {
  taskProgress?.sync();
  for (const win of [widget, settingsWindow, chatWindow]) if (win && !win.isDestroyed()) win.webContents.send('state', state());
}
function broadcastWidgetState() {
  if (widget && !widget.isDestroyed()) widget.webContents.send('state', state());
}
function effectivePeekSettings() {
  const appearance = effectiveAppearanceSettings();
  const { bubbleScale } = bubbleLayout(appearance.scale, appearance.bubbleScale, layoutArea());
  return { ...appearance, bubbleScale, ...(settings.peekAtCorners && cornerPeekPreview) };
}
function effectiveAppearanceSettings() {
  return appearancePreview ? { ...settings, ...appearancePreview } : settings;
}
function appearanceBounds(origin) {
  const area = origin.contained ? windowMode.getArea() : screen.getDisplayMatching(origin.bounds).workArea;
  if (!area) return null;
  const size = dimensions(origin.contained ? null : area);
  // Reproject the original point on a moving host before changing size.
  // Derive every draft from that point, never from a rounded HWND readback.
  const bounds = origin.bounds;
  const x = bounds.x + (origin.contained && origin.area ? area.x - origin.area.x : 0);
  const y = bounds.y + (origin.contained && origin.area ? area.y - origin.area.y : 0);
  const position = origin.corner ? {
    x: origin.corner === 'left' ? area.x : area.x + area.width - size.width,
    y: area.y + area.height - size.height,
  } : origin.bubbleResize ? {
    x: origin.mirror ? x : x + bounds.width - size.width,
    y: y + bounds.height - size.height,
  } : { x, y };
  return { ...constrainPosition({ ...position, ...size }, area), ...size };
}
function captureAppearanceOrigin() {
  const contained = windowMode?.enabled === true;
  const bounds = { ...(contained ? windowMode.getBounds() : widget.getBounds()), ...dimensions() };
  const area = contained ? windowMode.getArea() : screen.getDisplayMatching(bounds).workArea;
  return { bounds, area, contained, mirror: settings.mirror, corner: area ? dockCorner(bounds, area) : null };
}
function applyAppearanceGeometry(origin, resize = true) {
  if (!widget || widget.isDestroyed()) return;
  (linuxWindow || widget).setOpacity(effectiveAppearanceSettings().opacity);
  if (!resize) return;
  // Preserve a held world point while the native surface takes its new size.
  // Normal idle resize uses the first real bounds, never a previous preview.
  if (visualMotion?.visual) {
    const area = poseArea(visualMotion.visual);
    if (area) {
      if (!windowMode?.enabled) desktopArea = area;
      const projected = projectVisualBounds({ ...visualMotion.visual, ...dimensions() }, area);
      visualMotion.offset = projected.offset;
      if (!windowMode?.moveTo(projected.bounds.x, projected.bounds.y)) widget.setBounds(projected.bounds);
    }
  } else if (windowMode?.enabled) {
    // A normalized host anchor is correct for an overall resize. A bubble
    // resize instead keeps the companion still and updates that anchor.
    const bounds = origin.bubbleResize && origin.area && appearanceBounds(origin);
    if (bounds) windowMode.moveTo(bounds.x, bounds.y);
    windowMode.refreshSize(); // also hides the surface if it cannot fit
  } else {
    const bounds = appearanceBounds(origin), current = widget.getBounds();
    desktopArea = screen.getDisplayMatching(origin.bounds).workArea;
    if (['x', 'y', 'width', 'height'].some(key => current[key] !== bounds[key])) setDesktopBounds(bounds);
  }
}
function clearPreviews(notify = true, restore = true) {
  const origin = appearancePreviewOrigin, changed = !!cornerPeekPreview || !!appearancePreview;
  cornerPeekPreview = null; appearancePreview = null; appearancePreviewOrigin = null;
  if (origin && restore) applyAppearanceGeometry(origin);
  if (notify && changed) broadcastWidgetState();
  return origin;
}
function previewAppearance(patch) {
  if (patch === null) { clearPreviews(); return state(); }
  const limits = { scale: [0.6, 1.6], bubbleScale: [0.8, 1.4], opacity: [0.35, 1] };
  const keys = patch && typeof patch === 'object' && !Array.isArray(patch) ? Reflect.ownKeys(patch) : [];
  if (!keys.length || keys.some(key => !Object.hasOwn(limits, key) || typeof patch[key] !== 'number' ||
    !Number.isFinite(patch[key]) || patch[key] < limits[key][0] || patch[key] > limits[key][1])) {
    throw new TypeError(t('无效的外观预览参数'));
  }
  const before = dimensions();
  if (!appearancePreviewOrigin) appearancePreviewOrigin = captureAppearanceOrigin();
  if (Object.hasOwn(patch, 'bubbleScale')) appearancePreviewOrigin.bubbleResize = true;
  appearancePreview = { ...appearancePreview, ...patch };
  const after = dimensions(), resized = before.width !== after.width || before.height !== after.height;
  applyAppearanceGeometry(appearancePreviewOrigin, resized);
  broadcastWidgetState(); return state();
}
function previewCornerPeek(patch) {
  if (patch === null) { clearPreviews(); return state(); }
  if (patch !== null) {
    const keys = patch && typeof patch === 'object' && !Array.isArray(patch) ? Reflect.ownKeys(patch) : [];
    if (!keys.length || keys.some(key => !['peekSidePercent', 'peekBottomPercent'].includes(key) ||
      typeof patch[key] !== 'number' || !Number.isFinite(patch[key]) || !Number.isInteger(patch[key]) || patch[key] < 0 || patch[key] > 200)) {
      throw new TypeError(t('无效的底角预览参数'));
    }
  }
  // This synchronous overlay never changes preferences, native bounds or timers.
  // The settings renderer serializes previews before commit/cancel, so a late
  // promise result cannot reapply an earlier draft after this overlay is cleared.
  cornerPeekPreview = settings.peekAtCorners && patch !== null ? { ...cornerPeekPreview, ...patch } : null;
  broadcastWidgetState();
  return state();
}
function saveDraggedPosition(position, area) {
  let saved = position;
  const size = widgetDimensions(settings.scale, settings.bubbleScale, windowMode?.enabled ? null : area);
  if (appearancePreview) {
    const preview = { ...position, ...dimensions() }, corner = dockCorner(preview, area);
    const target = corner ? { x: corner === 'left' ? area.x : area.x + area.width - size.width,
      y: area.y + area.height - size.height } : appearancePreviewOrigin?.bubbleResize ? {
        x: position.mirror ? position.x : position.x + preview.width - size.width,
        y: position.y + preview.height - size.height,
      } : position;
    saved = snapBounds({ ...target, ...size }, area);
    if (appearancePreviewOrigin && (!windowMode?.enabled || appearancePreviewOrigin.bubbleResize)) {
      // A real drag is user intent. Its saved-size destination supersedes the
      // original preview anchor, without recording temporary preview bounds.
      appearancePreviewOrigin.bounds = { x: saved.x, y: saved.y, ...size };
      appearancePreviewOrigin.corner = dockCorner(appearancePreviewOrigin.bounds, area);
      appearancePreviewOrigin.mirror = saved.mirror;
      appearancePreviewOrigin.area = area;
    }
  }
  if (!windowMode?.enabled) settings.position = { x: saved.x, y: saved.y };
  settings.mirror = mirrorForBounds({ ...saved, ...size }, area, settings);
  save();
}
function layoutArea() { return windowMode?.enabled ? null : desktopArea; }
function dimensions(area = layoutArea()) {
  const { scale, bubbleScale } = effectiveAppearanceSettings();
  return widgetDimensions(scale, bubbleScale, area);
}
function dockCorner(bounds, area, mirror = settings.mirror) {
  const corner = bottomCorner(bounds, area);
  // An exact-width fit touches both edges. Keep the side for the next
  // display change or preview, including when the character is mirrored.
  return corner && bounds.width === area.width && mirror ? 'left' : corner;
}
function savedDesktopBounds(preferences) {
  const { position, scale, bubbleScale } = preferences;
  // A saved origin can be on a narrow display while most of the
  // unconstrained rectangle would overlap its larger neighbour.
  const display = position ? screen.getDisplayNearestPoint?.(position) ||
    screen.getDisplayMatching({ ...position, ...widgetDimensions(scale, bubbleScale) }) : screen.getPrimaryDisplay();
  const area = display.workArea;
  const size = widgetDimensions(scale, bubbleScale, area);
  const point = position || { x: area.x + area.width - size.width, y: area.y + area.height - size.height };
  return { area, bounds: { ...constrainPosition({ ...point, ...size }, area), ...size } };
}
function setDesktopBounds(bounds) {
  widget.setBounds(bounds);
  if (process.platform !== 'win32' || !desktopArea || drag?.moved || visualMotion) return;
  // Windows encloses both the physical and DIP rectangles. At 125%
  // even a position change can add a second DIP. A constrained desktop
  // needs room for that rounding. Ordinary drags keep the preferred size.
  const { scale, bubbleScale } = effectiveAppearanceSettings();
  const preferred = widgetDimensions(scale, bubbleScale);
  const tight = preferred.width >= desktopArea.width || preferred.height >= desktopArea.height;
  const maxWidth = tight ? Math.min(desktopArea.width, bounds.width + 1) : desktopArea.width;
  const maxHeight = tight ? Math.min(desktopArea.height, bounds.height + 1) : desktopArea.height;
  // Recheck after moving or resizing. Start fresh on every placement.
  const request = { ...bounds };
  for (let pass = 0; pass < 3; pass++) {
    const actual = widget.getBounds();
    const point = constrainPosition(actual, desktopArea);
    const extraX = Math.max(0, actual.width - maxWidth);
    const extraY = Math.max(0, actual.height - maxHeight);
    if (!extraX && !extraY && point.x === actual.x && point.y === actual.y) break;
    if (extraX) request.width = Math.max(1, request.width - extraX);
    else request.x += point.x - actual.x;
    if (extraY) request.height = Math.max(1, request.height - extraY);
    else request.y += point.y - actual.y;
    widget.setBounds({ ...request });
  }
}
function refitDesktop() {
  if (quitting || !widget || widget.isDestroyed() || windowMode?.enabled) return;
  const bounds = { ...widget.getBounds(), ...dimensions() };
  const area = screen.getDisplayMatching(bounds).workArea;
  const corner = desktopArea && dockCorner(bounds, desktopArea);
  desktopArea = area;
  if (visualMotion?.visual) {
    applyVisualPose(visualMotion.visual, visualMotion.phase, area);
    return;
  }
  // Changing the work area is not a drag. Keep a docked corner or the
  // companion's bottom anchor, without overwriting saved preferences.
  const target = appearanceBounds({ bounds, corner, mirror: settings.mirror, bubbleResize: true });
  setDesktopBounds(target);
  syncMirror(); broadcast();
}
function cornerDockState() {
  if (!widget || widget.isDestroyed()) return { corner: null, peeking: false };
  const contained = windowMode?.enabled;
  const bounds = { ...(contained ? windowMode.getBounds() : widget.getBounds()), ...dimensions() };
  const area = contained ? windowMode.getArea() : screen.getDisplayMatching(bounds).workArea;
  // Minimize keeps the native child composed; retain its parked appearance.
  const corner = area ? dockCorner(bounds, area) : contained ? lastCorner : null;
  lastCorner = corner;
  return { corner, peeking: !!corner && settings.peekAtCorners && !drag?.moved && !visualMotion };
}
function visualPoseState(dock = cornerDockState()) {
  return { offset: visualMotion ? { ...visualMotion.offset } : cornerPeekOffset(dock.peeking ? dock.corner : null, dimensions(), effectivePeekSettings()), moving: !!visualMotion };
}
function cancelPose(clear = false) {
  poseEpoch++; clearTimeout(poseTimer); poseTimer = null; poseResume = null;
  if (clear) visualMotion = null;
}
function poseArea(visual) {
  return windowMode?.enabled ? windowMode.getArea() : screen.getDisplayMatching({ ...visual, ...dimensions() }).workArea;
}
function applyVisualPose(visual, phase, area = poseArea(visual)) {
  if (!area) return false;
  if (!windowMode?.enabled) desktopArea = area;
  const projected = projectVisualBounds({ ...visual, ...dimensions() }, area);
  // Native position + visual remainder always equals the pointer's world point.
  visualMotion = { visual: { ...visual }, offset: projected.offset, phase };
  setWidgetPosition(projected.bounds.x, projected.bounds.y, area);
  broadcast();
  return true;
}
function rebasePoseDrag() {
  if (!drag?.poseMode || !windowMode?.enabled) return;
  const area = windowMode.getArea();
  if (!area || drag.area && ['x', 'y', 'width', 'height'].every(key => area[key] === drag.area[key])) return;
  // Native children move with their host before the next pointer event. Keep
  // that composed position and apply only the next unprocessed mouse delta.
  const bounds = windowMode.getBounds(), offset = visualPoseState().offset;
  const visual = { x: bounds.x + offset.x, y: bounds.y + offset.y };
  drag.visualOrigin = { x: visual.x - (drag.lastCursor.x - drag.cursor.x), y: visual.y - (drag.lastCursor.y - drag.cursor.y) };
  drag.visual = visual; drag.area = { ...area };
  if (visualMotion) visualMotion.visual = { ...visual };
}
function settleVisualPose(from, canonical, area) {
  cancelPose();
  const epoch = poseEpoch, size = dimensions(), started = Date.now();
  const anchor = { x: area.width > size.width ? (canonical.x - area.x) / (area.width - size.width) : 1,
    y: area.height > size.height ? (canonical.y - area.y) / (area.height - size.height) : 1 };
  const offset = cornerPeekOffset(settings.peekAtCorners ? dockCorner({ ...canonical, ...size }, area) : null, size, effectivePeekSettings());
  const target = { x: canonical.x + offset.x, y: canonical.y + offset.y };
  if (Math.hypot(target.x - from.x, target.y - from.y) < 0.01) {
    visualMotion = null; setWidgetPosition(canonical.x, canonical.y); broadcast(); return;
  }
  const frame = () => {
    if (epoch !== poseEpoch || quitting || !widget || widget.isDestroyed()) return;
    const liveArea = poseArea(target);
    // Keep the composed child unchanged while its host minimizes or is unknown.
    if (!liveArea) { poseTimer = null; poseResume = frame; return; }
    const size = dimensions();
    const position = { x: Math.round(liveArea.x + anchor.x * (liveArea.width - size.width)),
      y: Math.round(liveArea.y + anchor.y * (liveArea.height - size.height)) };
    const inset = cornerPeekOffset(settings.peekAtCorners ? dockCorner({ ...position, ...size }, liveArea) : null, size, effectivePeekSettings());
    const goal = { x: position.x + inset.x, y: position.y + inset.y };
    const start = { x: from.x + liveArea.x - area.x, y: from.y + liveArea.y - area.y };
    const progress = Math.min(1, Math.max(0, (Date.now() - started) / 180)), eased = 1 - (1 - progress) ** 3;
    applyVisualPose({ x: start.x + (goal.x - start.x) * eased, y: start.y + (goal.y - start.y) * eased }, 'settle', liveArea);
    if (progress < 1) poseTimer = setTimeout(frame, 16);
    else { poseTimer = null; visualMotion = null; setWidgetPosition(position.x, position.y); broadcast(); }
  };
  frame();
}
function windowModeChanged() {
  rebasePoseDrag();
  if (poseResume && windowMode?.getArea()) {
    const resume = poseResume; poseResume = null; poseTimer = setTimeout(resume, 0);
  }
  syncMirror(); broadcast();
}
function syncMirror() {
  if (appearancePreview || !widget || widget.isDestroyed()) return false;
  const contained = windowMode?.enabled;
  const bounds = { ...(contained ? windowMode.getBounds() : widget.getBounds()), ...dimensions() };
  const area = contained ? windowMode.getArea() : screen.getDisplayMatching(bounds).workArea;
  if (!area) return false;
  const mirror = mirrorForBounds(bounds, area, settings);
  if (settings.mirror === mirror) return false;
  settings.mirror = mirror;
  return true;
}
function windowModeState() {
  return windowMode?.getState() || { supported: ['win32', 'darwin'].includes(process.platform), enabled: settings.stayInCodexWindow,
    visible: false, reason: settings.stayInCodexWindow ? 'unknown' : 'disabled' };
}
function syncWindowMode() {
  if (!windowMode) {
    const { CodexWindowMode } = require('./window-mode.cjs');
    windowMode = new CodexWindowMode({ widget, screen, getSize: dimensions, setDesktopBounds, onStatus: windowModeChanged, onRecreate: rebuildWidget,
      // A cross-process WS_CHILD can leave Chromium's caret visible while the
      // Codex host keeps the real keyboard focus. Follow with a contained
      // top-level widget so Windows routes input to its own renderer.
      allowNativeChild: false });
    if (widgetManuallyHidden) windowMode.hide();
  }
  let position = settings.position;
  const detaching = windowMode.enabled && !settings.stayInCodexWindow;
  if (detaching) {
    // The host can be on a different display. An asynchronous detach must
    // restore the desktop size and position, never the host's work area.
    const { area, bounds } = savedDesktopBounds(settings);
    desktopArea = area;
    position = { x: bounds.x, y: bounds.y };
  }
  windowMode.configure(settings.stayInCodexWindow, { position, alwaysOnTop: settings.alwaysOnTop });
  return detaching;
}
function setWidgetPosition(x, y, area) {
  // Position-only native updates can accumulate size rounding at fractional DPI.
  // Always use the preferred DIP size, never a previously rounded window size.
  if (windowMode?.moveTo(x, y)) {
    if (syncMirror()) broadcast();
    return;
  }
  const previous = dimensions();
  // On release keep the display selected by the last pointer move. A
  // larger rectangle from the previous screen can overlap both displays.
  const target = drag?.moved ? screen.getDisplayNearestPoint?.(drag.lastCursor)?.workArea : desktopArea;
  desktopArea = area || target || screen.getDisplayMatching({ x, y, ...previous }).workArea;
  const size = dimensions();
  setDesktopBounds({ x, y, ...size });
  if (syncMirror() || size.width !== previous.width || size.height !== previous.height) broadcast();
}
function applyWindowSettings() {
  if (linux && linuxWindow?.win !== widget) linuxWindow = linux.linuxSurface(widget);
  (linuxWindow || widget).setOpacity(effectiveAppearanceSettings().opacity);
  if (linuxWindow) linuxWindow.setClickThrough(settings.clickThrough);
  else widget.setIgnoreMouseEvents(settings.clickThrough, { forward: true });
  const detaching = syncWindowMode();
  if (windowMode?.enabled) windowMode.refreshSize();
  else if (!detaching) {
    const old = widget.getBounds();
    desktopArea = screen.getDisplayMatching(old).workArea;
    const size = dimensions();
    const p = constrainPosition({ ...old, ...size }, desktopArea);
    setDesktopBounds({ ...p, ...size });
  }
  syncMirror();
  syncDesktopFollow();
  updateTray();
}
function readyWatcherRecord() {
  try {
    const record = JSON.parse(fs.readFileSync(path.join(dataDir,'watcher.json'),'utf8'));
    if (!Number.isInteger(record.pid) || record.pid <= 0 || record.version !== app.getVersion() ||
        typeof record.executable !== 'string' || path.resolve(record.executable).toLowerCase() !== path.resolve(process.execPath).toLowerCase() ||
        typeof record.loginStartupEnabled !== 'boolean') return null;
    process.kill(record.pid,0);
    return record;
  } catch { return null; }
}
function dispatchDesktopWatcher(extraArgs = []) {
  return launchThroughExplorer({ executable:process.execPath, args:[...buildLaunchArgs({packaged:app.isPackaged,appRoot:root,flag:'--watch-codex'}),'--maid-home='+dataDir,...extraArgs], cwd:path.dirname(process.execPath) });
}
async function ensureDesktopWatcher(generation) {
  // A detached child can still belong to Codex's Windows Job. Ask the existing
  // Explorer desktop to own this process so closing Codex cannot kill it.
  await dispatchDesktopWatcher();
  const deadline = Date.now()+6000;
  while (!quitting && settings.followCodex && generation === followLaunchGeneration) {
    const record = readyWatcherRecord();
    if (record) return record;
    if (Date.now() >= deadline) throw new Error('watcher-not-ready');
    await new Promise(resolve => setTimeout(resolve,150));
  }
}
async function disableDesktopWatcher(generation) {
  const requestId = crypto.randomUUID();
  await dispatchDesktopWatcher(['--follow-request='+requestId]);
  const deadline = Date.now()+6000;
  while (!quitting && !settings.followCodex && generation === followLaunchGeneration) {
    let record;
    try { record = JSON.parse(fs.readFileSync(path.join(dataDir,'follow-startup.json'),'utf8')); } catch {}
    if (record?.requestId === requestId && record.version === app.getVersion() &&
        typeof record.executable === 'string' && path.resolve(record.executable).toLowerCase() === path.resolve(process.execPath).toLowerCase()) {
      if (record.loginStartupEnabled !== false || record.loginStartupError) throw new Error('startup-removal-failed');
      return;
    }
    if (Date.now() >= deadline) throw new Error('startup-removal-not-confirmed');
    await new Promise(resolve => setTimeout(resolve,150));
  }
}
function syncDesktopFollow() {
  if (!followSupported || followRegistered === settings.followCodex) return;
  const generation = ++followLaunchGeneration;
  try {
    // The Explorer-owned helper registers the real Windows startup entry.
    // Writes from a Codex/MSIX child can land in a private registry view.
    followError = ''; followRegistered = settings.followCodex;
    if (settings.followCodex) {
      void ensureDesktopWatcher(generation).then(record => {
        if (!record || quitting || !settings.followCodex || generation !== followLaunchGeneration) return;
        followError = record.loginStartupEnabled ? '' : 'Windows 登录启动项未启用，请在系统启动应用中开启 CodexMaidFollow。';
        broadcast();
      }).catch(() => {
        if (quitting || !settings.followCodex || generation !== followLaunchGeneration) return;
        followError = '后台启动助手未能就绪，请重新开启跟随开关；需保持 Windows 资源管理器运行。';
        followRegistered = null; broadcast();
      });
      desktopMonitor?.stop();
      desktopMonitor = new CodexDesktopMonitor({ query: () => readDesktopObservation({ dataDir, executable: process.execPath, version: app.getVersion() }),
        onMissing: () => { if (settings.followCodex && !quitting) app.quit(); } });
      desktopMonitor.start();
    } else {
      desktopMonitor?.stop(); desktopMonitor = null;
      // Dispatch even if the old helper is gone so disabling follow also
      // removes its real login entry outside the MSIX registry view.
      void disableDesktopWatcher(generation).catch(() => {
        if (quitting || settings.followCodex || generation !== followLaunchGeneration) return;
        followError = '未能移除 Windows 登录启动项，请重新开启再关闭跟随开关。';
        followRegistered = null; broadcast();
      });
    }
  } catch {
    followRegistered = null;
    followError = '未能保存自动跟随设置，请检查 Windows 启动项权限后重试。';
  }
}
function updateSettings(patch) {
  let appearanceOrigin = clearPreviews(false, false);
  cancelPose(true);
  if (drag?.poseMode) drag = null;
  // File paths and window positions are only set by trusted native actions.
  const { characterPath, activeCharacterId, position, desktopMirror, ...safe } = patch || {};
  const previous = settings, previousRevision = settingsRevision;
  const next = sanitize({ ...settings, ...safe });
  const bubbleChanged = next.bubbleScale !== previous.bubbleScale;
  if (previous.stayInCodexWindow && !next.stayInCodexWindow) next.mirror = previous.desktopMirror ?? previous.mirror;
  if (bubbleChanged) {
    // A keyboard step or settings IPC can commit without any preview.
    appearanceOrigin ??= captureAppearanceOrigin();
    appearanceOrigin.bubbleResize = true;
  }
  settings = linux ? linux.standalone(next) : next;
  if (appearanceOrigin && !appearanceOrigin.contained && (bubbleChanged || Object.hasOwn(safe, 'scale'))) {
    const bounds = appearanceBounds(appearanceOrigin);
    settings.position = { x: bounds.x, y: bounds.y };
    settings.mirror = mirrorForBounds(bounds, screen.getDisplayMatching(bounds).workArea, settings);
  } else if (bubbleChanged && appearanceOrigin.contained) {
    // An unset desktop position originally meant the primary bottom right.
    // The wider bubble can straddle the midpoint, so the rectangle alone
    // cannot tell which side the companion occupied before following.
    const { area, bounds } = savedDesktopBounds(previous);
    const mirror = previous.desktopMirror ?? mirrorForBounds(bounds, area, previous);
    const restored = appearanceBounds({ bounds, corner: dockCorner(bounds, area, mirror), mirror, bubbleResize: true });
    settings.position = { x: restored.x, y: restored.y };
  }
  settingsRevision++;
  try { save(); }
  catch (error) {
    settings = previous; settingsRevision = previousRevision;
    if (appearanceOrigin) applyAppearanceGeometry(appearanceOrigin);
    broadcast(); throw error;
  }
  i18n.setLocale(settings.language);
  if (appearanceOrigin) applyAppearanceGeometry(appearanceOrigin);
  applyWindowSettings(); schedule(); resetForecastSource?.setEnabled(!settings.bubbleHiddenPages?.includes('resetForecast')); ipPuritySource?.setEnabled(!settings.bubbleHiddenPages?.includes('ipPurity')); broadcast();
  return state();
}
// Session-only opt-in. A renderer, settings file or local control action cannot enable it.
function setTaskProgress(enabled) {
  if (demoMode || quitting || enabled === !!taskProgress) return;
  if (enabled) {
    taskProgress = require('./task-progress.cjs').attach({
      chat: () => chatService, shortcut: globalShortcut, disable: () => setTaskProgress(false),
      hostGeneration: () => windowMode?.enabled ? windowMode.bindingRevision : null,
      widget: () => !quitting && settings.showBubble && !widgetManuallyHidden &&
        widget && !widget.isDestroyed() && widget.isVisible() && !widget.isMinimized() &&
        (!windowMode?.enabled || windowMode.getState().visible) ? widget : null,
    });
  } else {
    taskProgress.close(); taskProgress = null;
  }
  updateTray();
}
function updateTray() {
  i18n.register?.({'桌宠聊天':'Companion chat'});
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.setTitle(t('Codex 女仆 · 设置'));
  const progressItems = () => demoMode ? [] : [{
    label: t(!taskProgress ? '本次显示桌宠聊天进度' : taskProgress.registered
      ? '桌宠聊天进度 · Ctrl+Alt+J 关闭' : '桌宠聊天进度（快捷键被占用）'),
    type: 'checkbox', checked: !!taskProgress, click: item => setTaskProgress(item.checked),
  }];
  if (linux && settingsWindow && !settingsWindow.isDestroyed()) {
    // GNOME may have no tray host. The settings menu and a second launch
    // remain usable even if all global shortcuts belong to other apps.
    settingsWindow.setMenu(Menu.buildFromTemplate([{ label: 'Codex Maid Widget', submenu: [
      { label: t('显示女仆 · Ctrl+Alt+M'), click: show },
      ...progressItems(),
      { label: t('重置位置'), click: resetPosition },
      { type: 'separator' },
      { label: t('退出'), accelerator: 'Ctrl+Q', click: () => app.quit() },
    ] }]));
  }
  if (!tray) return;
  tray.setToolTip(t('Codex 女仆 · 额度与陪伴'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('显示女仆 · Ctrl+Alt+M'), click: show },
    ...progressItems(),
    { label: t('刷新额度'), click: () => refresh() },
    { label: t('桌宠聊天'), click: openChatManager },
    { label: t('切换形象'), submenu: characterMenuItems() },
    { label: t('设置'), click: openSettings },
    { type: 'separator' },
    { label: t('鼠标穿透 · Ctrl+Alt+Shift+M'), type: 'checkbox', checked: settings.clickThrough, click: i => updateSettings({ clickThrough: i.checked }) },
    { label: t('始终置顶'), type: 'checkbox', checked: settings.alwaysOnTop, click: i => updateSettings({ alwaysOnTop: i.checked }) },
    ...(linux ? [] : [{ label: t('仅在 Codex 窗口内显示'), type: 'checkbox', checked: settings.stayInCodexWindow, click: i => updateSettings({ stayInCodexWindow: i.checked }) }]),
    { label: t('重置位置'), click: resetPosition },
    { label: t('隐藏挂件'), click: hide },
    { type: 'separator' },
    { label: t('退出'), click: () => app.quit() },
  ]));
}
function characterMenuItems() {
  const activeId = state().activeCharacterId;
  return [
    ...library.list().map(item => ({ label: i18n.characterName(item).replace(/&/g,'&&'), type: 'radio', checked: item.id === activeId, enabled: item.available, click: () => selectCharacter(item.id) })),
    { type: 'separator' },
    { label: t('管理形象…'), click: openSettings },
  ];
}
function selectCharacter(id) {
  const item = library.get(id);
  if (!item || !item.available) throw new Error(t('该形象不存在或图片已损坏，请重新导入。'));
  settings.activeCharacterId = item.id;
  settings.characterPath = '';
  save(); updateTray(); broadcast();
  return state();
}
async function validateBrowserImage(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error(t('请选择本地图片。'));
  const info = fs.statSync(file);
  if (!info.isFile() || info.size > 15 * 1024 * 1024) throw new Error(t('请选择小于 15 MB 的图片。'));
  // Windows nativeImage decodes PNG/JPEG but not GIF/WebP; validate those in Chromium.
  if (!/\.(gif|webp)$/i.test(file)) return;
  const url = require('node:url').pathToFileURL(file).href;
  const decoded = await widget.webContents.executeJavaScript(`new Promise(resolve => {
    const img = new Image(); let finished = false;
    const done = value => { if(finished)return;finished=true;clearTimeout(timer);img.onload=null;img.onerror=null;img.src='';resolve(value); };
    const timer = setTimeout(()=>done(null),5000);
    img.onload = () => done({width:img.naturalWidth,height:img.naturalHeight});
    img.onerror = () => done(null);
    img.src = ${JSON.stringify(url)};
  })`);
  if (!decoded?.width || !decoded?.height) throw new Error(t('无法读取这张图片，请重新导出后导入。'));
  if (decoded.width > 16384 || decoded.height > 16384 || decoded.width * decoded.height > 64000000) throw new Error(t('图片尺寸过大，请先缩小图片后导入。'));
}
async function importCharacterFiles(paths) {
  const result = {imported:[],existing:[],errors:[]};
  for (const file of paths) {
    try {
      await validateBrowserImage(file);
      const next = library.importFiles([file]);
      for (const key of Object.keys(result)) result[key].push(...next[key]);
    } catch(error) {
      result.errors.push({name:typeof file==='string'?path.basename(file):t('图片'),message:error.code==='ENOENT'?t('图片不存在或已移动。'):error.message});
    }
  }
  return result;
}
function show() { widgetManuallyHidden = false; if (windowMode) windowMode.show(); else { widget.show(); widget.moveTop(); } broadcast(); }
function hide() { widgetManuallyHidden = true; if (windowMode) windowMode.hide(); else widget.hide(); broadcast(); }
function resetPosition() {
  cancelPose(true); drag = null;
  if (windowMode?.enabled) {
    const area = windowMode.getArea(), size = dimensions();
    if (area) windowMode.moveTo(area.x + area.width - size.width, area.y + area.height - size.height);
    settings.mirror = false; save(); show(); return;
  }
  const { area, bounds } = savedDesktopBounds({ ...effectiveAppearanceSettings(), position: null });
  desktopArea = area;
  settings.mirror = false;
  setDesktopBounds(bounds);
  saveDraggedPosition({ x: bounds.x, y: bounds.y, mirror: false }, area);
  show();
}
async function refresh() {
  if (refreshing) return refreshing;
  const generation = refreshGeneration;
  const task = (async () => {
    broadcast();
    try {
      const next = demoMode ? require('./demo.cjs')() : await source.read();
      if (generation !== refreshGeneration || next.invalidated || quitting) return snapshot;
      if (!demoMode && accountRegistry && next.status === 'live' && !next.error && source.accountIdentity) {
        // A fresh quota response may already contain the next window; deliver
        // the previous recorded deadline before replacing that observation.
        const deadlinesPersisted = accountAlarm?.check() !== false;
        try {
          if (deadlinesPersisted) {
            const presentation = source.accountPresentation;
            accountRegistry.observe({ key: source.accountIdentity, planType: next.account?.planType, buckets: next.buckets,
              presentation: presentation?.key === source.accountIdentity && Number.isSafeInteger(presentation.generation) && presentation.generation === next.generation
                ? presentation : null });
            accountStorageError = false;
          } else accountStorageError = true;
        } catch { accountStorageError = true; }
        accountAlarm?.check();
      }
      snapshot = next.error && !next.clearPrevious && !next.accountChanged && !next.buckets?.length && snapshot.buckets?.length
        ? { ...next, buckets: snapshot.buckets, updatedAt: snapshot.updatedAt, stale: true }
        : next;
      if (next.accountChanged) taskProgress?.clear();
      chatService?.notifyQuotaChange?.();
    }
    catch { if (generation !== refreshGeneration || quitting) return snapshot; snapshot = { ...snapshot, status: 'offline', account:null, buckets:[], stale:false, error: '暂时无法读取 Codex，请稍后刷新。' }; }
    broadcast();
    return snapshot;
  })().finally(() => { if (refreshing === task) refreshing = null; });
  refreshing = task;
  return task;
}
function authChanged() {
  taskProgress?.clear();
  refreshGeneration++; source?.invalidate(); refreshing = null;
  // Device token totals survive account switches; only account-specific data is cleared.
  snapshot = { ...snapshot, account:null, buckets:[], stale:false, status:'connecting', accountChanged:true, error:null };
  broadcast(); clearTimeout(authRefreshTimer);
  authRefreshTimer = setTimeout(() => { if (!quitting) refresh(); }, 500);
}
function schedule() { clearInterval(timer); timer = setInterval(() => refresh(), settings.refreshSeconds * 1000); }
function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) { settingsWindow.show(); settingsWindow.focus(); return; }
  const created = new BrowserWindow({ width: 550, height: 760, minWidth: 470, minHeight: 520,
    icon: windowIcon,
    title: t('Codex 女仆 · 设置'), backgroundColor: '#f5faf8', autoHideMenuBar: !linux,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  settingsWindow = created;
  secureWindow(created);
  if (linux) updateTray();
  const release = () => {
    if (settingsWindow !== created) return;
    settingsWindow = null;
    clearPreviews();
  };
  created.once('closed', release);
  created.webContents.once('destroyed', release);
  created.loadFile(path.join(__dirname, 'settings.html'));
}
function companionChat() {
  i18n.register(require('./i18n-chat.js'));
  if (!chatService) {
    chatService = new (require('./chat-service.cjs').ChatService)({
      dataDir, autoConnect: true, getSettings: () => settings, updateSettings: patch => updateSettings(patch),
      getTaskProgress: () => taskProgress,
    });
    chatService.on('state', value => {
      taskProgress?.sync();
      for (const win of [widget, chatWindow]) if (win && !win.isDestroyed()) win.webContents.send('chat-state', value);
    });
  }
  return chatService;
}
function openChatManager() {
  i18n.register(require('./i18n-chat.js'));
  if (chatWindow && !chatWindow.isDestroyed()) { chatWindow.show(); chatWindow.focus(); return; }
  const created = new BrowserWindow({ width: 1040, height: 860, minWidth: 640, minHeight: 520, icon: windowIcon,
    title: t('聊天管理'), backgroundColor: '#f5faf8', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  chatWindow = created; secureWindow(created);
  created.on('close', event => { if (!quitting) { event.preventDefault(); created.hide(); } });
  created.once('closed', () => { if (chatWindow === created) chatWindow = null; });
  created.loadFile(path.join(__dirname, 'chat-page.html'));
}
function rebuildWidget() {
  if (quitting) return;
  cancelPose(true); drag = null;
  if (widget && !widget.isDestroyed()) widget.destroy();
}
async function createWidget() {
  const { area, bounds } = savedDesktopBounds(settings);
  desktopArea = area;
  const created = new BrowserWindow({ ...dimensions(), frame: false, transparent: true, resizable: false,
    icon: windowIcon, hasShadow: false, skipTaskbar: true, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  widget = created;
  secureWindow(created);
  created.on('close', event => { if (!quitting) { event.preventDefault(); hide(); } });
  created.on('closed', () => {
    if (quitting || widget !== created) return;
    cancelPose(true);
    // Windows destroys a native child when its host closes. Recreate only our
    // surface; quota source, tray, helper, settings and MCP endpoint stay alive.
    windowMode?.close(); windowMode = null; drag = null;
    void createWidget().catch(() => { if (!quitting) app.quit(); });
  });
  setWidgetPosition(bounds.x, bounds.y, area); applyWindowSettings(); save();
  try { await created.loadFile(path.join(__dirname, 'index.html')); }
  catch (error) { if (!created.isDestroyed() || quitting) throw error; }
  if (widget === created && !created.isDestroyed()) {
    if (widgetManuallyHidden) hide(); else show();
    broadcast();
  }
  return created;
}
function secureWindow(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
}
function action(name) {
  switch (name) {
    case 'show': show(); break;
    case 'hide': hide(); break;
    case 'refresh': return refresh();
    case 'bounce': widget.webContents.send('bounce'); break;
    case 'settings': openSettings(); break;
    default: throw new Error(t('未知操作'));
  }
}
let conversationServices;
function passiveConversationServices() {
  if (!conversationServices) {
    const { ConversationReader } = require('./conversation-reader.cjs');
    const { ConversationStatus } = require('./conversation-status.cjs');
    const { ActiveConversationDetector } = require('./active-conversation.cjs');
    const { ConversationTarget } = require('./conversation-target.cjs');
    const { ProjectLabels } = require('./project-labels.cjs');
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const reader = new ConversationReader({
      codexHome,
      selectionFile: path.join(dataDir, 'conversation-selection.json'),
    });
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const logRoots = process.platform === 'darwin' ? [path.join(os.homedir(), 'Library', 'Logs', 'com.openai.codex')]
      : [path.join(local, 'Codex', 'Logs'), path.join(local, 'Packages', 'OpenAI.Codex_2p2nqsd0c76g0', 'LocalCache', 'Local', 'Codex', 'Logs')];
    let fallbackInventory, fallbackObservedAt = 0;
    const detector = linux ? { resolve: async () => ({ status: 'unavailable' }) }
      : new ActiveConversationDetector({ logRoots, getProcesses: async () => {
      let inventory = readDesktopObservation({ dataDir, executable: process.execPath, version: app.getVersion() });
      if (!inventory.known) {
        if (!fallbackInventory?.known || Date.now() - fallbackObservedAt < 0 || Date.now() - fallbackObservedAt > 1500) {
          fallbackInventory = await require('./codex-desktop.cjs').queryCodexDesktop({ timeout: 1000 });
          fallbackObservedAt = Date.now();
        }
        inventory = fallbackInventory;
      }
      if (inventory.known && inventory.roots.some(({ pid }) => { try { process.kill(pid, 0); return false; } catch { return true; } })) {
        return { known: false, roots: [] };
      }
      return inventory;
    } });
    const target = new ConversationTarget({ reader, detector, modeFile: path.join(dataDir, 'conversation-mode.json') });
    const projectLabels = new ProjectLabels({ codexHome });
    conversationServices = { reader, target, status: new ConversationStatus({
      resolveSelected: () => target.resolve(), readContext: selection => reader.readContext(selection),
      readCompactions: selection => reader.readCompactions(selection),
      readProject: (cwd, threadId) => projectLabels.read(cwd, threadId),
    }) };
  }
  return conversationServices;
}
function setupIpc() {
  const trusted = event => event.sender === widget?.webContents || event.sender === settingsWindow?.webContents || event.sender === chatWindow?.webContents;
  const handle = (name, callback) => ipcMain.handle(name, (event, ...args) => {
    if (!trusted(event)) throw new Error(t('无效窗口'));
    const localizedError = error => {
      if (error && typeof error.message === 'string') error.message = t(error.message);
      throw error;
    };
    try {
      const result = callback(event, ...args);
      return result && typeof result.then === 'function' ? result.catch(localizedError) : result;
    } catch (error) { return localizedError(error); }
  });
  handle('state', () => state());
  if (!demoMode) handle('task-progress-current', (event, ...args) => {
    if (args.length || event.sender !== widget?.webContents || !event.senderFrame ||
        event.senderFrame !== event.sender.mainFrame || quitting || chatQuitPreparing) return null;
    return taskProgress?.current(event.sender) ?? null;
  });
  handle('widget-input-active', async (event, active, source) => {
    if (event.sender !== widget?.webContents || event.senderFrame !== event.sender.mainFrame ||
        typeof active !== 'boolean' || !['pointer', 'focus', 'blur'].includes(source)) throw new Error(t('无效窗口'));
    const win = widget, mode = windowMode, sequence = ++widgetInputSequence;
    const needsActivation = active && (mode?.nativeChild || mode?.inputDetached);
    const ready = await mode?.setInputActive(active);
    if (!active || !needsActivation) return ready !== false;
    if (!ready || sequence !== widgetInputSequence || quitting || widget !== win || win.isDestroyed()) return false;
    const foregroundAllowed = await mode.canActivateInput();
    if (sequence !== widgetInputSequence || quitting || widget !== win || win.isDestroyed()) return false;
    const point = screen.getCursorScreenPoint(), bounds = win.getBounds();
    const pointerInside = point.x >= bounds.x && point.x < bounds.x + bounds.width && point.y >= bounds.y && point.y < bounds.y + bounds.height;
    const anotherWindowFocused = [settingsWindow, chatWindow].some(other => other && !other.isDestroyed() && other.isFocused?.());
    if (!foregroundAllowed || anotherWindowFocused || (!win.isFocused?.() && !pointerInside)) {
      await mode.setInputActive(false); return false;
    }
    // The embedded production provider owns the child HWND focus. Calling
    // BrowserWindow/WebContents.focus() here can route focus back through the
    // Codex host renderer and select its editor again. The legacy detached
    // fallback still needs the explicit top-level focus.
    if (mode?.nativeChild) return true;
    win.focus(); win.webContents.focus(); return true;
  });
  const chatHandle = (name, callback) => handle(name, (event, ...args) => {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error(t('无效窗口'));
    return callback(event, ...args);
  });
  chatHandle('chat-state', () => companionChat().getState());
  chatHandle('chat-open-manager', () => openChatManager());
  chatHandle('chat-choose-directory', async (_event, input = {}) => {
    const { inputObject, selectProjectDirectory } = require('./chat-service.cjs'); inputObject(input, ['mode']);
    return selectProjectDirectory({ dialog: { showOpenDialog: (win, options) => dialog.showOpenDialog(win, {...options,title:t(options.title)}) },
      window: chatWindow || settingsWindow || widget, mode: input.mode, getService: companionChat,
      defaultParent: () => require('./chat-project.cjs').defaultChatParent() });
  });
  chatHandle('chat-initialize', (_event, input) => companionChat().initialize(input));
  chatHandle('chat-memory', (_event, input) => companionChat().getMemory(input));
  chatHandle('chat-memory-save', (_event, input) => companionChat().saveMemory(input));
  chatHandle('chat-draft', (_event, input) => companionChat().setDraft(input));
  chatHandle('chat-send', (_event, input) => companionChat().send(input));
  chatHandle('chat-models', () => companionChat().listModels());
  chatHandle('chat-configure', (_event, input) => companionChat().configure(input));
  chatHandle('chat-choose-images', () => require('./chat-native-input.cjs').chooseImages({dialog,window:chatWindow || widget,stageImages:input=>companionChat().stageImages(input)}));
  chatHandle('chat-paste-image', () => require('./chat-native-input.cjs').pasteImage({clipboard:require('electron').clipboard,stageImages:input=>companionChat().stageImages(input)}));
  chatHandle('chat-drop-images', (_event, input) => companionChat().dropImages(input));
  chatHandle('chat-steer', (_event, input) => companionChat().steer(input));
  chatHandle('chat-messages', (_event, input) => companionChat().messages(input));
  chatHandle('chat-usage', (_event, input) => companionChat().listUsage(input));
  chatHandle('chat-history-update', (_event, input) => companionChat().updateHistoryMetadata(input));
  chatHandle('chat-history-overview', (_event, input) => companionChat().historyOverview(input));
  chatHandle('chat-history-list', (_event, input) => companionChat().listHistory(input));
  chatHandle('chat-history-read', (_event, input) => companionChat().readHistory(input));
  chatHandle('chat-reference', (_event, input) => companionChat().resolveReference(input));
  chatHandle('chat-memory-history', (_event, input) => companionChat().memoryHistory(input));
  chatHandle('chat-memory-revision', (_event, input) => companionChat().memoryRevision(input));
  chatHandle('chat-memory-restore', (_event, input) => companionChat().restoreMemory(input));
  chatHandle('chat-persona-defaults', (_event, input) => companionChat().restorePersonaDefaults(input));
  chatHandle('chat-maintenance', (_event, input) => companionChat().maintenance(input));
  chatHandle('chat-relocate', (_event, input) => companionChat().relocateProject(input));
  chatHandle('chat-dream-command', (_event, input) => companionChat().dream(input));
  chatHandle('chat-interrupt', () => companionChat().interrupt());
  chatHandle('chat-reconcile', () => companionChat().reconcile());
  chatHandle('chat-dream', () => companionChat().activeDream());
  handle('refresh', () => refresh());
  handle('refresh-reset-forecast', () => resetForecastSource?.refresh());
  handle('refresh-ip-purity', () => ipPuritySource?.refresh());
  handle('open-ip-purity-source', () => require('electron').shell.openExternal('https://ippure.com/'));
  handle('open-reset-source', () => require('electron').shell.openExternal('https://codex-reset.com/'));
  handle('list-conversations', () => passiveConversationServices().target.list());
  handle('select-conversation', async (_event, id) => {
    const services = passiveConversationServices();
    services.status.invalidate();
    const result = await services.target.select(id);
    services.status.invalidate();
    return result;
  });
  handle('inspect-conversation', () => passiveConversationServices().status.read());
  handle('list-accounts', () => accountManagement());
  handle('rename-account', (_event, id, label) => {
    if (demoMode || !accountRegistry) return accountManagement();
    accountRegistry.rename(id, label);
    broadcast(); return accountManagement();
  });
  handle('remove-account', (_event, id) => {
    if (demoMode || !accountRegistry) return accountManagement();
    accountRegistry.remove(id);
    accountAlarm?.check(); broadcast(); return accountManagement();
  });
  handle('settings', (event, patch) => {
    if (event.sender !== settingsWindow?.webContents && event.sender !== widget.webContents) throw new Error(t('无效窗口'));
    return updateSettings(patch);
  });
  handle('preview-appearance', (event, patch) => {
    if (!settingsWindow || settingsWindow.isDestroyed() || event.sender !== settingsWindow.webContents ||
      (!event.senderFrame || event.senderFrame !== settingsWindow.webContents.mainFrame)) throw new Error(t('无效窗口'));
    return previewAppearance(patch);
  });
  handle('preview-corner-peek', (event, patch) => {
    if (!settingsWindow || settingsWindow.isDestroyed() || event.sender !== settingsWindow.webContents ||
      (!event.senderFrame || event.senderFrame !== settingsWindow.webContents.mainFrame)) throw new Error(t('无效窗口'));
    return previewCornerPeek(patch);
  });
  handle('action', (_event, name) => action(name));
  handle('import-characters', async () => {
    const result = await dialog.showOpenDialog(settingsWindow || widget, { title: t('导入形象（可多选，推荐透明 PNG）'), properties: ['openFile','multiSelections'], filters: [{ name: t('图片'), extensions: ['png','webp','jpg','jpeg','gif'] }] });
    if (result.canceled) return { state: state(), importedCount: 0, existingCount: 0, errors: [] };
    const imported = await importCharacterFiles(result.filePaths);
    updateTray(); broadcast();
    return { state: state(), importedCount: imported.imported.length, existingCount: imported.existing.length, errors: imported.errors.map(error => ({ ...error, message: t(error.message) })) };
  });
  handle('select-character', (_event,id) => selectCharacter(id));
  handle('rename-character', (_event,id,name) => { library.rename(id,name); updateTray(); broadcast(); return state(); });
  handle('remove-character', (_event,id) => {
    library.remove(id);
    if (settings.activeCharacterId === id) { settings.activeCharacterId = library.defaultId; save(); }
    updateTray(); broadcast(); return state();
  });
  ipcMain.on('drag-start', event => {
    if (event.sender !== widget.webContents || settings.clickThrough) return;
    if (settings.stayInCodexWindow && !windowMode?.getArea()) return;
    const bounds = windowMode?.enabled ? windowMode.getBounds() : widget.getBounds();
    cancelPose();
    const offset = visualPoseState().offset;
    const visual = { x: bounds.x + offset.x, y: bounds.y + offset.y };
    if (visualMotion) visualMotion.phase = 'hold';
    const cursor = screen.getCursorScreenPoint();
    drag = { cursor, lastCursor: { ...cursor }, area: poseArea(visual), origin: [bounds.x, bounds.y], visualOrigin: visual, visual,
      poseMode: settings.peekAtCorners || !!visualMotion, moved: false };
    if (!linux) widget.setIgnoreMouseEvents(false);
  });
  ipcMain.on('drag-move', event => {
    if (event.sender !== widget.webContents || !drag) return;
    const firstMove = !drag.moved; drag.moved = true;
    const cursor = screen.getCursorScreenPoint();
    if (drag.poseMode) {
      rebasePoseDrag();
      drag.visual = { x: drag.visualOrigin.x + cursor.x - drag.cursor.x, y: drag.visualOrigin.y + cursor.y - drag.cursor.y };
      applyVisualPose(drag.visual, 'drag');
      drag.lastCursor = { ...cursor };
      return;
    }
    drag.lastCursor = cursor;
    setWidgetPosition(drag.origin[0] + cursor.x - drag.cursor.x, drag.origin[1] + cursor.y - drag.cursor.y);
    if (firstMove) broadcast();
  });
  ipcMain.on('drag-end', event => {
    if (event.sender !== widget.webContents || !drag) return;
    rebasePoseDrag();
    const ended = drag;
    drag = null;
    if (ended.poseMode) {
      const area = poseArea(ended.visual);
      if (!area) { cancelPose(true); broadcast(); return; }
      if (!windowMode?.enabled) desktopArea = area;
      const p = snapBounds({ ...ended.visual, ...dimensions() }, area);
      saveDraggedPosition(p, area);
      settleVisualPose(ended.visual, p, area);
      return;
    }
    const bounds = { ...(windowMode?.enabled ? windowMode.getBounds() : widget.getBounds()), ...dimensions() };
    const area = windowMode?.enabled ? windowMode.getArea() :
      (ended.moved && desktopArea) || screen.getDisplayMatching(bounds).workArea;
    if (!area) return;
    if (!windowMode?.enabled) desktopArea = area;
    const p = snapBounds({ ...bounds, ...dimensions() }, area);
    saveDraggedPosition(p, area);
    setWidgetPosition(p.x, p.y); broadcast();
  });
  if (linux) ipcMain.on('linux-shape', (event, rects) => {
    if (event.sender === widget?.webContents && event.senderFrame === widget.webContents.mainFrame) linuxWindow?.shape(rects);
  });
  else ipcMain.on('pointer-region', (event, inside) => {
    if (event.sender !== widget.webContents || settings.clickThrough || drag) return;
    widget.setIgnoreMouseEvents(!inside, { forward: true });
  });
}
async function startControl() {
  const token = crypto.randomBytes(32).toString('hex');
  controlServer = http.createServer(async (req, res) => {
    // A disconnected local client must not let an async body-read rejection
    // escape this request listener or write to a response already destroyed.
    res.on('error', () => {});
    const reply = (status, body) => {
      if (res.destroyed || res.writableEnded) return;
      try { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(body); }
      catch { res.destroy(); }
    };
    try {
    if (req.headers.origin || req.headers.authorization !== `Bearer ${token}`) { reply(403, '{"error":"Forbidden"}'); return; }
    if (req.method === 'GET' && req.url === '/status') {
      const character = state();
      reply(200, JSON.stringify({ ...snapshot, resetForecast: resetForecastSource?.snapshot(), ipPurity: ipPuritySource?.publicStatus(), visible: widget.isVisible(), demo: demoMode, version: app.getVersion(), activeCharacterId: character.activeCharacterId, characterName: character.characterName, characterCount: character.characters.length, followCodex:settings.followCodex, followSupported, followError, stayInCodexWindow:settings.stayInCodexWindow, windowContainment:windowModeState() })); return;
    }
    if (req.method !== 'POST' || req.url !== '/action') { reply(404, '{}'); return; }
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 2048) { reply(413, '{}'); return; } }
    const input = JSON.parse(body); await action(input.action); reply(200, JSON.stringify({ ok: true }));
    } catch { reply(400, '{"error":"Invalid action"}'); }
  });
  await new Promise((resolve, reject) => { controlServer.once('error', reject); controlServer.listen(0, '127.0.0.1', resolve); });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'control.json'), JSON.stringify({ port: controlServer.address().port, token, pid: process.pid }), { mode: 0o600 });
  ownsControl = true;
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    if (!widget) return;
    show();
    if (linux && (settings.clickThrough || argv.includes('--settings'))) openSettings();
  });
  app.whenReady().then(async () => {
    if (linux) require('electron').session.defaultSession.registerPreloadScript({
      type: 'frame', filePath: path.join(__dirname, 'linux-preload.cjs'),
    });
    library = new CharacterLibrary({ dataDir, assetRoot: path.join(root,'assets'), validateImage: file => {
      if (/\.(gif|webp)$/i.test(file)) return; // Decoded by validateBrowserImage before import/migration.
      const decoded = nativeImage.createFromPath(file);
      if (decoded.isEmpty()) throw new Error(t('无法读取这张图片，请选择有效的 PNG、WebP、GIF 或 JPEG。'));
      const size = decoded.getSize();
      if (size.width > 16384 || size.height > 16384 || size.width * size.height > 64000000) throw new Error(t('图片尺寸过大，请先缩小图片后导入。'));
    } });
    if (!library.get(settings.activeCharacterId)?.available) settings.activeCharacterId = library.defaultId;
    // The user explicitly authorized this local read-only profile lookup.
    // Source/demo runs do not read credentials for nickname metadata.
    source = new CodexDataSource({ profileMetadata: app.isPackaged && !demoMode,
      profileFetch: app.isPackaged && !demoMode ? (url, options) => net.fetch(url, options) : undefined });
    if (!demoMode) {
      const { AccountRegistry } = require('./account-registry.cjs');
      const { AccountAlarm } = require('./account-alarm.cjs');
      accountRegistry = new AccountRegistry({ file: path.join(dataDir, 'account-registry.json') });
      accountAlarm = new AccountAlarm({ registry: accountRegistry, enabled: () => settings.accountResetAlerts !== false,
        notify: notifyAccountReset });
    }
    if (!demoMode) stopAuthWatch = watchAuthChanges(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), authChanged);
    resetForecastSource = new (require('./reset-forecast.cjs').ResetForecast)({
      file: path.join(dataDir, 'reset-forecast-cache.json'), version: app.getVersion(), demo: demoMode,
      fetch: (url, options) => net.fetch(url, options), onChange: () => { if (!quitting) broadcast(); } });
    ipPuritySource = new (require('./ip-purity.cjs').IpPurity)({ demo: demoMode,
      reader: new (require('./ip-purity-reader.cjs').IpPurityReader)({ BrowserWindow, session: require('electron').session }),
      onChange: () => { if (!quitting) broadcast(); } });
    ipPuritySource.setEnabled(!settings.bubbleHiddenPages?.includes('ipPurity'));
    setupIpc(); await createWidget();
    if (settings.characterPath && fs.existsSync(settings.characterPath)) {
      try {
        await validateBrowserImage(settings.characterPath);
        const legacy = library.migrateLegacy(settings.characterPath);
        if (legacy) { settings.activeCharacterId = legacy.id; settings.characterPath = ''; save(); }
      } catch {
        // Keep the original path for recovery; an invalid old picture must not block startup.
      }
    }
    // On Windows the ICO path lets Electron request an actual DPI-sized HICON.
    // A composed PNG NativeImage uses its 1x bitmap in this Electron version,
    // which Windows then enlarges and blurs on high-DPI displays.
    try {
      tray = new Tray(process.platform === 'win32' ? path.join(root, 'assets', 'app-icon.ico') : path.join(root, 'assets', 'icons', 'tray-32.png'));
      tray.on('click', show); updateTray();
    } catch (error) {
      if (!linux) throw error;
      tray?.destroy(); tray = null;
    }
    screen.on('display-metrics-changed', refitDesktop);
    screen.on('display-added', refitDesktop);
    screen.on('display-removed', () => resetPosition());
    globalShortcut.register('Control+Alt+M', () => widget.isVisible() ? hide() : show());
    globalShortcut.register('Control+Alt+Q', () => action('bounce'));
    globalShortcut.register('Control+Alt+Shift+M', () => updateSettings({ clickThrough: !settings.clickThrough }));
    await startControl(); show(); schedule(); refresh(); accountAlarm?.start();
    if (linux && process.argv.includes('--settings')) openSettings();
    resetForecastSource.setEnabled(!settings.bubbleHiddenPages?.includes('resetForecast'));
  }).catch(error => { dialog.showErrorBox(t('Codex 女仆启动失败'), t(error.message)); app.quit(); });
}
app.on('window-all-closed', () => {});
app.on('will-quit', () => taskProgress?.close());
app.on('before-quit', event => {
  if (quitting) {
    if (quotaQuitPending) event.preventDefault();
    return;
  }
  if (chatService?.hasPendingDrafts()) {
    const response = dialog.showMessageBoxSync(chatWindow && !chatWindow.isDestroyed() ? chatWindow : widget, {
      type: 'warning', message: t('有未发送的消息或未保存的编辑。'),
      detail: t('退出会放弃这些运行中草稿；已保存的项目和记忆不受影响。'),
      buttons: [t('返回处理'), t('复制并返回'), t('放弃草稿并退出')], defaultId: 0, cancelId: 0 });
    if (response !== 2) { event.preventDefault(); if (response === 1) require('electron').clipboard.writeText(chatService.copyPendingDrafts()); openChatManager(); return; }
    chatService.discardDrafts();
  }
  if (chatService && !chatQuitPrepared) {
    event.preventDefault();
    if (chatQuitPreparing) return;
    chatQuitPreparing = true;
    const showUnconfirmed = () => {
      dialog.showErrorBox(t('聊天退出核对未完成'), t('上次请求状态尚未确认，已保留定位，下次启动后可继续核对。'));
    };
    Promise.resolve().then(() => chatService.prepareClose()).then(result => {
      if (result?.terminalConfirmed === false) showUnconfirmed();
    }, showUnconfirmed).finally(() => {
      chatQuitPrepared = true; chatQuitPreparing = false; app.quit();
    });
    return;
  }
  try { chatService?.close(); } catch {
    event.preventDefault();
    dialog.showErrorBox(t('聊天退出核对未完成'), t('聊天恢复信息保存失败。请检查项目目录的可写权限和可用空间，然后重试退出。'));
    return;
  }
  cancelPose(true);
  accountAlarm?.close();
  quitting = true; ipPuritySource?.close(); resetForecastSource?.close(); clearInterval(timer); clearTimeout(authRefreshTimer); windowMode?.close(); stopAuthWatch?.(); desktopMonitor?.stop(); globalShortcut.unregisterAll();
  const quotaCleanup = source?.close();
  controlServer?.close();
  if (ownsControl) try { fs.unlinkSync(path.join(dataDir, 'control.json')); } catch {}
  if (quotaCleanup) {
    // Keep the app alive while its bounded Windows tree cleanup finishes.
    event.preventDefault();
    quotaQuitPending = true;
    const resumeQuit = () => { quotaQuitPending = false; app.quit(); };
    quotaCleanup.then(resumeQuit, resumeQuit);
  }
});
