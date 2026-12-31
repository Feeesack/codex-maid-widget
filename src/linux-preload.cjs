'use strict';
// Isolated world only. No new renderer API or control endpoint is exposed.
const { ipcRenderer } = require('electron');
if (process.isMainFrame && location.protocol === 'file:' && location.pathname.endsWith('/src/index.html')) {
  // Electron's native setOpacity is a no-op on Linux.
  ipcRenderer.on('linux-opacity', (_event, opacity) => {
    if (document.documentElement && Number.isFinite(opacity)) document.documentElement.style.opacity = String(opacity);
  });

  // setShape affects painting as well as input. Keep decorations, the
  // toolbar's expanded hit target and a small margin for CSS shadows.
  window.addEventListener('DOMContentLoaded', () => {
    const parts = [...document.querySelectorAll('.interactive, .thought-dot, .notice, .demo-label, #task-progress')];
    const animated = new Set([...parts, document.getElementById('bubble-motion')]);
    let queued = false, previous = '', transparent = true;
    function measure() {
      queued = false;
      const rects = [];
      // During a transition the final rectangles would clip intermediate
      // frames. Request the full window rectangle until motion settles.
      const moving = transparent && [...animated].some(el => el.getAnimations().some(animation => animation.playState === 'running'));
      for (const el of transparent && !moving ? parts : []) {
        const bounds = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (!bounds.width || !bounds.height || style.visibility === 'hidden') continue;
        if (style.opacity === '0') continue;
        const gap = el.classList.contains('toolbar') ? Math.ceil(18 * innerWidth / 380) :
          el.classList.contains('character') ? Math.ceil(6 * innerWidth / 380) : 3;
        const x = Math.max(0, Math.floor(bounds.left) - gap);
        const y = Math.max(0, Math.floor(bounds.top) - gap);
        const width = Math.min(innerWidth, Math.ceil(bounds.right) + gap) - x;
        const height = Math.min(innerHeight, Math.ceil(bounds.bottom) + gap) - y;
        if (width > 0 && height > 0) rects.push({ x, y, width, height });
      }
      const key = JSON.stringify(rects);
      if (previous !== key) { previous = key; ipcRenderer.send('linux-shape', rects); }
    }
    function schedule() {
      if (!queued) { queued = true; requestAnimationFrame(measure); }
    }
    // Changing an X11 shape generates crossing events. Keep the rectangle
    // stable while hovering a control or dragging, so its hover transition
    // cannot repeatedly change the very region under the pointer.
    document.addEventListener('pointermove', event => {
      const blank = !event.buttons && !event.target.closest('.interactive');
      if (transparent !== blank) { transparent = blank; schedule(); }
    }, true);
    const watch = new MutationObserver(schedule);
    const resize = new ResizeObserver(schedule);
    for (const el of [...animated, document.getElementById('widget'), document.body]) {
      watch.observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
      resize.observe(el);
    }
    for (const event of ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel']) {
      document.addEventListener(event, e => { if (animated.has(e.target)) schedule(); }, true);
    }
    window.addEventListener('resize', schedule);
    schedule();
  }, { once: true });
}
