(function (root) {
  'use strict';
  const providers = ['Cloudflare', 'IP2Location', 'DB-IP', 'MaxMind', 'IPInfo.io', 'Bilibili'];
  const score = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  const text = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 600) : '';
  function mount({ document, maid, t = value => value, locale = () => 'zh-CN', onFocus = () => {}, onBlur = () => {} }) {
    const node = document.getElementById('ipPurity-view');
    if (!node) return null;
    const scroll = document.getElementById('ip-purity-scroll'), content = document.getElementById('ip-purity-content');
    const feedback = document.getElementById('ip-purity-status'), refreshButton = document.getElementById('ip-purity-refresh');
    const sourceButton = document.getElementById('ip-purity-source');
    const values = new Map(), labels = [], meters = new Map();
    let last = null, pending = false, requested = false, generation = 0;
    const el = (tag, className) => { const item = document.createElement(tag); if (className) item.className = className; return item; };
    function row(key, label, parent = content, mono = false) {
      const item = el('div', 'ip-purity-row'), name = el('span', 'ip-purity-label'), value = el('span', 'ip-purity-value' + (mono ? ' ip-purity-mono' : ''));
      labels.push([name, label]); item.append(name, value); parent.append(item); values.set(key, value); return item;
    }
    function section(label) {
      const group = el('section', 'ip-purity-group'), title = el('h3');
      labels.push([title, label]); group.append(title); content.append(group); return group;
    }
    const hero = el('div', 'ip-purity-hero'); content.append(hero);
    row('ip', 'IP', hero, true);
    const riskCards = el('div', 'ip-purity-risks'); content.append(riskCards);
    function meter(key, label) {
      const box = el('div', 'ip-purity-meter'), line = row(key, label, box), track = el('div', 'ip-purity-score-track'), marker = el('span');
      const amount = el('span', 'ip-purity-score-amount'), divider = el('span', 'ip-purity-score-divider'), level = el('span', 'ip-purity-score-level');
      values.get(key).append(amount, divider, level);
      track.setAttribute('role', 'meter'); track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', '100');
      const ticks = el('div', 'ip-purity-score-ticks');
      for (const [index, value] of [0, 15, 25, 40, 50, 70, 100].entries()) {
        const tick = el('span', 'ip-purity-score-tick'), caption = el('span', 'ip-purity-score-tick-label');
        tick.style.left = value + '%';
        tick.setAttribute('data-lane', index % 2 ? 'lower' : 'upper');
        if (value === 0 || value === 100) tick.setAttribute('data-edge', value === 0 ? 'start' : 'end');
        caption.textContent = String(value); tick.append(caption); ticks.append(tick);
      }
      track.append(marker); box.append(track, ticks); riskCards.append(box); meters.set(key, { track, marker, label, line, box, amount, divider, level });
    }
    meter('fraudScore', 'IPPure系数'); meter('cloudflareScore', 'Cloudflare系数');
    const network = section('网络归属');
    row('origin', 'IP来源', network); row('type', 'IP属性', network);
    row('asn', 'ASN', network); row('domain', 'AS域名', network, true); row('range', 'IP范围', network, true);
    row('traffic', '人机流量比', network);
    const locationRows = section('位置'), locationProviders = new Set(providers);
    for (const provider of providers) row('location:' + provider, provider, locationRows);
    const leaks = section('泄露检测'); row('webrtc', 'WebRTC泄露', leaks, true);
    const fingerprints = section('浏览器指纹'); row('modern', 'FingerprintJS (v3+)', fingerprints, true); row('legacy', 'FingerprintJS (旧版)', fingerprints, true);
    row('ja3', 'JA3指纹', fingerprints, true); row('ja4', 'JA4指纹', fingerprints, true);
    const footnote = el('p', 'ip-purity-footnote'); labels.push([footnote, '挂件检测环境 · IPPure']); content.append(footnote);
    function draw() {
      const scrollTop = scroll.scrollTop;
      const data = last || {}, unavailable = t(['loading', 'connecting'].includes(data.status) ? '检测中…' : '未取得');
      for (const location of (Array.isArray(data.locations) ? data.locations : []).slice(0, 16)) {
        const provider = text(location?.provider).slice(0, 40);
        if (provider && !locationProviders.has(provider)) { locationProviders.add(provider); row('location:' + provider, provider, locationRows); }
      }
      for (const [label, source] of labels) label.textContent = t(source);
      const put = (key, value) => { values.get(key).textContent = text(value) || unavailable; };
      put('ip', data.ip);
      const asn = data.asn || {}, number = typeof asn.number === 'number' && Number.isSafeInteger(asn.number) && asn.number >= 0 ? 'AS' + asn.number : text(asn.number);
      put('asn', [number, text(asn.organization)].filter(Boolean).join(' · ')); put('domain', asn.domain); put('range', asn.range);
      const human = score(asn.humanPercent), bot = score(asn.botPercent);
      put('traffic', human === null && bot === null ? '' : `human ${human === null ? '—' : human + '%'} · bot ${bot === null ? '—' : bot + '%'}`);
      for (const provider of locationProviders) {
        const location = Array.isArray(data.locations) ? data.locations.find(item => item?.provider === provider) : null;
        const flag = /^[A-Za-z]{2}$/.test(location?.countryCode || '') ? location.countryCode.toUpperCase().replace(/./g, character => String.fromCodePoint(127397 + character.charCodeAt())) : '';
        put('location:' + provider, [flag, text(location?.text)].filter(Boolean).join(' ') || (!['loading', 'connecting', 'idle', undefined].includes(data.status) ? t('未提供') : ''));
      }
      put('origin', typeof data.isBroadcast === 'boolean' ? t(data.isBroadcast ? '广播IP' : '原生IP') : '');
      put('type', typeof data.isResidential === 'boolean' ? t(data.isResidential ? '住宅IP' : '机房IP') : '');
      for (const key of ['fraudScore', 'cloudflareScore']) {
        const value = score(data[key]), meter = meters.get(key);
        const level = t(text(data[key + 'Label']).slice(0, 32));
        meter.amount.textContent = value === null ? unavailable : value + '%';
        meter.divider.textContent = value !== null && level ? ' · ' : '';
        meter.level.textContent = value === null ? '' : level;
        meter.track.setAttribute('aria-label', t(meter.label));
        if (value === null) meter.track.removeAttribute('aria-valuenow'); else meter.track.setAttribute('aria-valuenow', String(value));
        meter.marker.hidden = value === null; meter.marker.style.left = (value ?? 0) + '%';
        meter.track.classList.toggle('is-unknown', value === null);
        meter.box.setAttribute('data-risk', value === null ? 'unknown' : value < 25 ? 'low' : value < 50 ? 'medium' : 'high');
      }
      const addresses = Array.isArray(data.webrtc?.addresses) ? data.webrtc.addresses.slice(0, 12) : [];
      const addressText = addresses.map(item => [text(item?.ip), text(item?.location), item?.leaked === true ? t('疑似泄露') : item?.leaked === null ? t('与出口不同，待确认') : ''].filter(Boolean).join(' · ')).filter(Boolean).join('\n');
      put('webrtc', addressText || (data.webrtc?.status === 'blocked' ? t('检测受限') : data.webrtc?.status === 'complete' ? t('未发现公开地址') : ''));
      for (const key of ['modern', 'legacy', 'ja3', 'ja4']) put(key, data.fingerprints?.[key]);
      const status = pending || ['loading', 'connecting'].includes(data.status) ? '检测中…' : ({live:'检测完成',partial:'部分信息暂不可用',offline:'连接失败，请刷新重试',stale:'上次结果，请刷新',demo:'演示数据',disabled:'页面已隐藏'})[data.status] || '进入此页检测';
      const date = data.fetchedAt && new Date(data.fetchedAt), time = date && Number.isFinite(date.getTime()) ? date.toLocaleTimeString(locale(), {hour:'2-digit',minute:'2-digit'}) : '';
      feedback.textContent = t(status) + (time ? ' · ' + time : '');
      feedback.title = feedback.textContent; refreshButton.textContent = t(pending ? '检测中…' : '刷新');
      refreshButton.disabled = pending; refreshButton.title = t('刷新IP纯度'); refreshButton.setAttribute('aria-label', t('刷新IP纯度'));
      sourceButton.textContent = 'IPPure ↗'; sourceButton.title = t('查看 IPPure 来源'); sourceButton.setAttribute('aria-label', t('查看 IPPure 来源'));
      scroll.setAttribute('aria-label', t('IP纯度检测详情，向下滚动查看更多'));
      node.setAttribute('aria-busy', String(pending || ['loading', 'connecting'].includes(data.status)));
      scroll.scrollTop = scrollTop;
    }
    async function refresh() {
      if (pending || typeof maid.refreshIpPurity !== 'function') return;
      requested = true; pending = true; draw(); const requestGeneration = generation;
      try {
        const result = await maid.refreshIpPurity();
        if (requestGeneration === generation && result && typeof result === 'object') last = result;
      } catch {
        if (requestGeneration === generation) last = { ...last, status: last?.fetchedAt ? 'stale' : 'offline' };
      } finally { pending = false; draw(); }
    }
    refreshButton.addEventListener('click', event => { event.stopPropagation(); void refresh(); });
    sourceButton.addEventListener('click', event => { event.stopPropagation(); Promise.resolve(maid.openIpPuritySource?.()).catch(() => {}); });
    node.addEventListener('pointerdown', event => event.stopPropagation());
    node.addEventListener('click', event => event.stopPropagation());
    node.addEventListener('wheel', event => event.stopPropagation(), { passive: true });
    node.addEventListener('focusin', onFocus);
    node.addEventListener('focusout', event => { if (!node.contains(event.relatedTarget)) onBlur(); });
    node.addEventListener('pointerenter', onFocus);
    node.addEventListener('pointerleave', () => { if (!node.contains(document.activeElement)) onBlur(); });
    draw();
    return {
      render(value) { generation++; if (value && typeof value === 'object') last = value; draw(); },
      setVisible(visible) { if (visible && (!requested || last?.status === 'idle')) void refresh(); },
      refresh,
    };
  }
  const api = { mount, providers };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MaidIpPurityView = api;
})(typeof window === 'object' ? window : globalThis);
