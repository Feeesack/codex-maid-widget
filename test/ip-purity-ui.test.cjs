'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

// Only renderer DOM and IPC doubles run. No main module, host profile, data-home
// resolver, account reader, network or real fingerprinting is loaded.
class Element {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.style = {}; this.attributes = {}; this.events = {}; this.scrollTop = 0; this.className = ''; this.ownText = ''; this.classList = { toggle: (name, value) => { const names = new Set(this.className.split(' ').filter(Boolean)); value ? names.add(name) : names.delete(name); this.className = [...names].join(' '); } }; }
  append(...nodes) { this.children.push(...nodes); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  get textContent() { return this.ownText + this.children.map(node => node.textContent).join(''); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, callback, options) { this.events[name] = { callback, options }; }
  contains(target) { return target === this || this.children.some(child => child.contains(target)); }
}
const walk = element => [element, ...element.children.flatMap(walk)];
function harness(folder = '') {
  const base = path.join(__dirname, '..', folder, 'src');
  const ids = ['ipPurity-view', 'ip-purity-scroll', 'ip-purity-content', 'ip-purity-status', 'ip-purity-refresh', 'ip-purity-source'];
  const nodes = new Map(ids.map(id => [id, new Element()])), document = { getElementById: id => nodes.get(id), createElement: tag => new Element(tag) };
  nodes.get('ipPurity-view').append(nodes.get('ip-purity-scroll'), nodes.get('ip-purity-status'), nodes.get('ip-purity-refresh'), nodes.get('ip-purity-source'));
  nodes.get('ip-purity-scroll').append(nodes.get('ip-purity-content'));
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(base, 'i18n.js'), 'utf8'), context); context.window.MaidI18n = context.MaidI18n;
  vm.runInContext(fs.readFileSync(path.join(base, 'i18n-widget.js'), 'utf8'), context);
  let calls = 0, sourceCalls = 0;
  const maid = { refreshIpPurity: async () => { calls++; return {status:'live',ip:'192.0.2.1'}; }, openIpPuritySource: async () => { sourceCalls++; } };
  const controller = require(path.join(base, 'ip-purity-view.js')).mount({ document, maid, t: (...args) => context.MaidI18n.t(...args), locale: () => context.MaidI18n.getLocale() });
  const value = label => walk(nodes.get('ip-purity-content')).find(item => item.className === 'ip-purity-row' && item.children[0].textContent === label)?.children[1].textContent;
  return { controller, document, nodes, maid, value, language: value => context.MaidI18n.setLocale(value), calls: () => calls, sourceCalls: () => sourceCalls };
}
const data = {status:'live',fetchedAt:'2026-11-05T03:00:00Z',ip:'192.0.2.8',asn:{number:64500,organization:'Example Network',domain:'example.net',range:'192.0.2.0 - 192.0.2.255',humanPercent:50.94,botPercent:49.06},locations:['Cloudflare','IP2Location','DB-IP','MaxMind','IPInfo.io','Bilibili'].map(provider=>({provider,countryCode:'US',text:'United States, California, Los Angeles'})),isBroadcast:false,isResidential:true,fraudScore:2,cloudflareScore:77,webrtc:{status:'complete',addresses:[{ip:'192.0.2.8',location:'Los Angeles',leaked:false},{ip:'2001:db8:8:9::10',leaked:true}]},fingerprints:{modern:'a'.repeat(32),legacy:'b'.repeat(32),ja3:'c'.repeat(32),ja4:'t13d1516h2_012345678901_012345678901'}};

