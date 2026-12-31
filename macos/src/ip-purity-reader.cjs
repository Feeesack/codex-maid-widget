'use strict';
const { SOURCE, complete, normalizeReport } = require('./ip-purity.cjs');
const API = 'https://my.ippure.com/v1/info';

// This runs only in the isolated official page. It reads the report visible to
// its user agent, never private app state, page storage or internal API tokens.
function collectReport() {
  const nodes = Array.from(document.querySelectorAll('.info-key,.geo-source'));
  const field = label => nodes.find(node => node.innerText.trim() === label);
  const valueNode = label => {
    const node = field(label);
    if (!node) return null;
    return Array.from(node.parentElement.children).find(child => child.classList.contains('info-value'))
      || (label === 'WebRTC泄露' ? node.nextElementSibling : null);
  };
  const value = label => {
    const node = valueNode(label);
    if (!node) return '';
    const copy = node.cloneNode(true); copy.querySelectorAll('button,script,style').forEach(child => child.remove());
    return (copy.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1024);
  };
  const score = label => {
    const node = field(label)?.parentElement.parentElement.querySelector('.colormap-indicator-value');
    const match = node?.innerText.match(/(\d+(?:\.\d+)?)\s*%/);
    return match ? Number(match[1]) : null;
  };
  const asn = value('ASN').match(/^AS(\d+)\s*[-–—]?\s*(.*)$/i);
  const scoreLabel = label => (field(label)?.parentElement.parentElement.querySelector('.colormap-indicator-value')?.innerText || '').replace(/^\s*\d+(?:\.\d+)?\s*%\s*/, '').trim();
  const traffic = value('人机流量比');
  const human = traffic.match(/human\s*(\d+(?:\.\d+)?)\s*%/i), bot = traffic.match(/bot\s*(\d+(?:\.\d+)?)\s*%/i);
  const providers = ['Cloudflare', 'IP2Location', 'DB-IP', 'MaxMind', 'IPInfo.io', 'Bilibili', 'IPapi.co', 'IPIP'];
  const locations = providers.map(provider => {
    const image = valueNode(provider)?.querySelector('img');
    const flagPath = image?.getAttribute('src') || '';
    const code = flagPath.match(/\/([a-z]{2})(?:\.svg|\.png|\/)/i)?.[1]?.toUpperCase() || '';
    return { provider, text: value(provider), countryCode: code };
  }).filter(entry => entry.text);
  const source = value('IP来源'), attribute = value('IP属性');
  const fingerprint = label => value(label).match(/\b[a-f\d]{32}\b/i)?.[0] || null;
  const mainIp = value('IP');
  const rtcNode = valueNode('WebRTC泄露');
  const rtcText = rtcNode?.innerText || '';
  const matches = rtcText.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[a-f\d]{0,4}:){2,}[a-f\d:.]+/gi) || [];
  const addresses = [...new Set(matches)].map(ip => {
    const line = rtcText.split(/\n+/).find(line => line.includes(ip)) || '';
    const location = line.replace(ip, '').replace(/\s+/g, ' ').trim().slice(0, 128);
    return { ip, location, leaked: ip === mainIp ? false : null };
  });
  return { ip: mainIp, asn: { number: asn ? Number(asn[1]) : null, organization: asn?.[2] || '', domain: value('AS域名'), range: value('IP范围'),
      humanPercent: human ? Number(human[1]) : null, botPercent: bot ? Number(bot[1]) : null }, locations,
    isBroadcast: /广播/.test(source) ? true : /原生/.test(source) ? false : null,
    isResidential: /住宅/.test(attribute) ? true : /机房|数据中心/.test(attribute) ? false : null,
    fraudScore: score('IPPure系数'), cloudflareScore: score('Cloudflare系数'), fraudScoreLabel: scoreLabel('IPPure系数'), cloudflareScoreLabel: scoreLabel('Cloudflare系数'),
    webrtc: { addresses }, fingerprints: { modern: fingerprint('FingerprintJS (v3+)'), legacy: fingerprint('FingerprintJS (旧版)'),
      ja3: fingerprint('JA3指纹'), ja4: value('JA4指纹').match(/\b[a-z\d]+_[a-z\d]+_[a-z\d]+\b/i)?.[0] || null } };
}
function expandReport() {
  document.querySelectorAll('.expand-btn-container').forEach(node => {
    const titled = node.title ? node : node.querySelector('[title]');
    if (/^显示扩展/.test(titled?.title || '')) node.click();
  });
}
const READ_REPORT = `(${collectReport.toString()})()`;
const EXPAND_REPORT = `(${expandReport.toString()})()`;

