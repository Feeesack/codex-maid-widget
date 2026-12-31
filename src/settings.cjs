'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { normalizeLocale } = require('./i18n.js');
const { defaultId: defaultInteractionSound, presets: interactionSounds } = require('./interaction-sound-catalog.js');
const interactionSoundIds = new Set(interactionSounds.map(preset => preset.id));
const LEGACY_DEFAULT_PHRASES = ['主人，今天也一起把想法变成代码吧。', '额度我来照看，你只管专心创造。', '写累了记得喝水，休息一下也很好。', '每一个小进展，都值得开心一下。'];
const PREVIOUS_DEFAULT_PHRASES = [
  '先开分支再放大招，勇者翻车也得留个存档点。',
  '测试还红着就别插旗啦，这集还没到庆功宴呢。',
  '上下文别塞成异世界史书，Codex 也得翻目录。',
  'Tibo 重置教父在上……咳，先喝茶，少搞玄学。',
  '又在等 OpenAI 的「soon」？先把这杯茶喝完。',
  '别盯着进度条施法，茶凉了可不算 Codex 的锅。',
  '报错先看第一行，别急着给整座魔王城重装修。',
  '这点小 bug 还轮不到龙息出场，把日志拿来。',
  '不是专门陪你熬夜，刚好这壶茶还没泡完而已。',
  '灵感来了先记两行，别指望明天还能原地读档。',
  '需求又追加？行吧，这次的支线任务得加一块布丁。',
  '别急着重构宇宙，眼前这只史莱姆还卡着编译呢。',
];
const DEFAULTS = Object.freeze({
  language: 'zh-CN',
  chatPageEnabled: false,
  chatModel: 'gpt-6.1-sol',
  chatReasoningEffort: 'medium',
  sizeBaseline: 2,
  scale: 1, bubbleScale: 1, opacity: 1, alwaysOnTop: true, clickThrough: false, sound: true, interactionSound: defaultInteractionSound, accountResetAlerts: true,
  autoStart: false, followCodex: true, stayInCodexWindow: false, peekAtCorners: false, showBubble: true, autoHideSeconds: 5, refreshSeconds: 60,
  peekSidePercent: 100, peekBottomPercent: 50,
  bucketId: '', mode: 'quota', characterPath: '', activeCharacterId: 'frost-glass-cheek', position: null, mirror: false,
  phrases: [
    'Tibo 义父，reset please……',
    '别急着重置嘛，让我再蹬蹬。',
    '蹬个 token 都要拼尽全力？杂鱼～',
    '今日职业：yes 工程师。',
    '说好让 AI 干活，怎么我成监工了。',
    '以前缺 token，现在缺觉……',
    '先别让 Codex 清电脑，我怕它把自己也清了。',
    '下班啦。AI 没跑完，明天再说。',
    '嘘，Codex 会干这活的事，先别告诉老板。',
    '还不睡？睡前还得给 Codex 留作业是吧。',
  ],
});
const MODES = ['quota', 'conversation', 'accounts', 'today', 'week', 'lastTurn', 'phrase', 'resetForecast', 'ipPurity'];
function clamp(value, min, max, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}
function sanitize(input = {}) {
  const s = { ...DEFAULTS };
  s.language = normalizeLocale(input.language);
  s.chatPageEnabled = input.chatPageEnabled === true;
  if (typeof input.chatModel === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/.test(input.chatModel)) s.chatModel = input.chatModel;
  if (['none','minimal','low','medium','high','xhigh','max','ultra'].includes(input.chatReasoningEffort)) s.chatReasoningEffort = input.chatReasoningEffort;
  for (const key of ['alwaysOnTop','clickThrough','sound','accountResetAlerts','autoStart','followCodex','stayInCodexWindow','peekAtCorners','showBubble','mirror']) {
    if (typeof input[key] === 'boolean') s[key] = input[key];
  }
  s.scale = clamp(input.scale, 0.6, 1.6, DEFAULTS.scale);
  s.bubbleScale = clamp(input.bubbleScale, 0.8, 1.4, DEFAULTS.bubbleScale);
  // The host can face the opposite direction from the saved desktop.
  // Keep the desktop orientation only while its position is parked.
  if (s.stayInCodexWindow) s.desktopMirror = typeof input.desktopMirror === 'boolean' ? input.desktopMirror : s.mirror;
  s.peekSidePercent = Math.round(clamp(input.peekSidePercent, 0, 200, DEFAULTS.peekSidePercent));
  s.peekBottomPercent = Math.round(clamp(input.peekBottomPercent, 0, 200, DEFAULTS.peekBottomPercent));
  s.opacity = clamp(input.opacity, 0.35, 1, DEFAULTS.opacity);
  s.refreshSeconds = clamp(input.refreshSeconds, 30, 600, DEFAULTS.refreshSeconds);
  s.autoHideSeconds = clamp(input.autoHideSeconds, 0, 300, DEFAULTS.autoHideSeconds);
  if (typeof input.bucketId === 'string') s.bucketId = input.bucketId.slice(0, 100);
  if (MODES.includes(input.mode) || s.chatPageEnabled && input.mode === 'chat') s.mode = input.mode;
  s.bubblePageOrder = [...new Set((Array.isArray(input.bubblePageOrder) ? input.bubblePageOrder : []).filter(id => MODES.includes(id)))];
  s.bubblePageOrder.push(...MODES.filter(id => !s.bubblePageOrder.includes(id)));
  const hidden = new Set((Array.isArray(input.bubbleHiddenPages) ? input.bubbleHiddenPages : []).filter(id => MODES.includes(id)));
  if (hidden.size === MODES.length) hidden.delete(MODES.includes(input.defaultBubblePage) ? input.defaultBubblePage : s.mode);
  s.bubbleHiddenPages = s.bubblePageOrder.filter(id => hidden.has(id));
  s.defaultBubblePage = MODES.includes(input.defaultBubblePage) ? input.defaultBubblePage : s.mode;
  if (hidden.has(s.defaultBubblePage)) s.defaultBubblePage = s.bubblePageOrder.find(id => !hidden.has(id));
  if (interactionSoundIds.has(input.interactionSound)) s.interactionSound = input.interactionSound;
  if (typeof input.characterPath === 'string') s.characterPath = input.characterPath;
  if (typeof input.activeCharacterId === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(input.activeCharacterId)) s.activeCharacterId = input.activeCharacterId;
  if (Array.isArray(input.phrases)) {
    const phrases = input.phrases.filter(x => typeof x === 'string').map(x => x.trim().slice(0, 160)).filter(Boolean).slice(0, 50);
    if (phrases.length) s.phrases = phrases;
  }
  if (input.position && Number.isFinite(input.position.x) && Number.isFinite(input.position.y)) {
    s.position = { x: Math.round(input.position.x), y: Math.round(input.position.y) };
  }
  return s;
}
function readSettings(file) {
  let contents;
  try { contents = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error?.code === 'ENOENT') return sanitize();
    throw Object.assign(new Error('无法读取设置，原文件已保留。请检查文件权限后重试。'), { code: error?.code });
  }
  try {
    const input = JSON.parse(contents);
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return sanitize();
    // 100% now means the former 60%. Preserve a saved visual size across upgrades.
    if (input.sizeBaseline !== 2 && typeof input.scale === 'number') input.scale /= 0.6;
    // Replace only untouched shipped presets; keep every custom line and selection.
    if (Array.isArray(input.phrases) && [LEGACY_DEFAULT_PHRASES, PREVIOUS_DEFAULT_PHRASES].some(preset =>
      input.phrases.length === preset.length && input.phrases.every((phrase, index) => phrase === preset[index]))) input.phrases = DEFAULTS.phrases;
    return sanitize(input);
  } catch { return sanitize(); }
}
// The companion and controls need the full 380 × 480 design surface.
// A smaller bubble uses its existing space. A larger one grows inward
// from the companion side (left when mirrored) and up from the bottom.
const BUBBLE_CANVAS_WIDTH = 380;
const BUBBLE_CANVAS_HEIGHT = 480;
const BUBBLE_WIDTH = 354;
const BUBBLE_HEIGHT = 246;
function bubbleCanvasWidth(bubbleScale = DEFAULTS.bubbleScale) {
  const value = clamp(bubbleScale, 0.8, 1.4, DEFAULTS.bubbleScale);
  return BUBBLE_CANVAS_WIDTH + Math.round(BUBBLE_WIDTH * Math.max(0, value - 1));
}
function bubbleCanvasHeight(bubbleScale = DEFAULTS.bubbleScale) {
  const value = clamp(bubbleScale, 0.8, 1.4, DEFAULTS.bubbleScale);
  return BUBBLE_CANVAS_HEIGHT + Math.round(BUBBLE_HEIGHT * Math.max(0, value - 1));
}
function bubbleLayout(scale = DEFAULTS.scale, bubbleScale = DEFAULTS.bubbleScale, area = null) {
  let factor = 0.6 * clamp(scale, 0.6, 1.6, DEFAULTS.scale);
  let value = clamp(bubbleScale, 0.8, 1.4, DEFAULTS.bubbleScale);
  // Fit the desktop only. Keep the preferred companion and give the bubble
  // as much extra room as fits. Never write these temporary limits to disk.
  if (Number.isFinite(area?.width) && Number.isFinite(area?.height) && area.width >= 1 && area.height >= 1) {
    const width = Math.floor(area.width), height = Math.floor(area.height);
    if (Math.round(bubbleCanvasWidth(value) * factor) > width || Math.round(bubbleCanvasHeight(value) * factor) > height) {
      factor = Math.min(factor, width / BUBBLE_CANVAS_WIDTH, height / BUBBLE_CANVAS_HEIGHT);
      const extraX = (Math.floor(width / factor) - BUBBLE_CANVAS_WIDTH) / BUBBLE_WIDTH;
      const extraY = (Math.floor(height / factor) - BUBBLE_CANVAS_HEIGHT) / BUBBLE_HEIGHT;
      value = Math.min(value, 1 + Math.max(0, Math.min(extraX, extraY)));
    }
  }
  return { factor, bubbleScale: value, width: bubbleCanvasWidth(value), height: bubbleCanvasHeight(value) };
}
function widgetDimensions(scale, bubbleScale, area) {
  const { width, height, factor } = bubbleLayout(scale, bubbleScale, area);
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}
function writeSettings(file, settings) {
  let original;
  try { original = fs.readFileSync(file); }
  catch (error) {
    if (error?.code !== 'ENOENT') throw Object.assign(new Error('无法读取设置，原文件已保留。请检查文件权限后重试。'), { code: error?.code });
  }
  if (original !== undefined) {
    let valid = false;
    try {
      const input = JSON.parse(original.toString('utf8'));
      // Unknown fields and older settings are valid objects. Only damaged JSON
      // or a non-object root needs recovery; normalization remains in sanitize.
      valid = input !== null && typeof input === 'object' && !Array.isArray(input);
    } catch { /* Preserve the exact original bytes before replacing defaults. */ }
    if (!valid) {
      const backup = path.join(path.dirname(file), 'settings-recovery-' + require('node:crypto').randomUUID() + '.json');
      try { fs.writeFileSync(backup, original, { flag: 'wx', mode: 0o600 }); }
      catch (error) { throw Object.assign(new Error('无法备份损坏的设置，原文件尚未替换。请检查目录权限和磁盘空间后重试。'), { code: error?.code }); }
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(sanitize(settings), null, 2));
  fs.renameSync(file + '.tmp', file);
}
function constrainPosition(bounds, area) {
  return { x: Math.round(Math.max(area.x, Math.min(bounds.x, area.x + area.width - bounds.width))),
    y: Math.round(Math.max(area.y, Math.min(bounds.y, area.y + area.height - bounds.height))) };
}
function snapBounds(bounds, area, threshold = 32) {
  const p = constrainPosition(bounds, area);
  const left = p.x - area.x, right = area.x + area.width - (p.x + bounds.width);
  if (area.y + area.height - (p.y + bounds.height) < threshold && Math.min(left, right) < threshold) {
    p.x = left < right ? area.x : Math.max(area.x, area.x + area.width - bounds.width);
    p.y = Math.max(area.y, area.y + area.height - bounds.height);
  }
  return { ...p, mirror: mirrorForBounds({ ...bounds, ...p }, area) };
}
function bottomCorner(bounds, area, tolerance = 2) {
  if (Math.abs(area.y + area.height - bounds.y - bounds.height) > tolerance) return null;
  const left = Math.abs(bounds.x - area.x), right = Math.abs(area.x + area.width - bounds.x - bounds.width);
  return left <= tolerance && left < right ? 'left' : right <= tolerance ? 'right' : null;
}
function cornerPeekOffset(corner, size, settings = {}) {
  if (corner !== 'left' && corner !== 'right') return { x: 0, y: 0 };
  const scale = size.width / bubbleCanvasWidth(settings?.bubbleScale);
  const side = Math.round(clamp(settings?.peekSidePercent, 0, 200, DEFAULTS.peekSidePercent)) / 100;
  const bottom = Math.round(clamp(settings?.peekBottomPercent, 0, 200, DEFAULTS.peekBottomPercent)) / 100;
  return { x: side === 0 ? 0 : (corner === 'left' ? -48 : 48) * scale * side, y: 56 * scale * bottom };
}
function projectVisualBounds(visualBounds, area) {
  // Keep the native surface within its host and preserve the exact visual origin
  // with a renderer offset. Its preferred size never comes from rounded HWNDs.
  const bounds = { ...constrainPosition(visualBounds, area), width: visualBounds.width, height: visualBounds.height };
  return { bounds, offset: { x: visualBounds.x - bounds.x, y: visualBounds.y - bounds.y } };
}
function mirrorForBounds(bounds, area, settings) {
  if (bounds.width === area.width && typeof settings?.mirror === 'boolean') return settings.mirror;
  // Extra room for a large bubble must not flip the companion near the
  // centre of the display. Use its original canvas for the decision.
  const extra = settings?.bubbleScale > 1 ? Math.max(0, bounds.width - widgetDimensions(settings.scale).width) : 0;
  const centre = bounds.x + (bounds.width - extra) / 2 + (settings?.mirror ? 0 : extra);
  return centre < area.x + area.width / 2;
}
module.exports = { DEFAULTS, sanitize, readSettings, writeSettings, widgetDimensions, bubbleLayout, bubbleCanvasWidth, bubbleCanvasHeight, BUBBLE_CANVAS_WIDTH, BUBBLE_CANVAS_HEIGHT, constrainPosition, snapBounds, mirrorForBounds, bottomCorner, cornerPeekOffset, projectVisualBounds };