for (const folder of ['', 'macos']) {
  const platform = folder || 'Windows';
  test(`${platform}: all screenshot fields render, including literal remote text and long addresses`, () => {
    const h = harness(folder); h.controller.render(data);
    assert.equal(h.value('IP'), data.ip); assert.equal(h.value('ASN'), 'AS64500 · Example Network');
    assert.equal(h.value('AS域名'), 'example.net'); assert.match(h.value('IP范围'), /192\.0\.2\.255/);
    assert.equal(h.value('人机流量比'), 'human 50.94% · bot 49.06%');
    for (const provider of ['Cloudflare','IP2Location','DB-IP','MaxMind','IPInfo.io','Bilibili']) assert.match(h.value(provider), /Los Angeles/);
    assert.equal(h.value('IP来源'), '原生IP'); assert.equal(h.value('IP属性'), '住宅IP');
    assert.equal(h.value('IPPure系数'), '2%'); assert.equal(h.value('Cloudflare系数'), '77%');
    assert.match(h.value('WebRTC泄露'), /2001:db8:8:9::10 · 疑似泄露/);
    assert.equal(h.value('FingerprintJS (v3+)'), data.fingerprints.modern); assert.equal(h.value('FingerprintJS (旧版)'), data.fingerprints.legacy);
    assert.equal(h.value('JA3指纹'), data.fingerprints.ja3); assert.equal(h.value('JA4指纹'), data.fingerprints.ja4);
    h.controller.render({...data,fraudScoreLabel:'极度纯净',cloudflareScoreLabel:'极度风险'});
    assert.equal(h.value('IPPure系数'),'2% · 极度纯净');assert.equal(h.value('Cloudflare系数'),'77% · 极度风险');
    h.controller.render({...data,asn:{organization:'<img src=x onerror=alert(1)>'}});
    assert.equal(h.value('ASN'), '<img src=x onerror=alert(1)>');
    assert.equal(walk(h.nodes.get('ip-purity-content')).some(node => node.tagName === 'img'), false);
  });
  test(`${platform}: missing data and zero scores remain distinct, extra providers retain scroll and translations`, () => {
    const h = harness(folder); h.nodes.get('ip-purity-scroll').scrollTop = 240;
    h.controller.render({...data,status:'partial',locations:[{provider:'IPapi.co',countryCode:'US',text:'Example location'}],fraudScore:0,cloudflareScore:NaN,isBroadcast:null,isResidential:undefined});
    assert.equal(h.value('IPPure系数'), '0%'); assert.equal(h.value('Cloudflare系数'), '未取得'); assert.equal(h.value('IP来源'), '未取得');
    assert.equal(h.value('Cloudflare'), '未提供'); assert.match(h.value('IPapi.co'), /Example location/);
    const rows = walk(h.nodes.get('ip-purity-content')).length;
    h.language('en'); h.controller.render({...data,status:'partial',locations:[{provider:'IPapi.co',text:'Example location'}]});
    assert.equal(h.nodes.get('ip-purity-scroll').scrollTop, 240); assert.equal(walk(h.nodes.get('ip-purity-content')).length, rows);
    assert.equal(h.value('IP origin'), 'Native IP'); assert.equal(h.value('FingerprintJS (legacy)'), data.fingerprints.legacy);
    assert.doesNotMatch(h.nodes.get('ip-purity-content').textContent, /[\u3400-\u9fff]/);
    assert.equal(h.calls(), 0, 'state rendering and language changes never make network requests');
  });
  test(`${platform}: first visit is deduplicated, authoritative broadcasts beat late IPC, and offline retains old results`, async () => {
    const h = harness(folder); let resolve;
    h.maid.refreshIpPurity = () => { h.maid.requestCount = (h.maid.requestCount || 0) + 1; return new Promise(done => { resolve = done; }); };
    h.controller.setVisible(false); assert.equal(h.maid.requestCount, undefined);
    h.controller.setVisible(true); h.controller.setVisible(true); const redundant = h.controller.refresh();
    assert.equal(h.maid.requestCount, 1); assert.equal(h.nodes.get('ip-purity-refresh').disabled, true);
    h.controller.render(data); resolve({status:'live',ip:'192.0.2.99'}); await redundant; await new Promise(setImmediate);
    assert.equal(h.value('IP'), data.ip); assert.equal(h.nodes.get('ip-purity-refresh').disabled, false);
    h.controller.setVisible(false); h.controller.setVisible(true); assert.equal(h.maid.requestCount, 1);
    h.controller.setVisible(false); h.controller.render({status:'idle'});
    h.controller.setVisible(true); assert.equal(h.maid.requestCount, 2, 'returning after the service reset starts a fresh check');
    h.controller.render(data); resolve(data); await new Promise(setImmediate);
    h.maid.refreshIpPurity = async () => { throw Error('isolated transport failure'); }; await h.controller.refresh();
    assert.equal(h.value('IP'), data.ip); assert.match(h.nodes.get('ip-purity-status').textContent, /上次结果/);
  });
  test(`${platform}: page events preserve native scrolling, selection and source action without bubble propagation`, async () => {
    const h = harness(folder), view = h.nodes.get('ipPurity-view');
    for (const name of ['pointerdown','click','wheel']) { let stopped = false; view.events[name].callback({stopPropagation(){stopped=true;},preventDefault(){assert.fail('native scrolling and selection must remain enabled');}}); assert.equal(stopped, true); }
    assert.equal(view.events.wheel.options.passive, true);
    h.nodes.get('ip-purity-source').events.click.callback({stopPropagation(){}}); await Promise.resolve(); assert.equal(h.sourceCalls(), 1);
  });
  test(`${platform}: both risk scales retain every threshold and repeated updates never duplicate them`, () => {
    const h = harness(folder), descendants = () => walk(h.nodes.get('ip-purity-content'));
    h.controller.render(data);
    const ticks = descendants().filter(node => node.className === 'ip-purity-score-tick');
    assert.equal(ticks.length, 14);
    for (const start of [0, 7]) {
      assert.deepEqual(ticks.slice(start, start + 7).map(node => node.children[0].textContent), ['0','15','25','40','50','70','100']);
      assert.deepEqual(ticks.slice(start, start + 7).map(node => node.style.left), ['0%','15%','25%','40%','50%','70%','100%']);
      assert.deepEqual(ticks.slice(start, start + 7).map(node => node.attributes['data-lane']), ['upper','lower','upper','lower','upper','lower','upper']);
      assert.equal(ticks[start].attributes['data-edge'], 'start');
      assert.equal(ticks[start + 6].attributes['data-edge'], 'end');
    }
    h.controller.render({status:'loading'}); h.language('en'); h.controller.render(data);
    assert.equal(descendants().filter(node => node.className === 'ip-purity-score-tick').length, 14);
  });
  test(`${platform}: existing page preferences append IP purity and retain custom settings`, () => {
    const {sanitize} = require(path.join(__dirname,'..',folder,'src/settings.cjs'));
    const order=['week','phrase','quota','conversation','lastTurn','accounts','today','resetForecast'];
    const next=sanitize({mode:'today',defaultBubblePage:'week',bubblePageOrder:order,bubbleHiddenPages:['phrase','accounts'],characterPath:'E:\\自定义 数据\\形象.png',phrases:['保留台词'],sound:false});
    assert.deepEqual(next.bubblePageOrder,[...order,'ipPurity']); assert.deepEqual(next.bubbleHiddenPages,['phrase','accounts']);
    assert.equal(next.defaultBubblePage,'week');assert.equal(next.mode,'today');assert.equal(next.characterPath,'E:\\自定义 数据\\形象.png');assert.deepEqual(next.phrases,['保留台词']);assert.equal(next.sound,false);
    assert.equal(sanitize({...next,mode:'ipPurity',defaultBubblePage:'ipPurity'}).defaultBubblePage,'ipPurity');
  });
}