class IpPurityReader {
  constructor({ BrowserWindow, session, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), duration = 26000 } = {}) {
    this.BrowserWindow = BrowserWindow; this.sessions = session; this.now = now; this.wait = wait; this.duration = duration;
    this.windows = new Set(); this.closed = false;
  }
  async read({ signal } = {}) {
    if (this.closed || signal?.aborted) throw new Error('Detection stopped');
    // No persist: prefix, default session, app preload or Node integration.
    this.session ||= this.sessions.fromPartition('ip-purity-' + require('node:crypto').randomUUID());
    this.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    this.session.setPermissionCheckHandler(() => false);
    const win = new this.BrowserWindow({ show: false, skipTaskbar: true, width: 1000, height: 900,
      webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, allowRunningInsecureContent: false, backgroundThrottling: false, spellcheck: false } });
    this.windows.add(win);
    const destroy = () => { if (!win.isDestroyed()) win.destroy(); };
    signal?.addEventListener('abort', destroy, { once: true });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const navigation = (event, url) => { try { if (new URL(url).origin !== new URL(SOURCE).origin) event.preventDefault(); } catch { event.preventDefault(); } };
    win.webContents.on('will-navigate', navigation); win.webContents.on('will-redirect', navigation);
    win.webContents.on('will-attach-webview', event => event.preventDefault());
    const download = event => event.preventDefault(); this.session.on('will-download', download);
    const api = this.readApi(signal);
    let report = null;
    const until = this.now() + this.duration;
    let pageTimer;
    const pageDeadline = new Promise((_, reject) => { pageTimer = setTimeout(() => { destroy(); reject(new Error('Page deadline')); }, this.duration); });
    try {
      await Promise.race([win.loadURL(SOURCE), pageDeadline]);
      while (!this.closed && !signal?.aborted && !win.isDestroyed() && this.now() < until) {
        await Promise.race([win.webContents.executeJavaScript(EXPAND_REPORT), pageDeadline]);
        report = await Promise.race([win.webContents.executeJavaScript(READ_REPORT), pageDeadline]);
        if (complete(normalizeReport(report))) break;
        await Promise.race([this.wait(600), pageDeadline]);
      }
    } catch { /* A blocked/changed official page falls back to the public API. */ }
    finally {
      clearTimeout(pageTimer); destroy(); this.windows.delete(win); signal?.removeEventListener('abort', destroy); this.session.removeListener('will-download', download);
    }
    return { report, api: await api };
  }
  async readApi(signal) {
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(abort, 10000);
    try {
      const response = await this.session.fetch(API, { method: 'GET', credentials: 'omit', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json' } });
      if (!response.ok || Number(response.headers.get('content-length')) > 65536) return null;
      const reader = response.body.getReader(); let size = 0; const chunks = [];
      try {
        while (true) {
          const { value, done } = await reader.read(); if (done) break;
          size += value.byteLength; if (size > 65536) return null;
          chunks.push(Buffer.from(value));
        }
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } finally { await reader.cancel().catch(() => {}); }
    } catch { return null; }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  close() { this.closed = true; for (const win of this.windows) if (!win.isDestroyed()) win.destroy(); this.windows.clear(); }
}
module.exports = { IpPurityReader, collectReport, expandReport, READ_REPORT, EXPAND_REPORT, API };
