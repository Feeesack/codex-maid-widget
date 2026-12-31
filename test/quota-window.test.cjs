'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

for (const folder of ['', 'macos']) {
  const title = folder || 'Windows and Linux';
  const model = require(path.join(__dirname, '..', folder, 'src/quota-window.js'));
  const observed = 2_000_000_000;
  const window = (minutes, amount, delay) => ({
    windowDurationMins:minutes, remainingPercent:amount, resetsAt: delay === null ? null : observed + delay,
  });

  test(title + ': displayed quota never rounds to a false endpoint or warning threshold', () => {
    const examples = [[null,'--'], [undefined,'--'], [NaN,'--'], [Infinity,'--'], [101,'--'], ['0','--'],
      [-1,'--'], [0,'0'], [0.03,'<0.1'], [.1,'0.1'], [15.14,'15.1'], [19.999,'<20'], [20,'20'],
      [99.9,'99.9'], [99.97,'>99.9'], [100,'100']];
    for (const [amount, text] of examples) assert.equal(model.formatPercent(amount), text);
    assert.equal(model.formatPercent(model.remaining({usedPercent:99.9})), '0.1');
    assert.equal(model.formatPercent(model.remaining({usedPercent:99.97})), '<0.1');
    assert.equal(model.remaining({usedPercent:100}), 0);
    assert.equal(model.remaining({usedPercent:500}), null);
    for (let i = 1; i < 10000; i++) {
      const amount = i / 100, text = model.formatPercent(amount);
      assert.ok(text !== '0' && text !== '100');
      assert.equal(model.period(window(300, amount, 1), observed, observed).percent, amount);
    }
  });

  test(title + ': reset plausibility belongs to its period and observation time', () => {
    for (const minutes of [45, 300, 10080, 43200]) {
      const span = minutes * 60;
      for (const seconds of [-span, 0, 1, span + 60]) {
        assert.equal(model.deadline(observed + seconds, minutes, observed), observed + seconds);
      }
      for (const invalid of [null, true, NaN, Infinity, 0, -1, 10800, 253402300799, observed * 1000,
        String(observed), observed - span - 1, observed + span + 61]) {
        assert.equal(model.deadline(invalid, minutes, observed), null);
      }
    }
    for (const minutes of [0, -1, .25, '300', Infinity, Number.MAX_VALUE, null]) {
      assert.equal(model.deadline(observed + 1, minutes, observed), null);
    }
    const far = window(300, 57, 70 * 86400);
    const seen = model.period(far, observed, far.resetsAt - 30);
    assert.equal(seen.seconds, null, 'a rejected time never starts a timer as the clock advances');
    assert.equal(seen.percent, 57);
    assert.equal(model.period(window(300, 0, 3), observed, observed + 2.01).seconds, 1);
    assert.equal(model.period(window(300, 0, 3), observed, observed + 3).percent, null);
    const cached = model.period(window(10080, 34, 7200), observed, observed, true);
    assert.equal(cached.percent, 34); assert.equal(cached.seconds, null);
  });

  test(title + ': fallback selects a whole window and never relabels distinct periods', () => {
    const secondary = window(10080, 0, 36000);
    for (const primary of [null, {}, window(300, 101, 70 * 86400)]) {
      const {first, second, promoted} = model.pair({primary,secondary}, observed, observed);
      assert.ok(promoted); assert.equal(second, null);
      assert.equal(first.minutes, 10080); assert.equal(first.percent, 0); assert.equal(first.seconds, 36000);
    }
    const timeOnly = model.pair({primary:window(45, null, 600), secondary}, observed, observed);
    assert.equal(timeOnly.first.percent, null); assert.equal(timeOnly.first.seconds, 600);
    assert.equal(timeOnly.second.percent, 0); assert.equal(timeOnly.second.seconds, 36000);
    const expired = model.pair({primary:window(300, 2, -1), secondary}, observed, observed);
    assert.equal(expired.first.seconds, 0); assert.equal(expired.first.percent, null);
    assert.equal(expired.second.percent, 0);
    assert.equal(model.pair(null, observed, observed).first, null);
    assert.equal(model.selectWindow([{primary:window(45, 82, 5), secondary}], 300), null);
    assert.equal(model.selectWindow([{primary:window(45, 82, 5), secondary}], 10080), secondary);
  });

  test(title + ': quota shimmer keeps every color stop readable against a translucent bubble', () => {
    const src = path.join(__dirname, '..', folder, 'src');
    const theme = require(path.join(src, 'character-theme.js'));
    const css = require('node:fs').readFileSync(path.join(src, 'widget.css'), 'utf8');
    const regular = css.match(/\n  \.quota-shimmer \.quota-value\{([^}]+)\}/)[1];
    const warning = css.match(/\.warning \.quota-shimmer \.quota-value\{([^}]+)\}/)[1];
    const rgb = hex => [1,3,5].map(index => parseInt(hex.slice(index,index+2),16));
    const luminance = channels => channels.reduce((sum, value, index) => {
      const s = value / 255;
      const linear = s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
      return sum + linear * [.2126, .7152, .0722][index];
    }, 0);
    const palettes = ['mint-maid', 'lilac-dragon', 'frost-glass-idle'].map(theme.builtinTheme)
      .concat(Array.from({length:360}, (_, hue) => theme.paletteForHue(hue)));
    for (const rule of [regular, warning]) {
      const stops = [...rule.matchAll(/--quota-(base|mid|deep|glow):([^;\n}]+)/g)];
      assert.equal(stops.length, 4);
      for (const [,name,value] of stops) {
        const mix = value.match(/var\((--theme-quota-\w+)\)(?: (\d+)%, black)?/);
        for (const palette of palettes) {
          // Conservative case: a black desktop under the 97% opaque fill.
          const bg = rgb(palette['--theme-fill-end']).map(c => Math.floor(c * .97));
          const fg = mix ? rgb(palette[mix[1]]).map(c => Math.round(c * Number(mix[2] || 100) / 100)) : rgb(value);
          const ratio = (luminance(bg) + .05) / (luminance(fg) + .05);
          assert.ok(ratio >= 4.5, name + ' contrast ' + ratio);
        }
      }
    }
  });
}
