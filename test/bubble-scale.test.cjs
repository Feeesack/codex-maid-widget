'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const paths = ['../src/settings.cjs', '../macos/src/settings.cjs'];

for (const modulePath of paths) {
  const label = modulePath.includes('macos') ? 'macos' : 'windows';
  const settings = require(modulePath);

  test(`${label}: the bubble keeps its own size independent of the companion`, () => {
    assert.equal(settings.DEFAULTS.bubbleScale, 1);
    assert.deepEqual(settings.widgetDimensions(1, 1), { width: 228, height: 288 }, 'the default geometry must not move');
    for (const value of [0.8, 1, 1.2, 1.4]) {
      const size = settings.widgetDimensions(1, value);
      assert.equal(size.height, Math.round(settings.bubbleCanvasHeight(value) * 0.6), 'the surface grows above the bubble');
    }
    assert.equal(settings.widgetDimensions(1, 1.2).height, 317);
    assert.equal(settings.widgetDimensions(1, 1.2).width, 271);
    assert.equal(settings.widgetDimensions(1, 1.4).width, 313);
    assert.equal(settings.widgetDimensions(0.6, 1.4).width, Math.round(522 * 0.6 * 0.6));
    assert.equal(settings.bubbleCanvasWidth(1.2), 451);
    assert.equal(settings.bubbleCanvasHeight(1.2), 529);
  });

  test(`${label}: bubble size is clamped and never discards the rest of the settings`, () => {
    for (const [input, expected] of [[0.5, 0.8], [1.2, 1.2], [2, 1.4], ['1.2', 1], [null, 1], [Infinity, 1]]) {
      const value = settings.sanitize({ bubbleScale: input, scale: 1.25, opacity: 0.8 });
      assert.equal(value.bubbleScale, expected);
      assert.equal(value.scale, 1.25);
      assert.equal(value.opacity, 0.8);
    }
  });

  test(`${label}: corner peeking follows the widened canvas instead of assuming 380`, () => {
    const base = settings.cornerPeekOffset('left', { width: 228, height: 288 }, { peekSidePercent: 100, peekBottomPercent: 50 });
    const wide = settings.cornerPeekOffset('left', { width: 271, height: 288 }, { peekSidePercent: 100, peekBottomPercent: 50, bubbleScale: 1.2 });
    const narrow = settings.cornerPeekOffset('left', { width: 271, height: 288 }, { peekSidePercent: 100, peekBottomPercent: 50 });
    assert.ok(Math.abs(base.x + 28.8) < 0.001);
    assert.ok(Math.abs(wide.x - base.x) < 0.2, 'a wider window is not a bigger companion');
    assert.ok(narrow.x < base.x, 'without the matching setting the window width would deepen the peek');
  });

  test(label + ': desktop limits preserve every already fitting preference and bound each native canvas', () => {
    for (const [width, height] of [[1920,1080],[960,500],[911,464],[501,555],[500,554],[415,660],[308,350],[118,152]]) {
      const area = { x: -width, y: -40, width, height };
      for (let level = 60; level <= 160; level += 5) for (let zoom = 80; zoom <= 140; zoom += 5) {
        const scale = level / 100, bubble = zoom / 100;
        const preferred = settings.widgetDimensions(scale, bubble);
        const canvas = settings.bubbleLayout(scale, bubble, area);
        const size = settings.widgetDimensions(scale, bubble, area);
        assert.ok(size.width <= width && size.height <= height);
        assert.ok(canvas.bubbleScale <= bubble && canvas.bubbleScale >= Math.min(1, bubble));
        if (preferred.width <= width && preferred.height <= height) {
          assert.deepEqual(canvas, settings.bubbleLayout(scale, bubble));
          assert.deepEqual(size, preferred);
        }
        for (const [x, y] of [[-9999,-9999],[9999,9999],[area.x+8,area.y+9]]) {
          const p = settings.snapBounds({ x, y, ...size }, area);
          assert.ok(p.x >= area.x && p.y >= area.y && p.x + size.width <= area.x + width && p.y + size.height <= area.y + height);
        }
      }
    }
    const area = { x: -960, y: -40, width: 960, height: 500 };
    const p = settings.snapBounds({ x: -460, y: 0, width: 501, height: 555 }, area);
    assert.equal(p.y, area.y, 'a stale oversized rectangle cannot undo the top clamp while snapping');
    assert.equal(settings.snapBounds({ x: 0, y: 0, width: 999, height: 555 }, area).x, area.x);
  });
}
