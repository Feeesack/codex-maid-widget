'use strict';
const i18n = window.MaidI18n;
const t = (source, params = {}) => i18n?.t(source, params) ?? source.replace(/\{(\w+)\}/g, (match, key) => Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match);
const locale = () => i18n?.getLocale() || 'zh-CN';
const $ = id => document.getElementById(id);
const mirrorFlip = window.MaidMirrorFlip?.create({ image: $('maid-image') });
let current, mode = 'quota', hideTimer, noticeTimer, phraseIndex = -1, lastTurnTimestamp, initializedTurn = false;
let displayed = null, animationId;
const modes = ['quota','conversation','accounts','today','week','lastTurn','phrase','resetForecast','ipPurity','chat'];
let miniChat, ipPurityView;
let conversationVisible = false, conversationRequest = 0, conversationPending = false;
let conversationSelectionMode = 'auto';
let lastConversationResult = null, lastConversationLoading = false, lastConversationChoices = null;
let modeWriteGeneration = 0, modeWritePending = 0, lastSettingsRevision = -1;
const accountCards = new Map(), accountResetEvents = new Map();
let accountRequest = 0, accountFeedbackTimer;
let accountFeedbackSource = '本机记录推算 · 历史账号需登录确认';
let resetForecastPending = false, resetForecastGeneration = 0;
function clearBounceMotion(keepPressed = false) { for (const id of ['character', 'bubble-motion']) { $(id).classList.remove('bounce', 'account-alarm-bounce'); if (!keepPressed) $(id).classList.remove('interaction-pressed'); } if (!keepPressed) $('widget').classList.remove('drag-interaction'); }
function clearBounce() { interactionHeld = false; interactionSound?.stop(); clearBounceMotion(); }
const themeCache = new Map();
let themeRequest = 0;
function applyTheme(palette, source, characterId) {
  for (const [key, color] of Object.entries(palette)) $('widget').style.setProperty(key, color);
  $('widget').dataset.themeSource = source;
  $('widget').dataset.themeCharacter = characterId;
}
async function matchCharacterTheme(value) {
  const request = ++themeRequest, id = value.activeCharacterId || '', url = value.characterUrl;
  const preset = CharacterTheme.builtinTheme(id);
  if (preset) { applyTheme(preset, 'builtin', id); return; }
  if (themeCache.has(url)) { applyTheme(themeCache.get(url), 'image', id); return; }
  applyTheme(CharacterTheme.builtinTheme('frost-glass-cheek'), 'fallback', id);
  try {
    const image = new Image(); image.decoding = 'async'; image.src = url;
    await image.decode();
    if (request !== themeRequest) return;
    // Sample a small thumbnail once per saved image; transparent pixels and skin
    // are filtered by the palette helper so hair/accessories determine the theme.
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 48;
    const context = canvas.getContext('2d', {willReadFrequently:true});
    context.drawImage(image, 0, 0, 48, 48);
    const palette = CharacterTheme.themeFromPixels(context.getImageData(0, 0, 48, 48).data);
    if (request !== themeRequest) return;
    themeCache.set(url, palette); applyTheme(palette, 'image', id);
  } catch { /* A missing or undecodable image keeps the readable fallback palette. */ }
}
function fitTokenLabels() {
  for (const id of ['today-tokens','week-tokens','last-tokens']) {
    const label = $(id);
    if (label.parentElement.hidden) continue;
    label.style.fontSize = '';
    const available = label.parentElement.clientWidth - 2;
    if (available > 0 && label.scrollWidth > available) label.style.fontSize = `${36 * available / label.scrollWidth}px`;
  }
}
function fitPhraseText() {
  const view = $('phrase-view'), label = $('phrase');
  if (view.hidden || !label.textContent || !view.clientWidth || !view.clientHeight) return;
  const style = getComputedStyle(view), gap = parseFloat(style.rowGap) || 0;
  const fixedHeight = [...view.children].filter(child => child !== label).reduce((height, child) => height + child.offsetHeight, 0);
  const availableHeight = view.clientHeight - fixedHeight - gap * (view.children.length - 1) - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0);
  if (availableHeight <= 0) return;
  const maxHeight = parseFloat(getComputedStyle(label).maxHeight);
  const heightLimit = Number.isFinite(maxHeight) ? Math.min(maxHeight, availableHeight) : availableHeight;
  const fits = size => {
    label.style.fontSize = `${size}px`;
    // A glyph can extend past its rounded natural line box at some display
    // scales. Compare with the space reserved for the whole paragraph instead.
    return label.scrollHeight <= Math.ceil(heightLimit) && label.scrollWidth <= label.clientWidth;
  };
  // Always start at the large reading size, including after a longer line. Use
  // layout measurements so CJK, mixed text and unbroken words share one rule.
  if (fits(24)) return;
  let low = 0, high = 24;
  for (let attempt = 0; attempt < 10; attempt++) {
    const size = (low + high) / 2;
    if (fits(size)) low = size; else high = size;
  }
  label.style.fontSize = `${Math.floor(low * 10) / 10}px`;
}
function canvasScale(layout) {
  const { width = 380, height = 480, factor } = layout || {};
  const scale = factor || innerWidth / width || 1;
  // A fractional-DPI native correction can leave one less CSS pixel at
  // an exact fit. Keep the complete canvas in the measured viewport.
  if (innerWidth > 0 && window.innerHeight > 0 &&
    (Math.round(width * scale) > innerWidth || Math.round(height * scale) > window.innerHeight)) {
    return Math.min(scale, innerWidth / width, window.innerHeight / height);
  }
  return scale;
}
function applyVisualPose(value = current) {
  const scale = canvasScale(value?.bubbleLayout);
  const percentage = (key, fallback) => {
    const amount = value?.settings?.[key];
    return typeof amount === 'number' && Number.isFinite(amount) ? Math.round(Math.max(0, Math.min(200, amount))) / 100 : fallback / 100;
  };
  const side = percentage('peekSidePercent', 100), bottom = percentage('peekBottomPercent', 50);
  const corner = value?.cornerDock?.peeking === true ? value.cornerDock.corner : null;
  const fallback = corner === 'left' || corner === 'right'
    ? { x: side === 0 ? 0 : (corner === 'left' ? -48 : 48) * side, y: 56 * bottom } : { x: 0, y: 0 };
  const pose = value?.visualPose;
  const offset = pose?.offset;
  const x = offset && Number.isFinite(offset.x) ? offset.x / scale : fallback.x;
  const y = offset && Number.isFinite(offset.y) ? offset.y / scale : fallback.y;
  $('widget').style.setProperty('--visual-offset-x', `${x}px`);
  $('widget').style.setProperty('--visual-offset-y', `${y}px`);
  $('widget').classList.toggle('is-moving', pose?.moving === true);
  if (pose?.moving === true) clearBounceMotion(true);
}
function fit() {
  // The main process owns the canvas geometry, including unsaved previews.
  const { bubbleScale = 1, width = 380, height = 480 } = current?.bubbleLayout || {};
  const scale = canvasScale(current?.bubbleLayout);
  const widget = $('widget');
  widget.style.width = width + 'px';
  widget.style.height = height + 'px';
  widget.style.setProperty('--bubble-extra', (width - 380) + 'px');
  widget.style.setProperty('--bubble-extra-y', (height - 480) + 'px');
  widget.style.setProperty('--bubble-scale', String(bubbleScale));
  const textScale = scale * bubbleScale;
  // Keep the status readable when both the companion and its bubble shrink.
  widget.style.setProperty('--task-progress-font', Math.min(34, Math.max(15, 9.5 / textScale)) + 'px');
  widget.classList.toggle('quota-compact', textScale < 0.55);
  widget.classList.toggle('quota-small', textScale < 0.4);
  widget.style.transform = `scale(${scale})`;
  applyVisualPose(); fitTokenLabels(); fitPhraseText();
}
fit(); window.addEventListener('resize', fit);
const phraseResizeObserver = new ResizeObserver(fitPhraseText);
for (const element of [$('phrase-view'), ...$('phrase-view').children].filter(element => element.id !== 'phrase')) phraseResizeObserver.observe(element);
document.fonts.ready.then(fitPhraseText);
document.fonts.addEventListener('loadingdone', fitPhraseText);
let tokenCompact = new Intl.NumberFormat('zh-CN', { notation: 'compact', minimumSignificantDigits: 5, maximumSignificantDigits: 5 });
let tokenInteger = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });
function compact(n) { return typeof n === 'number' && Number.isFinite(n) ? (Math.abs(n) >= (locale() === 'en' ? 1000 : 10000) ? tokenCompact : tokenInteger).format(n) : '--'; }
function renderTokens(id, value) {
  $(id).textContent = compact(value)+' tokens';
  $(id).title = typeof value === 'number' && Number.isFinite(value) ? tokenInteger.format(value)+' tokens' : t('暂未取得用量数据');
}
function windowName(minutes, short = false) {
  if (!minutes) return short ? '—' : t('当前窗口');
  if (minutes === 10080 && !short) return t('周额度');
  if (minutes % 1440 === 0) return short ? minutes / 1440 + 'd' : t('{days}天额度', {days:minutes / 1440});
  if (minutes % 60 === 0) return short ? minutes / 60 + 'h' : t('{hours}小时额度', {hours:minutes / 60});
  return short ? minutes + 'm' : t('{minutes}分钟额度', {minutes});
}
function selectedBucket() {
  const buckets = current?.snapshot?.buckets;
  return Array.isArray(buckets) ? buckets.find(b => b?.id === current.settings.bucketId) || buckets[0] : null;
}
function roll(value, immediate = false) {
  cancelAnimationFrame(animationId);
  const show = n => { displayed = n; $('remaining').textContent = MaidQuotaWindow.formatPercent(n); };
  if (immediate || displayed === null || !Number.isFinite(value) || value === displayed) { show(value); return; }
  const from = displayed, start = performance.now();
  const step = time => {
    const p = Math.max(0, Math.min(1, (time - start) / 650));
    show(p === 1 ? value : from + (value - from) * (1 - Math.pow(1 - p, 3)));
    if (p < 1) animationId = requestAnimationFrame(step);
  };
  animationId = requestAnimationFrame(step);
}
let quotaTarget;
function countdown() {
  if (!current) return;
  const data = current.snapshot || {}, now = Date.now() / 1000;
  const cached = !!data.stale && !data.accountChanged;
  const live = !data.stale && ['live','demo','partial'].includes(data.status);
  const bucket = live || cached ? selectedBucket() : null;
  const observed = Math.floor(Date.parse(data.updatedAt) / 1000);
  const { first, second, promoted } = MaidQuotaWindow.pair(bucket, observed, now, cached);
  const amount = first?.percent ?? null, seconds = first?.seconds ?? null;
  const warning = live && amount !== null && amount < 20;
  const identity = JSON.stringify([data.generation, current.accountManagement?.accounts?.find(a => a.current)?.id,
    bucket?.id, promoted, first?.minutes, first?.reset, data.status, cached, warning]);
  if (quotaTarget?.identity !== identity || quotaTarget.amount !== amount) {
    const immediate = !live || quotaTarget?.identity !== identity || amount === null || amount === 0 || amount === 100;
    roll(amount, immediate);
    const bar = $('primary-bar');
    bar.style.transition = immediate ? 'none' : '';
    bar.style.width = (amount ?? 0) + '%';
    quotaTarget = { identity, amount };
  }
  $('bubble').classList.toggle('warning', warning);
  $('bubble').classList.toggle('disconnected', !live || !first?.known);
  document.querySelector('.headline').classList.toggle('quota-shimmer', live && amount !== null);

  const compact = $('widget').classList.contains('quota-compact');
  const label = windowName(first?.minutes), other = windowName(second?.minutes);
  const suffix = !second ? '' : second.seconds === 0 ? t('待刷新')
    : second.percent === null ? '--' : MaidQuotaWindow.formatPercent(second.percent) + '%';
  $('primary-label').textContent = first?.known ? windowName(first.minutes, compact) : t('暂无数据');
  $('primary-label').title = first?.known ? label : t('暂无数据');
  $('secondary').textContent = second ? windowName(second.minutes, compact) + ' ' + suffix : compact ? '' : t('无第二窗口');
  $('secondary').title = second ? other + ' ' + suffix : t('无第二窗口');
  $('quota-view').setAttribute('aria-label', [$('primary-label').title,
    amount === null ? t('未知') : MaidQuotaWindow.formatPercent(amount) + '%', $('secondary').title].join(' · '));

  const tag = $('reset-tag'), clock = $('countdown');
  const state = cached ? '缓存额度' : !live ? data.status === 'connecting' ? '正在连接' : '已离线'
    : !first?.known ? '暂无数据' : seconds === null ? '时间未知' : seconds ? '重置' : '待刷新';
  tag.textContent = t(state);
  if (seconds === null) {
    clock.textContent = '--:--:--';
    clock.removeAttribute('datetime');
    clock.title = t(state);
    return;
  }
  const pad = n => String(n).padStart(2, '0');
  clock.textContent = [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map(pad).join(':');
  const reset = new Date(first.reset * 1000);
  clock.dateTime = reset.toISOString();
  clock.title = reset.toLocaleString(locale(), {timeZoneName:'short'});
}
function renderPhrase() {
  const list = current?.settings?.phrases || ['Tibo 义父，reset please……'];
  const source = list[Math.max(0, phraseIndex)] || '';
  // A custom phrase remains user content, even if one line matches a stock phrase.
  $('phrase').textContent = i18n?.isDefaultPhrases?.(list) ? t(source) : source;
  fitPhraseText();
}
function nextPhrase() { const list = current?.settings?.phrases || ['Tibo 义父，reset please……']; phraseIndex = (phraseIndex + 1) % list.length; renderPhrase(); }
function resetForecastTime(value) {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString(locale(), {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}) : '--';
}
function resetForecastSignal(data) {
  const signal = data?.signal, at = signal && Date.parse(signal.at);
  return ['live','demo','stale','offline'].includes(data?.status) && Number.isFinite(at) && at <= Date.now() + 5 * 60_000 ? signal : null;
}
function updateResetForecastDeadline(data = current?.resetForecast) {
  const signal = resetForecastSignal(data);
  if (!signal) return;
  const cached = !['live','demo'].includes(data.status), deadline = Date.parse(signal.deadlineAt), observation = signal.deadlineKind === 'observation', reportedDone = signal.pending === 'done';
  const remaining = signal.state === 'expired' ? 0 : Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : null;
  $('reset-deadline').textContent = reportedDone ? t('仍待核实') : remaining === null ? t('时间待公布') : [Math.floor(remaining / 3600), Math.floor(remaining % 3600 / 60), remaining % 60].map(value => String(value).padStart(2,'0')).join(':');
  $('reset-deadline').classList.toggle('deadline-unknown', reportedDone || remaining === null);
  $('reset-deadline-label').textContent = t(cached ? reportedDone ? '缓存消息 · 待联网核实' : '缓存截止 · 待核实' : reportedDone ? 'Tibo 自述 · 待确认' : signal.state === 'expired' ? observation ? '观察窗口已过 · 待确认' : '承诺窗口已过 · 待确认' : remaining === null ? '公告时间 · 待确认' : remaining === 0 ? observation ? '已到观察时间 · 待确认' : '已到公告时间 · 待确认' : observation ? '观察截止 · 待确认' : '公告截止 · 待确认');
  $('reset-announcement').title = [Number.isFinite(deadline) ? t(observation ? '观察窗口：{time}' : '公告窗口：{time}', {time:resetForecastTime(signal.deadlineAt)}) : t('没有可核实的公告截止时间'), typeof signal.deadlineQuote === 'string' ? signal.deadlineQuote.slice(0,500) : ''].filter(Boolean).join('\n');
}
function renderResetForecast(value = current?.resetForecast) {
  resetForecastGeneration++;
  const data = value || {status:'connecting'}, live = ['live','demo'].includes(data.status);
  const probability = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? `${Math.round(value)}%` : '--';
  $('reset-probability-24').textContent = probability(data.probability24h);
  $('reset-probability-48').textContent = probability(data.probability48h);
  const signal = resetForecastSignal(data);
  $('reset-signal').textContent = t(signal ? !live ? '缓存信号 · 待核实' : signal.pending === 'done' ? 'Tibo 表示已重置' : signal.state === 'expired' ? signal.deadlineKind === 'observation' ? '观察窗口已过' : '承诺窗口已过' : signal.pending === 'on_its_way' ? '重置正在路上' : signal.kind === 'promise' ? 'Tibo 承诺重置' : 'Tibo 有重置信号' : live ? '暂无新信号' : '信号待联网核实');
  $('reset-signal').title = signal ? [typeof signal.summary === 'string' ? signal.summary.slice(0, 500) : '', signal.deadlineAt ? t(signal.deadlineKind === 'observation' ? '观察窗口：{time}' : '公告窗口：{time}', {time:resetForecastTime(signal.deadlineAt)}) : '', t('信号不代表额度已重置')].filter(Boolean).join('\n') : '';
  $('reset-announcement').hidden = !signal;
  $('resetForecast-view').classList.toggle('forecast-announcement', !!signal);
  updateResetForecastDeadline(data);
  $('reset-last-confirmed').textContent = t('上次重置：{time}', {time:resetForecastTime(data.lastResetAt)});
  $('reset-confidence').textContent = t('置信度：{level}', {level:t(({low:'低',medium:'中',high:'高'})[data.confidence] || '未知')});
  const time = resetForecastTime(data.updatedAt || data.fetchedAt);
  $('reset-forecast-status').textContent = resetForecastPending ? t('正在刷新…') : t(({live:'{time} 更新',demo:'演示预测 · {time}',stale:'缓存 {time} · 请核实',offline:'离线 · 点击重试',disabled:'预测暂不可用',connecting:'正在连接预测服务…'})[data.status] || '离线 · 点击重试', {time});
  $('reset-forecast-status').title = [data.updatedAt ? t('来源更新：{time}', {time:resetForecastTime(data.updatedAt)}) : '', data.fetchedAt ? t('本机获取：{time}', {time:resetForecastTime(data.fetchedAt)}) : ''].filter(Boolean).join('\n');
  $('resetForecast-view').classList.toggle('forecast-stale', !live);
  $('resetForecast-view').setAttribute('aria-busy', String(resetForecastPending));
  if (mode === 'resetForecast') $('bubble').title = t('第三方预测 · 非到账保证') + '\n' + t('点击气泡刷新预测；使用左右箭头翻页');
}
async function refreshResetForecast() {
  if (resetForecastPending || typeof window.maid.refreshResetForecast !== 'function') return;
  resetForecastPending = true; renderResetForecast();
  const generation = resetForecastGeneration;
  try {
    const result = await window.maid.refreshResetForecast();
    // A state broadcast is authoritative over an older IPC response.
    if (generation === resetForecastGeneration && current) {
      current = {...current, resetForecast:result};
    }
  } catch {
    if (generation === resetForecastGeneration && current) current = {...current, resetForecast:{...current.resetForecast,status:current.resetForecast?.fetchedAt ? 'stale' : 'offline'}};
  } finally { resetForecastPending = false; renderResetForecast(); reveal(); }
}
function visibleBubblePages(settings = current?.settings || {}) {
  const order = [...new Set([...(Array.isArray(settings.bubblePageOrder) ? settings.bubblePageOrder : []),...modes])].filter(id => modes.includes(id));
  const visible = order.filter(id => (id !== 'chat' || settings.chatPageEnabled === true) && !settings.bubbleHiddenPages?.includes(id));
  return visible.length ? visible : ['quota'];
}
function defaultBubblePage(settings = current?.settings || {}) {
  const visible = visibleBubblePages(settings), selected = settings.defaultBubblePage || settings.mode;
  return visible.includes(selected) ? selected : visible[0];
}
function bubblePageName(id) {
  return t(({quota:'额度',conversation:'对话状态',accounts:'账号管理',today:'今日',week:'本周',lastTurn:'用量',phrase:'女仆',resetForecast:'重置预测',ipPurity:'IP 纯度',chat:'桌宠聊天'})[id] || '内容');
}
function updatePageNavigation() {
  const visible = visibleBubblePages(), index = visible.indexOf(mode), disabled = visible.length < 2;
  for (const [id, direction, label] of [['previous-page', -1, '上一页'], ['next-page', 1, '下一页']]) {
    const button = $(id), target = visible[((index < 0 ? 0 : index) + direction + visible.length) % visible.length];
    button.disabled = disabled;
    button.setAttribute('aria-disabled', String(disabled));
    button.title = disabled ? t('{page}（仅一页）', {page:t(label)}) : t('{page}：{target}', {page:t(label), target:bubblePageName(target)});
    button.setAttribute('aria-label', button.title);
  }
}
function navigateBubblePage(direction) {
  const visible = visibleBubblePages();
  if (visible.length < 2) return;
  const index = visible.indexOf(mode);
  setMode(index < 0 ? defaultBubblePage() : visible[(index + direction + visible.length) % visible.length]);
}
function setMode(value, persist = true) {
  conversationRequest++; conversationPending = false;
  mode = visibleBubblePages().includes(value) ? value : defaultBubblePage();
  conversationVisible = mode === 'conversation';
  $('conversation-view').setAttribute('aria-busy', 'false');
  for (const item of modes) { const view = $(item+'-view'); if (view) view.hidden = mode !== item; }
  // Keep the page controller usable in small isolated harnesses that extract
  // this function without the optional chat mount binding.
  if (typeof miniChat !== 'undefined') miniChat?.setVisible(mode === 'chat');
  if (typeof ipPurityView !== 'undefined') ipPurityView?.setVisible(mode === 'ipPurity');
  fitTokenLabels();
  $('bubble-label').textContent = bubblePageName(mode);
  $('bubble').setAttribute('aria-label', t('Codex {page}气泡', {page:$('bubble-label').textContent}));
  updatePageNavigation();
  if (mode === 'phrase') nextPhrase();
  if (conversationVisible) {
    renderConversation(null);
    $('conversation-feedback').textContent = t('点击气泡读取或刷新');
    $('bubble').title = t('点击气泡刷新对话状态；使用左右箭头翻页');
  }
  if (persist) {
    const generation = ++modeWriteGeneration;
    modeWritePending = generation;
    Promise.resolve(window.maid.setSettings({mode})).then(value => {
      if (generation !== modeWriteGeneration) return;
      if (Number.isSafeInteger(value?.settingsRevision)) lastSettingsRevision = Math.max(lastSettingsRevision, value.settingsRevision);
      modeWritePending = 0;
    }).catch(() => { if (generation === modeWriteGeneration) { modeWritePending = 0; notice('页面偏好暂未保存，请重试'); } });
  }
  reveal();
  // Reading is an explicit page-entry action. Restoring a default page or
  // applying an ordinary state update must never start a background query.
  if (conversationVisible && persist) void inspectConversation();
  if (mode === 'accounts') {
    $('bubble').title = t('本机历史账号 · 额度与预计重置时间；点击刷新，使用左右箭头翻页');
    updateAccountTimers();
    if (persist) void refreshAccounts();
  }
  if (mode === 'resetForecast') {
    renderResetForecast();
    if (persist) void refreshResetForecast();
  }
  if (mode === 'chat') { $('bubble').title = t('桌宠聊天'); if (persist) void miniChat?.refresh(); }
  if (mode === 'ipPurity') $('bubble').title = t('向下滚动查看IP纯度详情；使用左右箭头翻页');
}
function renderConversation(result, loading = false) {
  lastConversationResult = result; lastConversationLoading = loading;
  if (result?.selectionMode === 'auto' || result?.selectionMode === 'manual') conversationSelectionMode = result.selectionMode;
  const automatic = conversationSelectionMode === 'auto', unknown = automatic && result?.status !== 'ready';
  const heading = t(automatic ? unknown ? '对话状态' : '当前对话' : '所选对话');
  $('bubble-label').textContent = heading;
  $('bubble').setAttribute('aria-label', t('Codex {page}气泡', {page:heading}));
  $('context-track').setAttribute('aria-label', t('{heading}上下文使用进度', {heading}));
  const targetReady = !loading && !unknown && result?.status === 'ready';
  const targetTitle = targetReady && typeof result.targetTitle === 'string' ? result.targetTitle.trim() : '';
  const targetProject = targetReady && typeof result.targetProject === 'string' ? result.targetProject.trim() : '';
  const targetProjectDetail = targetReady && typeof result.targetProjectDetail === 'string' ? result.targetProjectDetail.trim() : '';
  const select = $('conversation-select'), automaticOption = select.querySelector('option[value="@auto"]');
  if (automaticOption && current?.linuxStandalone) {
    automaticOption.textContent = t('请选择对话');
    automaticOption.disabled = true;
  } else if (automaticOption) automaticOption.textContent = automatic && targetReady && targetTitle ? t('自动识别当前对话（{title}）', {title:targetTitle}) : t('自动识别当前对话');
  const project = $('conversation-project');
  project.textContent = loading ? t('项目：读取中…') : targetReady ? t('项目：{project}', {project:targetProject || t('暂无本地项目')}) : t('项目：未识别');
  project.title = targetReady ? [targetProject, targetProjectDetail].filter(Boolean).join('\n') : '';
  select.title = targetReady ? [targetTitle, targetProject ? t('项目：{project}', {project:targetProject}) : t('暂无本地项目'), targetProjectDetail].filter(Boolean).join('\n') : t('选择要查看的对话');
  const context = result?.context, git = result?.git, compaction = result?.compaction;
  const contextReady = !unknown && context?.status === 'ready' && Number.isFinite(context.percent) && context.percent >= 0 && Number.isFinite(context.usedTokens) && context.usedTokens >= 0 && Number.isFinite(context.windowTokens) && context.windowTokens > 0;
  const gitReady = !unknown && git?.status === 'ready' && Number.isSafeInteger(git.count) && git.count >= 0;
  const contextLabel = $('context-progress'), gitLabel = $('git-count'), track = $('context-track');
  contextLabel.textContent = loading ? '--' : contextReady ? `${Number(context.percent.toFixed(1))}%` : t('暂无数据');
  contextLabel.classList.toggle('unavailable', !contextReady);
  contextLabel.title = !loading && contextReady ? `${tokenInteger.format(context.usedTokens)} / ${tokenInteger.format(context.windowTokens)} tokens` : '';
  const percent = !loading && contextReady ? Math.min(100, context.percent) : 0;
  $('context-bar').style.width = `${percent}%`;
  if (!loading && contextReady) track.setAttribute('aria-valuenow', String(percent)); else track.removeAttribute('aria-valuenow');
  track.setAttribute('aria-valuetext', loading ? t('读取中') : contextReady ? t('{percent}，{tokens}', {percent:contextLabel.textContent, tokens:contextLabel.title}) : t('暂无上下文数据'));
  gitLabel.textContent = loading ? '--' : gitReady ? compact(git.count) : t(!unknown && git?.status === 'not-repository' ? '非 Git 工作区' : !unknown && git?.status === 'timeout' ? '读取超时' : '暂无数据');
  gitLabel.classList.toggle('unavailable', !gitReady);
  gitLabel.title = !loading && gitReady ? t('{count} 个未提交文件', {count:tokenInteger.format(git.count)}) : '';
  const compactionReady = !unknown && compaction?.status === 'ready' && Number.isSafeInteger(compaction.count) && compaction.count >= 0 && typeof compaction.complete === 'boolean';
  const compactionLabel = $('compaction-count');
  compactionLabel.textContent = loading ? '--' : compactionReady ? t('{count} 次', {count:`${compaction.complete ? '' : '≥'}${tokenInteger.format(compaction.count)}`}) : t('暂无数据');
  compactionLabel.classList.toggle('unavailable', !compactionReady);
  compactionLabel.title = t('当前对话本地记录；自动与手动压缩合计') + (!loading && compactionReady && !compaction.complete
    ? compaction.incompleteReason === 'legacy-records' ? '\n' + t('部分旧记录无法确认，仅显示已确认次数')
      : '\n' + t('已发现至少{count}次，历史记录尚未统计完，点击继续读取', {count:tokenInteger.format(compaction.count)}) : '');
  $('conversation-feedback').textContent = t(loading ? '读取中…' : unknown ? '未识别当前对话，可手动选择' : contextReady && (gitReady || git?.status === 'not-repository') ? '点击气泡刷新' : '暂无数据，可点击气泡重试');
  // Backend reasons are deliberately not rendered: they may contain local paths.
}
function populateConversationChoices(list) {
  lastConversationChoices = list;
  const select = $('conversation-select');
  const threads = Array.isArray(list?.threads) ? list.threads.filter(thread => typeof thread?.id === 'string' && thread.id).slice(0, 30) : [];
  const titles = threads.map(thread => typeof thread.title === 'string' && thread.title.trim() ? thread.title.trim() : t('未命名对话'));
  select.replaceChildren();
  if (!current?.linuxStandalone) {
    const automatic = document.createElement('option'); automatic.value = '@auto'; automatic.textContent = t('自动识别当前对话'); select.append(automatic);
  }
  const prompt = document.createElement('option'); prompt.value = ''; prompt.disabled = true; prompt.textContent = t(threads.length ? '请选择对话' : '暂无本地对话'); select.append(prompt);
  for (const [index, thread] of threads.entries()) {
    const option = document.createElement('option'); option.value = thread.id;
    const title = titles[index];
    const project = typeof thread.workspaceLabel === 'string' && thread.workspaceLabel.trim() ? thread.workspaceLabel.trim() : t('暂无本地项目');
    option.textContent = `${title} · ${project}`;
    option.title = option.textContent;
    select.append(option);
  }
  conversationSelectionMode = current?.linuxStandalone || list?.selectionMode === 'manual' ? 'manual' : 'auto';
  select.value = conversationSelectionMode === 'auto' ? '@auto' : list?.selectionMode === 'manual' && threads.some(thread => thread.id === list.selectedId) ? list.selectedId : '';
  return select.value;
}
async function inspectConversation(selectedId) {
  if (!conversationVisible || conversationPending) return;
  reveal();
  const request = ++conversationRequest;
  conversationPending = true;
  if (selectedId === null) conversationSelectionMode = 'auto';
  else if (typeof selectedId === 'string' && selectedId) conversationSelectionMode = 'manual';
  $('bubble').title = t('点击气泡刷新对话状态；使用左右箭头翻页');
  const view = $('conversation-view');
  const select = $('conversation-select');
  view.setAttribute('aria-busy', 'true');
  select.disabled = true;
  renderConversation(null, true);
  try {
    if (selectedId === null || typeof selectedId === 'string' && selectedId) {
      await window.maid.selectConversation(selectedId);
    } else {
      const list = await window.maid.listConversations();
      if (request !== conversationRequest || !conversationVisible) return;
      selectedId = populateConversationChoices(list);
      renderConversation(null, true);
    }
    if (request !== conversationRequest || !conversationVisible) return;
    if (conversationSelectionMode === 'manual' && !selectedId) {
      renderConversation(null);
      $('conversation-feedback').textContent = t(select.options.length > (current?.linuxStandalone ? 1 : 2) ? '请选择要查看的对话' : '暂无本地对话');
      return;
    }
    const result = await window.maid.inspectConversation();
    if (request === conversationRequest && conversationVisible) renderConversation(result);
  } catch {
    if (request === conversationRequest && conversationVisible) renderConversation(null);
  } finally {
    if (request === conversationRequest) {
      conversationPending = false; view.setAttribute('aria-busy', 'false'); select.disabled = false;
      if (conversationVisible) reveal();
    }
  }
}
function accountElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) { element.textContent = t(text); element.dataset.i18n = text; }
  return element;
}
function accountDisplayLabel(account, automatic = false) {
  const supplied = automatic ? account.autoLabel : account.label;
  const text = typeof supplied === 'string' ? supplied.trim() : '';
  if (!automatic && (account.userEdited === true || account.labelSource === 'manual') && text) return text;
  const nickname = typeof account.profileNickname === 'string' ? account.profileNickname.trim() : '';
  const workspace = typeof account.workspaceName === 'string' ? account.workspaceName.trim() : '';
  const scope = ['个人','工作空间'].includes(account.scopeLabel) ? account.scopeLabel : '';
  if (locale() === 'en') {
    const ordinal = /^昵称未读取 (\d+)/.exec(text)?.[1];
    const automaticName = nickname || (ordinal ? t('昵称未读取 {number}', {number:ordinal}) : t('昵称未读取'));
    return [automaticName, workspace || t(scope)].filter(Boolean).join(' · ');
  }
  if (nickname) return text === nickname || text.startsWith(nickname + ' · ') ? text : [nickname, workspace || scope].filter(Boolean).join(' · ');
  if (text.startsWith('昵称未读取') && (account.labelSource === 'fallback' || automatic)) return text;
  return ['昵称未读取', workspace || scope].filter(Boolean).join(' · ');
}
function accountFeedback(message) {
  clearTimeout(accountFeedbackTimer);
  accountFeedbackSource = message;
  $('accounts-feedback').textContent = t(message);
  accountFeedbackTimer = setTimeout(() => { accountFeedbackSource = '本机记录推算 · 历史账号需登录确认'; $('accounts-feedback').textContent = t(accountFeedbackSource); }, 6000);
}
function closeAccountEditor(entry) {
  entry.editor.hidden = true; entry.confirm.hidden = true; entry.actions.hidden = false;
}
async function accountAction(entry, action) {
  if (entry.busy) return false;
  entry.busy = true;
  for (const button of entry.card.querySelectorAll('button')) button.disabled = true;
  const request = ++accountRequest;
  try {
    const result = await action();
    if (request === accountRequest) renderAccounts(result?.accountManagement || result);
    return true;
  } catch {
    accountFeedback('操作未完成，请重试。');
    return false;
  } finally {
    entry.busy = false;
    for (const button of entry.card.querySelectorAll('button')) button.disabled = false;
  }
}
function createAccountCard(account) {
  const card = accountElement('article', 'account-card'); card.dataset.accountId = account.id;
  const heading = accountElement('div', 'account-heading');
  const name = accountElement('strong', 'account-name');
  const badge = accountElement('span', 'account-badge');
  const actions = accountElement('span', 'account-actions');
  const rename = accountElement('button', 'account-icon-button'), remove = accountElement('button', 'account-icon-button');
  for (const [button, label, icon] of [[rename, '改名', 'pencil-edit'], [remove, '移除', 'delete']]) {
    button.dataset.i18nTitle = button.dataset.i18nAriaLabel = label;
    button.title = t(label); button.setAttribute('aria-label', t(label));
    const glyph = accountElement('span', 'account-action-icon account-icon-' + icon); glyph.setAttribute('aria-hidden', 'true'); button.append(glyph);
  }
  rename.type = remove.type = 'button'; actions.append(rename, remove); heading.append(name, badge, actions);
  const plan = accountElement('div', 'account-plan');
  const track = accountElement('div', 'account-track'), cycle = accountElement('span', 'account-cycle');
  const core = accountElement('span', 'account-core');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 36 36'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  // An SVG circle's path runs from 3 o'clock, and a dash is clipped at the end
  // of the path instead of wrapping, so each circle is rotated to the start of
  // its own arc and its dash then lies inside [0, span] without crossing zero.
  const rings = {};
  const ringRotation = { upper: 300 + RING_GAP - 90, lower: 60 + RING_GAP - 90 };
  const split = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  split.setAttribute('class', 'account-ring-split'); svg.append(split);
  for (const name of ['upper-track', 'lower-track', 'upper-value', 'lower-value']) {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const [key, value] of Object.entries({class:'account-ring-' + name, cx:'18', cy:'18', r:'15', pathLength:'100'})) circle.setAttribute(key, value);
    circle.setAttribute('transform', `rotate(${ringRotation[name.split('-')[0]]} 18 18)`);
    split.append(circle); rings[name] = circle;
  }
  // At a deadline, a hollow outline marks the unconfirmed refill.
  const ghosts = [
    ['upper', 'outer', 'M5.36 7.39 A16.5 16.5 0 0 1 30.64 7.39'],
    ['upper', 'inner', 'M7.66 9.32 A13.5 13.5 0 0 1 28.34 9.32'],
    ['upper', 'cap', 'M5.36 7.39 L7.66 9.32 M30.64 7.39 L28.34 9.32'],
    ['lower', 'outer', 'M33.50 12.36 A16.5 16.5 0 1 1 2.50 12.36'],
    ['lower', 'inner', 'M30.69 13.38 A13.5 13.5 0 1 1 5.31 13.38'],
    ['lower', 'cap', 'M33.50 12.36 L30.69 13.38 M2.50 12.36 L5.31 13.38'],
  ];
  for (const [segment, rim, d] of ghosts) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', `account-ring-ghost account-ring-ghost-${segment} account-ring-ghost-${rim}`);
    path.setAttribute('d', d);
    split.append(path); rings[`${segment}-ghost-${rim}`] = path;
  }
  // A plan with a single window gets one closed loop instead of two segments: it
  // starts at twelve and fills clockwise, with no junction gaps to explain.
  const full = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  full.setAttribute('class', 'account-ring-full'); svg.append(full);
  for (const name of ['full-track', 'full-value']) {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const [key, value] of Object.entries({class:'account-ring-' + name, cx:'18', cy:'18', r:'15', pathLength:'100'})) circle.setAttribute(key, value);
    circle.setAttribute('transform', 'rotate(-90 18 18)');
    full.append(circle); rings[name] = circle;
  }
  for (const [name, radius] of [['full-ghost-outer', '16.5'], ['full-ghost-inner', '13.5']]) {
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    for (const [key, value] of Object.entries({class:`account-ring-ghost account-ring-full-ghost account-ring-${name}`, cx:'18', cy:'18', r:radius})) circle.setAttribute(key, value);
    full.append(circle); rings[name] = circle;
  }
  cycle.setAttribute('aria-hidden', 'true'); cycle.append(core);
  track.setAttribute('role', 'img'); track.append(svg, cycle);
  const countdown = accountElement('div', 'account-countdown');
  // Reuse both cells across refreshes so the rest of the row keeps focus.
  const countdownRows = ['is-primary', 'is-secondary'].map(className => {
    const row = accountElement('span', `account-countdown-cell ${className}`);
    const label = accountElement('span', 'account-countdown-tag');
    const time = accountElement('span', 'account-countdown-time');
    row.append(label, time); countdown.append(row);
    return { row, label, time };
  });
  const remaining = accountElement('div', 'account-detail');
  const editor = accountElement('form', 'account-editor'); editor.hidden = true;
  const input = accountElement('input'); input.type = 'text'; input.maxLength = 64; input.dataset.i18nAriaLabel = '本机账号别名'; input.dataset.i18nTitle = '本机别名最多 32 字；清空后保存可恢复自动名称。'; input.setAttribute('aria-label', t('本机账号别名')); input.title = t('本机别名最多 32 字；清空后保存可恢复自动名称。');
  const save = accountElement('button', '', '保存'), cancel = accountElement('button', '', '取消'); save.type = 'submit'; cancel.type = 'button';
  editor.append(input, save, cancel, accountElement('small', 'account-editor-hint', '清空后保存，恢复自动名称'));
  const confirm = accountElement('div', 'account-confirm'); confirm.hidden = true;
  const confirmRemove = accountElement('button', '', '确认移除'), cancelRemove = accountElement('button', '', '取消');
  confirmRemove.type = cancelRemove.type = 'button';
  confirm.append(accountElement('span', '', '下次登录会再次记录'), confirmRemove, cancelRemove);
  const summary = accountElement('div', 'account-summary'), metadata = accountElement('div', 'account-metadata');
  metadata.append(plan, remaining); summary.append(heading, countdown, metadata);
  card.append(track, summary, editor, confirm);
  const entry = {card, name, badge, plan, actions, track, rings, core, cycle, countdown, countdownRows, remaining, editor, input, confirm, account, busy: false};
  rename.addEventListener('click', () => {
    closeAccountEditor(entry); actions.hidden = true; editor.hidden = false;
    input.value = entry.account.userEdited === true || entry.account.labelSource === 'manual' ? entry.account.label : '';
    input.placeholder = accountDisplayLabel(entry.account, true);
    input.focus(); input.select(); clearTimeout(hideTimer);
  });
  cancel.addEventListener('click', () => { closeAccountEditor(entry); rename.focus(); reveal(); });
  editor.addEventListener('submit', async event => {
    event.preventDefault();
    const label = input.value.trim();
    if (await accountAction(entry, () => window.maid.renameAccount(entry.account.id, label))) {
      closeAccountEditor(entry); rename.focus(); accountFeedback(label ? '本机账号别名已保存。' : '已恢复自动名称。'); reveal();
    }
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !entry.busy) { closeAccountEditor(entry); rename.focus(); reveal(); }
  });
  remove.addEventListener('click', () => {
    closeAccountEditor(entry); actions.hidden = true; confirm.hidden = false; cancelRemove.focus(); clearTimeout(hideTimer);
  });
  cancelRemove.addEventListener('click', () => { closeAccountEditor(entry); remove.focus(); reveal(); });
  confirmRemove.addEventListener('click', async () => {
    if (await accountAction(entry, () => window.maid.removeAccount(entry.account.id))) {
      accountFeedback('已移除本机记录，下次登录会再次记录。'); $('account-list').focus(); reveal();
    }
  });
  return entry;
}
function renderAccounts(value) {
  if (!Array.isArray(value?.accounts)) return;
  const focused = document.activeElement;
  const editing = focused && $('account-list').contains(focused) ? { element:focused, start:focused.selectionStart, end:focused.selectionEnd, direction:focused.selectionDirection } : null;
  ++accountRequest;
  const now = Date.now() / 1000;
  const resetDelay = account => {
    const {five, weekly, weeklyOnly} = accountPeriods(account, now);
    return (weeklyOnly ? weekly : five).seconds ?? Infinity;
  };
  const accounts = value.accounts.filter(account => typeof account?.id === 'string' && account.id).slice(0, 100)
    .sort((left, right) => { const a = resetDelay(left), b = resetDelay(right); return a === b ? 0 : a < b ? -1 : 1; });
  const ids = new Set(accounts.map(account => account.id));
  for (const [id, entry] of accountCards) {
    if (!ids.has(id)) { entry.card.remove(); accountCards.delete(id); }
  }
  for (const [index, account] of accounts.entries()) {
    let entry = accountCards.get(account.id);
    if (!entry) { entry = createAccountCard(account); accountCards.set(account.id, entry); }
    entry.account = account;
    // Updating the automatic hint must never replace an in-progress user edit.
    entry.input.placeholder = accountDisplayLabel(account, true);
    entry.name.textContent = accountDisplayLabel(account);
    entry.badge.textContent = t(account.current ? '当前' : '历史');
    const planLabel = t(account.planLabel || ({free:'Free',go:'Go',plus:'Plus',pro:'Pro',team:'Team',business:'Business',enterprise:'Enterprise',edu:'Education',education:'Education'})[account.planType] || '未知套餐');
    const scopeLabel = t(account.scopeLabel || '未知范围');
    const displayName = typeof account.displayName === 'string' ? account.displayName.trim() : '';
    const profileNickname = typeof account.profileNickname === 'string' ? account.profileNickname.trim() : '';
    const email = typeof account.email === 'string' ? account.email.trim() : '';
    const workspaceName = typeof account.workspaceName === 'string' ? account.workspaceName.trim() : '';
    entry.plan.textContent = `${planLabel} · ${scopeLabel}${workspaceName ? ` · ${workspaceName}` : ''}`;
    const workspaceDetail = workspaceName ? t('工作空间名称：{name}', {name:workspaceName}) : account.scopeLabel === '工作空间' ? t('工作空间名称：未读取') : '';
    entry.name.title = [entry.name.textContent, t('资料昵称：{name}', {name:profileNickname || t('未读取')}), displayName ? t('账户资料名称：{name}', {name:displayName}) : '', email ? t('邮箱：{email}', {email}) : '', `${planLabel} · ${scopeLabel}`, workspaceDetail].filter(Boolean).join('\n');
    entry.plan.title = entry.name.title;
    entry.card.classList.toggle('current-account', account.current === true);
    const node = $('account-list').children[index];
    if (node !== entry.card) $('account-list').insertBefore(entry.card, node || null);
  }
  // insertBefore preserves the editor node and value, but moving its parent can
  // drop browser focus. Restore only a still-present account's active control.
  if (editing?.element.isConnected && document.activeElement !== editing.element) {
    editing.element.focus({preventScroll:true});
    if (typeof editing.start === 'number') editing.element.setSelectionRange(editing.start, editing.end, editing.direction);
  }
  $('accounts-empty').hidden = accounts.length > 0;
  $('accounts-empty').textContent = t(value.storageError ? '本机账号记录暂不可用，原文件已保留。' : '登录账号并读取额度后，自动记录在这里。');
  $('account-list').hidden = !accounts.length;
  updateAccountTimers();
}
// The lit arc is what is left and it is anchored on the LEFT end of each
// segment, so spending quota empties the segment from its right, leaving the
// pale track as an empty slot behind it.
const RING_GAP = 10;
const RING_UPPER_SPAN = (120 - 2 * RING_GAP) / 3.6;
const RING_LOWER_SPAN = (240 - 2 * RING_GAP) / 3.6;
function renderAccountRing(entry, fiveHour, weekly, weeklyOnly) {
  // Both circles are rotated to the start of their own arc. The upper arc runs
  // left to right from its origin; the lower one ends on the left, so its lit
  // part is the tail of the span.
  const draw = (circle, fraction, span, fromEnd) => {
    // `null` must not coerce to zero and draw an empty ring silently.
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0) { circle.style.strokeDasharray = '0 100'; return; }
    const length = span * Math.min(1, fraction);
    circle.style.strokeDasharray = `${length.toFixed(3)} 100`;
    circle.style.strokeDashoffset = (fromEnd ? length - span : 0).toFixed(3);
  };
  if (weeklyOnly) { draw(entry.rings['full-value'], weekly, 100, false); return; }
  draw(entry.rings['upper-value'], fiveHour, RING_UPPER_SPAN, false);
  draw(entry.rings['lower-value'], weekly, RING_LOWER_SPAN, true);
}
// Remaining time in the compact form each window needs: the weekly reset is
// often days away, so it collapses the hour field into a day count.
function countdownClock(seconds) {
  const pad = value => String(value).padStart(2, '0');
  const days = Math.floor(seconds / 86400);
  const clock = `${pad(Math.floor(seconds % 86400 / 3600))}:${pad(Math.floor(seconds % 3600 / 60))}`;
  return days >= 1 ? t('{days}天 {time}', {days, time:clock}) : `${clock}:${pad(seconds % 60)}`;
}
function countdownStateLabel(seconds) {
  return seconds === null ? t('未知') : seconds === 0 ? t('待确认') : countdownClock(seconds);
}
function resetStamp(value) {
  return new Date(value * 1000).toLocaleString(locale(), {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
}
function validAccountTime(value) {
  return MaidQuotaWindow.timestamp(value) !== null;
}
function accountPeriods(account, now) {
  // Only the active row has a corresponding live response. In particular, its
  // invalid reset cannot revive a previous estimate kept for reminder delivery.
  const data = account.current ? current?.snapshot : null;
  const rows = Array.isArray(data?.buckets) ? data.buckets : null;
  const fiveHour = rows && MaidQuotaWindow.selectWindow(rows, 300);
  const week = rows && MaidQuotaWindow.selectWindow(rows, 10080);
  const hasFive = rows ? !!fiveHour : account.hasFiveHour;
  const hasWeek = rows ? !!week : account.hasWeekly;
  const weeklyOnly = rows ? !hasFive && hasWeek : account.weeklyOnly === true;
  const onlyFive = hasFive === true && hasWeek === false;
  const cached = data?.stale && !data.accountChanged;
  const unavailable = (hasFive === false && hasWeek === false) ||
    (data && !cached && !['live', 'demo', 'partial'].includes(data.status));
  const paused = unavailable ? t('暂无数据') : cached ? t('缓存额度') : '';
  const observed = rows ? Math.floor(Date.parse(data.updatedAt) / 1000) : null;
  const part = (window, minutes, percent, reset, at, hidden) => {
    const fallback = {windowDurationMins:minutes, remainingPercent:percent, resetsAt:reset};
    const source = unavailable || hidden ? {} : rows ? window || {} : fallback;
    const period = MaidQuotaWindow.period(source, observed ?? at ?? now, now, !!paused);
    period.text = period.percent === null ? '--' : MaidQuotaWindow.formatPercent(period.percent) + '%';
    return period;
  };
  const five = part(fiveHour, 300, account.remainingPercent, account.resetsAt, account.observedAt, weeklyOnly);
  const weekly = part(week, 10080, account.weeklyRemainingPercent, account.weeklyResetsAt, account.weeklyObservedAt, onlyFive);
  return {five, weekly, weeklyOnly, onlyFive, unavailable, paused, showWeek:hasWeek === true || weekly.known};
}
function accountResetLine(period, weekly) {
  if (period.seconds === null) return t(weekly ? '尚无周额度重置时间' : '五小时重置时间未知');
  const at = resetStamp(period.reset);
  if (period.seconds === 0) return t(weekly ? '7d 已到预计重置时间（{at}），登录后重新读取' : '5h 已到预计重置时间（{at}），登录后重新读取', {at});
  const time = countdownClock(period.seconds);
  return t(weekly ? '7d 重置剩余 {time}，预计 {at} 重置' : '5h 重置剩余 {time}，预计 {at} 重置', {time, at});
}
function renderAccountCountdown(entry, five, weekly, weeklyOnly, showWeek, paused) {
  const [primary, secondary] = entry.countdownRows;
  const setCell = (cell, label, time) => {
    cell.row.hidden = !time;
    cell.label.hidden = !label;
    cell.label.textContent = label;
    cell.time.textContent = time;
  };
  if (paused) {
    setCell(primary, '', paused);
    setCell(secondary, '', '');
    return;
  }
  // Keep amounts and clocks labelled independently, including a weekly-only
  // response or an amount with an unknown deadline.
  const weekFirst = weeklyOnly || (five.seconds === 0 && weekly.seconds > 0);
  setCell(primary, weekFirst ? '7d' : '5h', countdownStateLabel(weekFirst ? weekly.seconds : five.seconds));
  setCell(secondary, weekFirst ? '5h' : '7d',
    !weeklyOnly && showWeek ? countdownStateLabel(weekFirst ? five.seconds : weekly.seconds) : '');
}
function updateAccountTimers() {
  const now = Date.now() / 1000;
  for (const entry of accountCards.values()) {
    const account = entry.account;
    const {five, weekly, weeklyOnly, onlyFive, unavailable, paused, showWeek} = accountPeriods(account, now);
    const main = weeklyOnly ? weekly : five;
    entry.track.classList.toggle('account-weekly-only', weeklyOnly);
    entry.track.classList.toggle('account-cycle-unknown', main.seconds === null && main.percent === null);
    entry.track.classList.toggle('account-cycle-pending', main.seconds === 0);
    entry.track.classList.toggle('account-weekly-pending', !weeklyOnly && weekly.seconds === 0);
    entry.track.classList.toggle('account-five-unknown', five.percent === null && five.seconds !== 0);
    entry.track.classList.toggle('account-week-unknown', weekly.percent === null && weekly.seconds !== 0);
    entry.track.classList.toggle('account-paused', !!paused);
    renderAccountRing(entry, five.percent === null ? null : five.percent / 100,
      weekly.percent === null ? null : weekly.percent / 100, weeklyOnly);
    renderAccountCountdown(entry, five, weekly, weeklyOnly, showWeek, paused);

    const values = { primary: five.text, weekly: weekly.text };
    const quotaLabel = unavailable ? t('暂无数据') : t(weeklyOnly ? '周额度剩余 {weekly}'
      : onlyFive ? '五小时额度剩余 {primary}' : '五小时额度剩余 {primary}；周额度剩余 {weekly}', values);
    entry.remaining.textContent = unavailable ? '--' : t(weeklyOnly ? '周 {weekly}'
      : onlyFive ? '5h {primary}' : '5h {primary} · 周 {weekly}', values);
    entry.remaining.setAttribute('aria-label', quotaLabel);
    const observations = [];
    if (!weeklyOnly && !unavailable) observations.push(validAccountTime(account.observedAt)
      ? t('5h 最近观察：{time}', {time:new Date(account.observedAt * 1000).toLocaleString(locale())}) : t('尚无额度观察记录'));
    if ((showWeek || weeklyOnly) && !unavailable) observations.push(validAccountTime(account.weeklyObservedAt)
      ? t('周额度最近观察：{time}', {time:new Date(account.weeklyObservedAt * 1000).toLocaleString(locale())}) : t('尚无周额度观察记录'));
    const lines = paused ? [paused] : weeklyOnly
      ? [accountResetLine(weekly, true), t('本次只返回周额度')]
      : [accountResetLine(five, false), ...(showWeek ? [accountResetLine(weekly, true)] : [])];
    entry.remaining.title = [paused && !unavailable ? paused : '', quotaLabel, ...observations].filter(Boolean).join('\n');
    entry.countdown.title = unavailable ? quotaLabel : [...lines, quotaLabel].join('\n');
    entry.countdown.setAttribute('aria-label', lines.join(' · '));
    // The drawing represents two remaining quotas, not a single time progress.
    entry.track.setAttribute('aria-label', [entry.name.textContent, entry.countdown.title.replaceAll('\n', ' · ')].join(' · '));
    entry.track.title = entry.countdown.title;
  }
}
async function refreshAccounts() {
  const request = ++accountRequest;
  try {
    const result = await window.maid.listAccounts();
    if (request === accountRequest) renderAccounts(result?.accountManagement || result);
  } catch { if (request === accountRequest) accountFeedback('本机账号记录读取失败，请刷新重试。'); }
}
// The ledger has at most 100 accounts. Keep one pending message per account,
// with a separate ordinary-notice slot so status/error feedback stays immediate.
const accountResetNoticeQueue = [];
let activeAccountResetNotice = null, ordinaryNoticeActive = false;
let noticeGeneration = 0, noticeSurfaceVisible = true, noticeDragDepth = 0;
function dismissActiveAccountResetNotice() {
  if (!activeAccountResetNotice) return;
  activeAccountResetNotice = null;
  clearTimeout(noticeTimer); noticeTimer = null; noticeGeneration++;
  $('notice').hidden = true;
  for (const id of ['character', 'bubble-motion']) $(id).classList.remove('account-alarm-bounce');
}
function cancelAccountResetNotices() {
  accountResetNoticeQueue.length = 0; dismissActiveAccountResetNotice();
}
function dismissNotices() {
  cancelAccountResetNotices();
  clearTimeout(noticeTimer); noticeTimer = null; noticeGeneration++;
  ordinaryNoticeActive = false; $('notice').hidden = true;
}
function showNotice(message, completed) {
  clearTimeout(noticeTimer);
  const generation = ++noticeGeneration;
  $('notice').textContent = t(message); $('notice').hidden = false;
  noticeTimer = setTimeout(() => {
    if (generation !== noticeGeneration) return;
    noticeTimer = null; $('notice').hidden = true; completed();
  }, 5000);
}
function drainAccountResetNotices() {
  if (current?.settings.accountResetAlerts === false || document.hidden || !noticeSurfaceVisible) { cancelAccountResetNotices(); return; }
  if (activeAccountResetNotice || ordinaryNoticeActive || interactionHeld || noticeDragDepth > 0 || current?.visualPose?.moving === true) return;
  const item = accountResetNoticeQueue.shift();
  if (!item) return;
  activeAccountResetNotice = item;
  showNotice(t('{name}的五小时额度预计已重置，请登录确认。', {name:item.name}), () => {
    activeAccountResetNotice = null; drainAccountResetNotices();
  });
  // A normal notice may interrupt and requeue this text. Its alarm belongs to
  // the original event and must not sound or bounce a second time on resumption.
  if (!item.announced) { item.announced = true; accountAlarmBounce(); }
  updateAccountTimers();
}
function handleAccountReset(value) {
  if (!value || typeof value.id !== 'string') return;
  const key = `${value.id}:${Number.isFinite(value.resetsAt) ? value.resetsAt : Math.floor(Date.now() / 60000)}`;
  if (accountResetEvents.has(key)) return;
  accountResetEvents.set(key, true);
  if (accountResetEvents.size > 200) accountResetEvents.delete(accountResetEvents.keys().next().value);
  // Hidden/muted events remain consumed, including after the window is shown
  // again or reminders are re-enabled. Only visible, enabled events are queued.
  if (current?.settings.accountResetAlerts === false || document.hidden || !noticeSurfaceVisible) return;
  const name = Array.from(typeof value.label === 'string' && value.label.trim() ? value.label.trim() : t('账号'));
  const shortName = name.length > 48 ? name.slice(0, 47).join('') + '…' : name.join('');
  const pending = accountResetNoticeQueue.find(item => item.id === value.id);
  if (pending) pending.name = shortName;
  else if (activeAccountResetNotice?.id === value.id) activeAccountResetNotice.name = shortName;
  else if (accountResetNoticeQueue.length + Number(!!activeAccountResetNotice) < 100) accountResetNoticeQueue.push({id:value.id, name:shortName, announced:false});
  drainAccountResetNotices();
}
function reveal() {
  setBubbleVisible(current?.settings.showBubble !== false);
  armBubbleTimer();
}
function armBubbleTimer() {
  clearTimeout(hideTimer);
  if (!current?.settings.autoHideSeconds || miniChat?.isExpanded || $('bubble').inert) return;
  hideTimer = setTimeout(() => {
    if (document.hasFocus() && (document.activeElement?.closest('#account-list') ||
      document.activeElement === keyboardPageButton)) return;
    setBubbleVisible(false);
  }, current.settings.autoHideSeconds * 1000);
}
function setBubbleVisible(visible) {
  if (!visible) miniChat?.setExpanded(false, false);
  $('bubble').classList.toggle('hidden-bubble', !visible);
  $('bubble').inert = !visible;
  $('bubble').setAttribute('aria-hidden', String(!visible));
  document.querySelectorAll('.thought-dot').forEach(el => el.classList.toggle('hidden-dots', !visible));
}
function notice(message) {
  if (activeAccountResetNotice) {
    accountResetNoticeQueue.unshift(activeAccountResetNotice); activeAccountResetNotice = null;
  }
  ordinaryNoticeActive = true;
  showNotice(message, () => { ordinaryNoticeActive = false; drainAccountResetNotices(); });
}
let audio;
let interactionHeld = false, interactionPressedAt = 0, interactionWasMoving = false;
const interactionSound = window.MaidInteractionAudio.create({ samples: window.MaidInteractionAudio.withLocalSamples(window.MaidInteractionSamples, window.MaidLocalInteractionSamples), enabled: () => current?.settings.sound === true, preset: () => current?.settings.interactionSound || window.MaidInteractionSamples.defaultId });
function pressInteraction(withSound = true) {
  if (interactionHeld) return false;
  interactionHeld = true; interactionPressedAt = performance.now();
  interactionWasMoving = [$('character'), $('bubble-motion')].some(element => element.getAnimations().some(animation => animation.transitionProperty === 'transform'));
  // Transitions retarget the currently displayed pose. Never clear to the rest
  // pose on pointerdown; that used to cut every rapid click short.
  for (const id of ['character', 'bubble-motion']) $(id).classList.remove('account-alarm-bounce');
  if (current?.visualPose?.moving !== true) {
    for (const id of ['character', 'bubble-motion']) $(id).classList.add('interaction-pressed');
    void $('character').offsetWidth; void $('bubble-motion').offsetWidth;
  }
  if (withSound) interactionSound.press();
  reveal();
  return true;
}
function releaseInteraction(withSound = true) {
  if (!interactionHeld) return;
  interactionHeld = false;
  const elements = [$('character'), $('bubble-motion')];
  // Like DSH, commit a same-frame tap before returning to rest. During an
  // existing rebound retain its displayed pose instead of snapping to squish.
  if (!interactionWasMoving && performance.now() - interactionPressedAt < 32 && current?.visualPose?.moving !== true) {
    for (const element of elements) element.style.transition = 'none';
    for (const element of elements) void element.offsetWidth;
    for (const element of elements) element.style.transition = '';
    for (const element of elements) void element.offsetWidth;
  }
  for (const element of elements) element.classList.remove('interaction-pressed');
  if (withSound) interactionSound.release();
  // Release/cancel callers may still clear their pressed pose in this turn.
  // Let those complete before a queued alarm starts its independent animation.
  queueMicrotask(drainAccountResetNotices);
}
function startBounce(className) {
  clearBounce();
  if (current?.visualPose?.moving !== true) {
    void $('character').offsetWidth;
    $('character').classList.add(className); $('bubble-motion').classList.add(className);
  }
  reveal();
}
function bounce(withSound = true) { if (interactionHeld) { reveal(); return; } pressInteraction(withSound); releaseInteraction(withSound); }
function accountAlarmBounce() { startBounce('account-alarm-bounce'); playBounceSound(); }
function playBounceSound() {
  if (current?.settings.sound) {
    try {
      audio ||= new AudioContext(); audio.resume();
      const oscillator = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
      oscillator.connect(gain); gain.connect(audio.destination);
      oscillator.frequency.setValueAtTime(730,now);
      oscillator.frequency.exponentialRampToValueAtTime(1050,now+.1);
      gain.gain.setValueAtTime(.001,now);
      gain.gain.exponentialRampToValueAtTime(.18,now+.012);
      gain.gain.exponentialRampToValueAtTime(.001,now+.20);
      oscillator.start(); oscillator.stop(now+.22);
    } catch {}
  }
}
function render(value) {
  const initial = !current;
  const revision = Number.isSafeInteger(value.settingsRevision) ? value.settingsRevision : null;
  const olderSettings = revision !== null && revision < lastSettingsRevision;
  if (olderSettings && current) value = { ...value, settings: current.settings, bubbleLayout: current.bubbleLayout };
  if (revision !== null) lastSettingsRevision = Math.max(lastSettingsRevision, revision);
  const characterChanged = initial || value.characterUrl !== current.characterUrl;
  const bubbleChanged = initial || value.bubbleLayout?.bubbleScale !== current.bubbleLayout?.bubbleScale || value.settings.showBubble !== current.settings.showBubble || value.settings.autoHideSeconds !== current.settings.autoHideSeconds;
  const phrasesChanged = initial || value.settings.phrases.length !== current.settings.phrases.length || value.settings.phrases.some((phrase, index) => phrase !== current.settings.phrases[index]);
  const modeChanged = initial || (!modeWritePending && !olderSettings && current.settings.mode !== value.settings.mode);
  const soundChanged = initial || value.settings.interactionSound !== current.settings.interactionSound;
  const languageChanged = initial || i18n?.normalizeLocale(value.settings.language) !== locale();
  if (languageChanged) {
    i18n?.setLocale(value.settings.language);
    tokenCompact = new Intl.NumberFormat(locale(), { notation:'compact', minimumSignificantDigits:5, maximumSignificantDigits:5 });
    tokenInteger = new Intl.NumberFormat(locale(), { maximumFractionDigits:0 });
    $('accounts-feedback').textContent = t(accountFeedbackSource);
    if (!Array.isArray(value.accountManagement?.accounts)) $('accounts-empty').textContent = t('登录账号并读取额度后，自动记录在这里。');
  }
  const layoutChanged = initial || value.bubbleLayout?.bubbleScale !== current.bubbleLayout?.bubbleScale ||
    value.bubbleLayout?.factor !== current.bubbleLayout?.factor;
  current = value;
  if (layoutChanged) fit();
  if (value.settings.accountResetAlerts === false) cancelAccountResetNotices();
  else if (Array.isArray(value.accountManagement?.accounts)) {
    const registered = new Set(value.accountManagement.accounts.map(account => account.id));
    if (activeAccountResetNotice && !registered.has(activeAccountResetNotice.id)) dismissActiveAccountResetNotice();
    for (let index = accountResetNoticeQueue.length - 1; index >= 0; index--) {
      if (!registered.has(accountResetNoticeQueue[index].id)) accountResetNoticeQueue.splice(index, 1);
    }
  }
  if (soundChanged) interactionSound.stop();
  if (!value.settings.sound) interactionSound.stop();
  else if (soundChanged) interactionSound.prepare();
  if (characterChanged) void matchCharacterTheme(value);
  if (phrasesChanged) phraseIndex = -1;
  if (modeChanged) setMode(initial ? defaultBubblePage(value.settings) : value.settings.mode, false);
  else if (!visibleBubblePages().includes(mode)) setMode(defaultBubblePage(), false);
  else if (phrasesChanged && mode === 'phrase') nextPhrase();
  if (languageChanged && !modeChanged) {
    miniChat?.retranslate();
    $('bubble-label').textContent = bubblePageName(mode);
    $('bubble').setAttribute('aria-label', t('Codex {page}气泡', {page:$('bubble-label').textContent}));
    if (mode === 'phrase') renderPhrase();
    if (conversationVisible) {
      if (lastConversationChoices) {
        const selected = $('conversation-select').value, selectionMode = conversationSelectionMode;
        populateConversationChoices(lastConversationChoices);
        $('conversation-select').value = selected; conversationSelectionMode = selectionMode;
      }
      renderConversation(lastConversationResult, lastConversationLoading);
      $('bubble').title = t('点击气泡刷新对话状态；使用左右箭头翻页');
    }
    if (mode === 'accounts') $('bubble').title = t('本机历史账号 · 额度与预计重置时间；点击刷新，使用左右箭头翻页');
  }
  updatePageNavigation();
  if ($('maid-image').src !== value.characterUrl) $('maid-image').src = value.characterUrl;
  $('maid-image').alt = value.characterName || t('桌面女仆形象');
  $('widget').classList.toggle('is-mirrored', value.settings.mirror);
  mirrorFlip?.setMirrored(value.settings.mirror, { initial });
  $('widget').classList.toggle('is-corner-peeking', value.cornerDock?.peeking === true);
  applyVisualPose(value);
  $('demo-label').hidden = !value.demo;
  const data = value.snapshot || {};
  $('connection').className = 'connection ' + (!data.stale && ['live','demo'].includes(data.status) ? 'live' : 'offline');
  const time = Number.isFinite(Date.parse(data.updatedAt))
    ? new Date(data.updatedAt).toLocaleTimeString(locale(), {hour:'2-digit',minute:'2-digit'}) : '';
  const statusText = value.demo ? t('演示数据 · 不代表真实账户') : data.stale ? t('连接异常 · 显示 {time} 的上次额度', {time}) : t(data.error || (data.status === 'connecting' ? '正在连接本机 Codex…' : t('每 {seconds} 秒自动刷新 · {time} 更新', {seconds:value.settings.refreshSeconds, time})));
  $('connection').title = statusText;
  $('connection').setAttribute('aria-label',statusText);
  if (!conversationVisible && !['accounts','resetForecast','ipPurity','chat'].includes(mode)) $('bubble').title = statusText + '\n' + t('点击刷新，按住拖动；使用左右箭头切换内容');
  renderAccounts(value.accountManagement);
  renderResetForecast(value.resetForecast);
  ipPurityView?.render(value.ipPurity);
  if (mode === 'ipPurity') $('bubble').title = t('向下滚动查看IP纯度详情；使用左右箭头翻页');
  renderTokens('today-tokens', data.today?.tokens);
  $('today-detail').textContent = t(data.today ? data.today.complete === false ? '本机部分记录 · 含本机各账号' : '本机日志 · 含本机各账号' : '暂未取得用量数据');
  renderTokens('week-tokens', data.weekly?.tokens);
  $('week-detail').textContent = t(data.weekly ? data.weekly.complete === false ? '周一至今 · 本机部分记录汇总' : '周一至今 · 本机记录汇总' : '周一至今 · 暂未取得用量数据');
  $('week-view').title = t('按本地时间周一零点至今，汇总这台设备上各账号的日志记录；切换账号不清零。');
  renderTokens('last-tokens', data.lastTurn?.tokens);
  fitTokenLabels();
  fitPhraseText();
  $('last-detail').textContent = t(data.lastTurn ? '本机最近一轮 · 非金额账单' : '完成对话后在这里查看');
  if (data.accountChanged) initializedTurn = false;
  if (initializedTurn && data.lastTurn?.timestamp && data.lastTurn.timestamp !== lastTurnTimestamp) { notice(t('最近一轮消耗 {tokens} tokens', {tokens:compact(data.lastTurn.tokens)})); bounce(); }
  if (data.status !== 'connecting') { lastTurnTimestamp = data.lastTurn?.timestamp || null; initializedTurn = true; }
  countdown(); if (bubbleChanged || characterChanged) reveal();
  drainAccountResetNotices();
}
async function doRefresh() { $('refresh').animate([{rotate:'0deg'},{rotate:'360deg'}], {duration:650}); if (mode === 'ipPurity') { await ipPurityView?.refresh(); reveal(); return; } if (mode === 'resetForecast') { await refreshResetForecast(); return; } await window.maid.refresh(); if (current?.snapshot?.error) notice(current.snapshot.error); else reveal(); }
$('refresh').addEventListener('click', doRefresh);
$('reset-source').addEventListener('click', event => { event.stopPropagation(); void window.maid.openResetSource().catch(() => notice('来源页面暂未打开，请重试')); });
$('reset-source').addEventListener('focus', () => clearTimeout(hideTimer));
$('reset-source').addEventListener('blur', reveal);
$('conversation-select').addEventListener('change', () => inspectConversation($('conversation-select').value === '@auto' ? null : $('conversation-select').value));
$('conversation-select').addEventListener('focus', () => clearTimeout(hideTimer));
$('conversation-select').addEventListener('blur', reveal);
$('account-list').addEventListener('focusin', () => clearTimeout(hideTimer));
$('account-list').addEventListener('focusout', event => { if (!$('account-list').contains(event.relatedTarget)) reveal(); });
$('account-list').addEventListener('pointerenter', () => clearTimeout(hideTimer));
$('account-list').addEventListener('pointerleave', () => { if (!$('account-list').contains(document.activeElement)) reveal(); });
let keyboardPageButton = null;
for (const [id, direction] of [['previous-page', -1], ['next-page', 1]]) {
  const button = $(id);
  button.addEventListener('focus', () => { keyboardPageButton = button.matches(':focus-visible') ? button : null; });
  // Chromium can retain :focus-visible when a pointer clicks the already focused button.
  button.addEventListener('pointerdown', () => { keyboardPageButton = null; armBubbleTimer(); });
  button.addEventListener('click', event => {
    keyboardPageButton = event.detail === 0 ? button : null;
    event.stopPropagation(); navigateBubblePage(direction);
  });
  button.addEventListener('blur', () => { keyboardPageButton = null; armBubbleTimer(); });
}
window.addEventListener('blur', () => {
  if (keyboardPageButton) { keyboardPageButton = null; armBubbleTimer(); }
});
let talkPointer = null;
$('talk').addEventListener('pointerdown', event => { if (event.button === 0 && talkPointer === null && pressInteraction()) { talkPointer = event.pointerId; $('talk').setPointerCapture(event.pointerId); } });
$('talk').addEventListener('pointerup', event => { if (event.button === 0 && talkPointer === event.pointerId) { talkPointer = null; releaseInteraction(); } });
function cancelTalkPointer() { if (talkPointer !== null) { talkPointer = null; releaseInteraction(); clearBounceMotion(); } }
$('talk').addEventListener('pointercancel', cancelTalkPointer);
$('talk').addEventListener('lostpointercapture', cancelTalkPointer);
window.addEventListener('blur', cancelTalkPointer);
$('talk').addEventListener('click', event => { if(!visibleBubblePages().includes('phrase')) notice('台词页已隐藏，可在设置中开启'); else if(mode === 'phrase' && !conversationVisible) nextPhrase(); else setMode('phrase'); if (event.detail === 0) bounce(); });
$('settings').addEventListener('click', () => window.maid.action('settings'));
$('hide').addEventListener('click', () => window.maid.action('hide'));
document.addEventListener('contextmenu', e => { e.preventDefault(); window.maid.action('settings'); });
let interactionKey = null;
function dismissCharacterFocus() { if (document.activeElement === $('character')) $('character').blur(); }
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && e.target === $('character')) { e.preventDefault(); interactionKey = null; releaseInteraction(); clearBounceMotion(); dismissCharacterFocus(); return; }
  if(e.target.closest('select,input,textarea,button,.ip-purity-view')) return;
  if(e.key.toLowerCase() === 'q' || e.key === ' ' || (e.key === 'Enter' && e.target === $('character'))) { e.preventDefault(); if (!e.repeat && interactionKey === null && pressInteraction()) interactionKey = e.key.toLowerCase(); }
});
document.addEventListener('keyup', e => { if (interactionKey !== null && e.key.toLowerCase() === interactionKey) { e.preventDefault(); interactionKey = null; releaseInteraction(); } });
window.addEventListener('blur', () => { interactionKey = null; releaseInteraction(); clearBounceMotion(); dismissCharacterFocus(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { dismissNotices(); interactionKey = null; clearBounce(); dismissCharacterFocus(); } });
window.addEventListener('beforeunload', dismissNotices);
$('character').addEventListener('animationend', event => {
  if (event.target !== $('character') || event.animationName !== 'accountAlarmCharacter') return;
  clearBounce();
});
$('character').addEventListener('transitionend', event => {
  if (event.target === $('character') && event.propertyName === 'transform' && !interactionHeld) $('widget').classList.remove('drag-interaction');
});
for (const target of [$('character'), $('bubble')]) {
  let start, moved = false;
  target.addEventListener('pointerdown', e => { if(e.button !== 0 || start || e.target.closest('button,select,option,input,form,.account-list,.ip-purity-view')) return; start = {x:e.screenX,y:e.screenY,pointerId:e.pointerId,interaction:target.id === 'character' && pressInteraction()}; noticeDragDepth++; moved = false; target.setPointerCapture(e.pointerId); window.maid.drag('start'); });
  target.addEventListener('pointermove', e => { if(!start || start.pointerId !== e.pointerId) return; if(e.buttons === 0) { cancel(e); return; } if(Math.hypot(e.screenX-start.x,e.screenY-start.y)>4) { if(!moved) { if(start.interaction && interactionHeld) { $('widget').classList.add('drag-interaction'); for(const id of ['character','bubble-motion']) $(id).classList.add('interaction-pressed'); } clearBounceMotion(true); } moved=true; } if(moved) window.maid.drag('move'); });
  const finish = e => { if(!start || start.pointerId !== e.pointerId || e.button !== 0) return; const active=start; window.maid.drag('end'); start=null; noticeDragDepth=Math.max(0,noticeDragDepth-1); if(active.interaction) releaseInteraction(); if(target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId); if(!moved) { if(target.id === 'bubble') { if(conversationVisible) void inspectConversation(); else void doRefresh(); } else if(mode==='phrase') nextPhrase(); } drainAccountResetNotices(); };
  const cancel = e => { if(start && start.pointerId === e.pointerId) { const active=start; window.maid.drag('end'); start=null; noticeDragDepth=Math.max(0,noticeDragDepth-1); if(active.interaction) releaseInteraction(); clearBounceMotion(); if(target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId); drainAccountResetNotices(); } };
  target.addEventListener('pointerup', finish);
  target.addEventListener('pointercancel', cancel);
  target.addEventListener('lostpointercapture', cancel);
  window.addEventListener('blur', () => { if (start) cancel({pointerId:start.pointerId}); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && start) cancel({pointerId:start.pointerId}); });
}
let toolbarHideTimer;
let toolbarPointerInside = false;
function dismissToolbar() {
  clearTimeout(toolbarHideTimer); toolbarHideTimer = null;
  toolbarPointerInside = false;
  // Focus can also reveal the toolbar through :focus-visible. Clear both
  // visibility paths so an old button focus cannot pin it after departure.
  if (document.activeElement?.closest('.toolbar')) document.activeElement.blur();
  $('widget').classList.remove('toolbar-open');
}
function updateToolbarPointer(inside) {
  toolbarPointerInside = inside;
  if (inside) {
    clearTimeout(toolbarHideTimer); toolbarHideTimer = null;
    $('widget').classList.add('toolbar-open');
  } else if (!toolbarHideTimer && ($('widget').classList.contains('toolbar-open') || document.activeElement?.closest('.toolbar'))) {
    // Repeated movement outside must not postpone dismissal indefinitely.
    toolbarHideTimer = setTimeout(dismissToolbar, 600);
  }
}
document.addEventListener('keydown', e => {
  if (e.target.closest('.toolbar')) {
    clearTimeout(toolbarHideTimer); toolbarHideTimer = null;
    // Keyboard focus now owns visibility; Tab away must not leave a stale hover.
    if (!toolbarPointerInside) $('widget').classList.remove('toolbar-open');
  }
});
window.addEventListener('blur', dismissToolbar);
document.addEventListener('visibilitychange', () => { if (document.hidden) dismissToolbar(); });
document.addEventListener('pointermove', e => {
  const el = document.elementFromPoint(e.clientX,e.clientY), inside = !!el?.closest('.interactive');
  if (!interactionHeld && !el?.closest('#character')) dismissCharacterFocus();
  updateToolbarPointer(inside); window.maid.pointerRegion(inside);
});
document.documentElement.addEventListener('pointerleave', () => { if (!interactionHeld) dismissCharacterFocus(); updateToolbarPointer(false); window.maid.pointerRegion(false); });
$('character').addEventListener('pointerenter', reveal);
const taskLabels = new Map([
  ['working', '桌宠 · 处理中'], ['writing', '桌宠 · 正在回复'], ['done', '桌宠 · 已回复'],
  ['stopped', '桌宠 · 已停止'], ['failed', '桌宠 · 回复失败'],
]);
let taskExpiry;
function showTaskProgress(phase) {
  const badge = $('task-progress');
  const label = !document.hidden && noticeSurfaceVisible && current?.settings.showBubble && taskLabels.get(phase);
  clearTimeout(taskExpiry);
  badge.hidden = !label;
  badge.textContent = label ? t(label) : '';
  if (!label) { badge.removeAttribute('data-i18n'); return; }
  badge.setAttribute('data-i18n', label);
  // Expire locally too if the main process becomes unresponsive.
  taskExpiry = setTimeout(() => showTaskProgress(null), ['working', 'writing'].includes(phase) ? 120000 : 4500);
}
const stopTaskProgress = window.maid.onTaskProgress?.(showTaskProgress);
window.addEventListener('beforeunload', () => { stopTaskProgress?.(); clearTimeout(taskExpiry); });
document.addEventListener('visibilitychange', () => { if (document.hidden) showTaskProgress(null); });
const initialState = window.MaidPresence.connect(window.maid, visible => { noticeSurfaceVisible = visible; if (!visible) { showTaskProgress(null); dismissNotices(); interactionKey = null; clearBounce(); dismissCharacterFocus(); dismissToolbar(); } });
window.maid.onState(render); window.maid.onBounce(bounce); window.maid.onAccountReset?.(handleAccountReset); initialState.then(render);
window.MaidInputFocus?.connect({ window, document, maid: window.maid });
miniChat = window.MaidChatView?.mountMini({document,maid:window.maid,t,onFocus:()=>clearTimeout(hideTimer),onBlur:reveal});
ipPurityView = window.MaidIpPurityView?.mount({document,maid:window.maid,t,locale,onFocus:()=>clearTimeout(hideTimer),onBlur:reveal});
setInterval(() => { countdown(); if (mode === 'accounts') updateAccountTimers(); if (mode === 'resetForecast') updateResetForecastDeadline(); },1000);