for (const folder of ['', 'macos']) {
  test(`${folder || 'Windows'}: only the content uses an inset mask so the complete outline remains visible`, () => {
    const css = fs.readFileSync(path.join(__dirname, '..', folder, 'src', 'widget.css'), 'utf8');
    const pageCss = fs.readFileSync(path.join(__dirname, '..', folder, 'src', 'ip-purity-view.css'), 'utf8');
    const bubble = css.match(/\.bubble\{([^}]+)\}/)[1];
    const content = css.match(/\.bubble-content\{([^}]+)\}/)[1];
    assert.doesNotMatch(bubble, /clip-path|mask-image/);
    assert.match(bubble, /overflow:visible/);
    assert.match(content, /position:absolute;inset:0/);
    assert.match(content, /padding:25px 40px 23px/);
    assert.match(content, /mask-image:url\('bubble-content-mask\.svg'\)/);
    const html = fs.readFileSync(path.join(__dirname, '..', folder, 'src', 'index.html'), 'utf8');
    const outline = html.match(/<path d="([^"]+)"[^>]+stroke-width="5"/)[1];
    for (const file of ['bubble-content-mask.svg', 'bubble-content-mask-mirrored.svg']) {
      const mask = fs.readFileSync(path.join(__dirname, '..', folder, 'src', file), 'utf8');
      assert.equal(mask.match(/ d="([^"]+)"/)[1], outline, 'mask follows the original outline geometry');
      assert.match(mask, /stroke="black" stroke-width="6"/);
      assert.match(mask, /mask-type:luminance/);
      assert.equal(mask.includes('transform="translate(354 0) scale(-1 1)"'), file.includes('mirrored'));
    }
    assert.match(pageCss, /\.ip-purity-view\{[^}]*width:100%[^}]*overflow:hidden/);
    assert.match(pageCss, /\.ip-purity-scroll\{[^}]*width:100%[^}]*scrollbar-gutter:stable/);
  });
}
