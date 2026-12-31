'use strict';
const { isIP } = require('node:net');
const SOURCE = 'https://ippure.com/';
const INTERVAL = 60000;
const PROVIDERS = ['Cloudflare', 'IP2Location', 'DB-IP', 'MaxMind', 'IPInfo.io', 'Bilibili', 'IPapi.co', 'IPIP', 'IPPure API'];
const text = (value, max = 256) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const percent = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
const ip = value => typeof value === 'string' && isIP(value) ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
const asn = value => Number.isInteger(value) && value > 0 && value <= 4294967295 ? value : null;
const hash = value => typeof value === 'string' && /^[a-f0-9]{32}$/i.test(value) ? value : null;
const empty = () => ({ source: SOURCE, environment: 'widget', status: 'idle', fetchedAt: null, ip: null,
  asn: { number: null, organization: '', domain: '', range: '', humanPercent: null, botPercent: null },
  locations: [], isBroadcast: null, isResidential: null, fraudScore: null, cloudflareScore: null, fraudScoreLabel: '', cloudflareScoreLabel: '',
  webrtc: { status: 'unavailable', addresses: [] }, fingerprints: { modern: null, legacy: null, ja3: null, ja4: null } });
function normalizeReport(value) {
  const result = empty();
  if (!value || !ip(value.ip)) return result;
  result.ip = ip(value.ip);
  result.asn = { number: asn(value.asn?.number), organization: text(value.asn?.organization), domain: text(value.asn?.domain), range: text(value.asn?.range),
    humanPercent: percent(value.asn?.humanPercent), botPercent: percent(value.asn?.botPercent) };
  const seen = new Set();
  for (const entry of Array.isArray(value.locations) ? value.locations.slice(0, 16) : []) {
    if (!PROVIDERS.includes(entry?.provider) || seen.has(entry.provider) || !text(entry.text)) continue;
    seen.add(entry.provider); result.locations.push({ provider: entry.provider, text: text(entry.text),
      countryCode: /^[A-Z]{2}$/.test(entry.countryCode || '') ? entry.countryCode : '' });
  }
  result.isBroadcast = flag(value.isBroadcast); result.isResidential = flag(value.isResidential);
  result.fraudScore = percent(value.fraudScore); result.cloudflareScore = percent(value.cloudflareScore);
  result.fraudScoreLabel = result.fraudScore === null ? '' : text(value.fraudScoreLabel, 32);
  result.cloudflareScoreLabel = result.cloudflareScore === null ? '' : text(value.cloudflareScoreLabel, 32);
  const addresses = [];
  for (const entry of Array.isArray(value.webrtc?.addresses) ? value.webrtc.addresses.slice(0, 16) : []) {
    if (!ip(entry?.ip) || addresses.some(item => item.ip === entry.ip)) continue;
    addresses.push({ ip: entry.ip, location: text(entry.location), leaked: flag(entry.leaked) });
  }
  result.webrtc = { status: addresses.length ? 'complete' : 'unavailable', addresses };
  const fingerprints = value.fingerprints;
  result.fingerprints = { modern: hash(fingerprints?.modern), legacy: hash(fingerprints?.legacy), ja3: hash(fingerprints?.ja3),
    ja4: typeof fingerprints?.ja4 === 'string' && /^[a-z0-9_]{10,100}$/i.test(fingerprints.ja4) ? fingerprints.ja4 : null };
  return result;
}
function normalizeApi(value) {
  return normalizeReport({ ip: value?.ip, asn: { number: value?.asn, organization: value?.asOrganization },
    locations: [ { provider: 'IPPure API', text: [value?.country, value?.region, value?.city].filter(item => typeof item === 'string').join(', '), countryCode: value?.countryCode } ],
    isBroadcast: value?.isBroadcast, isResidential: value?.isResidential, fraudScore: value?.fraudScore });
}
function complete(value) {
  return !!(value.ip && value.asn.number && value.asn.organization && value.asn.domain && value.asn.range
    && value.asn.humanPercent !== null && value.asn.botPercent !== null
    && PROVIDERS.slice(0, 6).every(provider => value.locations.some(item => item.provider === provider))
    && value.isBroadcast !== null && value.isResidential !== null && value.fraudScore !== null && value.cloudflareScore !== null
    && value.webrtc.addresses.length && Object.values(value.fingerprints).every(Boolean));
}
function mergeReports(report, api) {
  const primary = normalizeReport(report), fallback = normalizeApi(api);
  if (!primary.ip) return fallback;
  // A changed route/proxy must never combine different exits into one report.
  if (fallback.ip !== primary.ip) return primary;
  for (const key of ['isBroadcast', 'isResidential', 'fraudScore']) if (primary[key] === null) primary[key] = fallback[key];
  if (primary.asn.number === null) primary.asn.number = fallback.asn.number;
  if (!primary.asn.organization) primary.asn.organization = fallback.asn.organization;
  if (!primary.locations.length) primary.locations = fallback.locations;
  return primary;
}
class IpPurity {
  constructor({ reader, now = Date.now, onChange = () => {}, demo = false, timeout = 35000 } = {}) {
    this.reader = reader; this.now = now; this.onChange = onChange; this.demo = demo; this.timeout = timeout;
    this.value = empty(); this.enabled = true; this.closed = false; this.nextAttempt = 0; this.generation = 0;
  }
  snapshot() { return structuredClone(this.value); }
  publicStatus() { return { status: this.value.status, fetchedAt: this.value.fetchedAt, hasResult: !!this.value.ip, complete: complete(this.value) }; }
  setEnabled(value) {
    if (this.closed || this.enabled === !!value) return;
    this.enabled = !!value;
    if (!this.enabled) { this.generation++; this.controller?.abort(); this.inFlight = null; this.value = empty(); this.onChange(); }
  }
  async refresh() {
    if (this.closed || !this.enabled) return this.snapshot();
    if (this.demo) return { ...empty(), status: 'demo' };
    if (this.inFlight) return this.inFlight;
    if (this.now() < this.nextAttempt) return this.snapshot();
    this.nextAttempt = this.now() + INTERVAL;
    const generation = ++this.generation, controller = new AbortController(); this.controller = controller;
    const timer = setTimeout(() => controller.abort(), this.timeout);
    this.value.status = 'loading'; this.onChange();
    const task = (async () => {
      try {
        const abort = new Promise((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('Detection stopped')), { once: true }));
        const raw = await Promise.race([Promise.resolve().then(() => this.reader.read({ signal: controller.signal })), abort]);
        if (this.closed || !this.enabled || generation !== this.generation) return this.snapshot();
        const value = mergeReports(raw?.report, raw?.api);
        if (!value.ip) throw new Error('No usable detection result');
        this.value = { ...value, fetchedAt: value.ip ? new Date(this.now()).toISOString() : null,
          status: !value.ip ? 'offline' : complete(value) ? 'live' : 'partial' };
      } catch {
        if (!this.closed && this.enabled && generation === this.generation) this.value.status = this.value.ip ? 'stale' : 'offline';
      } finally { clearTimeout(timer); }
      if (!this.closed && this.enabled && generation === this.generation) this.onChange();
      return this.snapshot();
    })();
    this.inFlight = task;
    try { return await task; } finally { if (this.inFlight === task) this.inFlight = null; }
  }
  close() { this.closed = true; this.generation++; this.controller?.abort(); this.reader?.close?.(); }
}
module.exports = { IpPurity, normalizeReport, normalizeApi, mergeReports, complete, empty, SOURCE, INTERVAL };
