'use strict';
const path = require('node:path');

function prepareLinux(app, env = process.env) {
  // Native Wayland cannot read or set the global positions used by drag,
  // docking and restore. Under a Wayland desktop, DISPLAY selects XWayland.
  if (env.DISPLAY && !app.commandLine.hasSwitch('ozone-platform')) {
    app.commandLine.appendSwitch('ozone-platform', 'x11');
  }
  // The CLI is spawned with a neutral working directory. Anchor explicit
  // relative paths at launch, leaving bare commands to PATH resolution.
  if (env.CODEX_HOME) env.CODEX_HOME = path.resolve(env.CODEX_HOME);
  if (env.CODEX_MAID_CODEX_PATH?.includes('/')) env.CODEX_MAID_CODEX_PATH = path.resolve(env.CODEX_MAID_CODEX_PATH);
}

function standalone(settings) {
  return { ...settings, followCodex: false, stayInCodexWindow: false };
}

// On X11 an ignored window stops receiving cursor updates, including the
// position returned by screen.getCursorScreenPoint(). A native shape lets
// X11 deliver the next click without polling for cursor re-entry.
function linuxSurface(win) {
  let through = false, opacity = 1, regions = [];
  function rectangle() {
    // On the packaged X11 backend an empty native region can leave the
    // window untargetable. Restore its full rectangle explicitly instead.
    const { width, height } = win.getContentBounds();
    win.setShape([{ x: 0, y: 0, width, height }]);
  }
  function shape(rects) {
    if (win.isDestroyed() || !Array.isArray(rects) || rects.length > 12) return;
    const { width, height } = win.getContentBounds();
    for (const r of rects) {
      if (!r || ![r.x, r.y, r.width, r.height].every(Number.isSafeInteger) ||
          r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0 ||
          r.x + r.width > width || r.y + r.height > height) return;
    }
    regions = rects;
    if (through) return;
    if (rects.length) win.setShape(rects);
    else rectangle();
  }
  function setClickThrough(value) {
    if (through === value) return;
    through = value;
    if (value) rectangle();
    win.setIgnoreMouseEvents(value);
    if (!value) shape(regions);
  }
  function setOpacity(value) {
    opacity = value;
    win.webContents.send('linux-opacity', opacity);
  }
  win.on('resize', () => { if (through || !regions.length) rectangle(); });
  win.webContents.on('did-finish-load', () => setOpacity(opacity));
  return { win, shape, setClickThrough, setOpacity };
}

module.exports = { prepareLinux, standalone, linuxSurface };
