'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { IpPurity, normalizeReport, normalizeApi, mergeReports, complete, INTERVAL } = require('../src/ip-purity.cjs');
const { IpPurityReader, READ_REPORT } = require('../src/ip-purity-reader.cjs');
// No filesystem/profile functions or real transport are used by these fixtures.
const report = () => ({ ip: '203.0.113.10', asn: { number: 64496, organization: 'Example ASN', domain: 'example.test', range: '203.0.113.0 - 203.0.113.255', humanPercent: 50.94, botPercent: 49.06 },
  locations: ['Cloudflare','IP2Location','DB-IP','MaxMind','IPInfo.io','Bilibili'].map(provider => ({ provider, countryCode: 'US', text: 'Example country, Example region, Example city' })),
  isBroadcast: false, isResidential: true, fraudScore: 2, cloudflareScore: 77, fraudScoreLabel: '极度纯净', cloudflareScoreLabel: '极度风险',
  webrtc: { addresses: [{ ip: '203.0.113.10', location: 'Example city', leaked: false },{ ip: '2001:db8::1', leaked: null }] },
  fingerprints: { modern: 'a'.repeat(32), legacy: 'b'.repeat(32), ja3: 'c'.repeat(32), ja4: 't13d1516h2_8daaf6152771_806a8c22fdea' } });
test('complete report preserves screenshot fields without extension data', () => {
  const raw = { ...report(), token: 'never-forward', credentials: { secret: 'never-forward' } };
  const value = normalizeReport(raw);
  assert.equal(complete(value), true); assert.equal(value.asn.humanPercent, 50.94);
  assert.equal(value.locations.length, 6); assert.equal(value.webrtc.addresses.length, 2);
  assert.equal(value.fraudScoreLabel, '极度纯净'); assert.equal(value.cloudflareScoreLabel, '极度风险');
  assert.equal(JSON.stringify(value).includes('never-forward'), false);
});
test('invalid values cannot become safe scores, known locations, fingerprints or boolean classifications', () => {
  const raw = report(); raw.fraudScore = '0'; raw.cloudflareScore = 101; raw.isResidential = 'true'; raw.asn.number = -1;
  raw.asn.botPercent = -2; raw.locations.push({provider:'untrusted',text:'not accepted'});
  raw.webrtc.addresses.push({ip:'999.1.1.1'}); raw.fingerprints.modern = '<script>'; raw.fingerprints.ja4 = 'private path';
  const value = normalizeReport(raw);
  assert.equal(value.fraudScore,null); assert.equal(value.cloudflareScore,null); assert.equal(value.isResidential,null);
  assert.equal(value.asn.number,null); assert.equal(value.asn.botPercent,null); assert.equal(value.locations.length,6);
  assert.equal(value.webrtc.addresses.length,2); assert.equal(value.fingerprints.modern,null); assert.equal(value.fingerprints.ja4,null);
  assert.equal(complete(value),false);
});
test('public API remains a partial report and never fills different providers with one location', () => {
  const value = normalizeApi({ip:'203.0.113.10',asn:64496,asOrganization:'Example',country:'Example',city:'City',countryCode:'US',fraudScore:0,isResidential:false,isBroadcast:false});
  assert.equal(value.fraudScore,0); assert.equal(value.isResidential,false); assert.equal(value.locations.length,1);
  assert.equal(value.locations[0].provider,'IPPure API'); assert.equal(complete(value),false);
  assert.equal(normalizeApi({ip:'invalid'}).ip,null);
});
test('different exits never merge ASN, geography or risk values', () => {
  const primary = report(); primary.fraudScore = null; primary.asn.number = null;
  const merged = mergeReports(primary,{ip:'203.0.113.20',fraudScore:0,asn:64497});
  assert.equal(merged.fraudScore,null); assert.equal(merged.asn.number,null);
  const same = mergeReports(primary,{ip:primary.ip,fraudScore:0,asn:64496});
  assert.equal(same.fraudScore,0); assert.equal(same.asn.number,64496);
});
test('first refresh is on demand, coalesces, throttles and publishes only safe control metadata', async () => {
  let time=100000,calls=0,finish;
  const source = new IpPurity({now:()=>time,reader:{read:()=>{calls++;return new Promise(resolve=>{finish=resolve;});}}});
  assert.equal(calls,0); assert.equal(source.snapshot().status,'idle');
  const first=source.refresh(),second=source.refresh(); await Promise.resolve(); await Promise.resolve();
  assert.equal(calls,1); finish({report:report()}); await Promise.all([first,second]);
  assert.equal(source.snapshot().status,'live'); assert.equal(source.publicStatus().complete,true);
  assert.deepEqual(Object.keys(source.publicStatus()).sort(),['complete','fetchedAt','hasResult','status']);
  const copy=source.snapshot(); copy.asn.number=1; assert.equal(source.snapshot().asn.number,64496);
  await source.refresh(); assert.equal(calls,1); time+=INTERVAL;
  source.reader={read:async()=>{calls++;return {api:{ip:'203.0.113.10'}};}}; await source.refresh();
  assert.equal(calls,2); assert.equal(source.snapshot().status,'partial'); source.close();
});
test('disable aborts active work and discards late results', async () => {
  let finish; const source=new IpPurity({reader:{read:()=>new Promise(resolve=>{finish=resolve;})}});
  const request=source.refresh(); await Promise.resolve(); source.setEnabled(false); finish({report:report()}); await request;
  assert.equal(source.snapshot().ip,null); assert.equal(source.snapshot().status,'idle'); source.close();
});
test('errors preserve old results as stale, and timeout settles unresponsive readers', async () => {
  let now=100000;
  const source=new IpPurity({now:()=>now,reader:{read:async()=>({report:report()})}}); await source.refresh();
  now+=INTERVAL; source.reader={read:async()=>{throw Error('synthetic');}}; await source.refresh();
  assert.equal(source.snapshot().status,'stale'); assert.equal(source.snapshot().ip,'203.0.113.10'); source.close();
  const hung=new IpPurity({timeout:10,reader:{read:()=>new Promise(()=>{})}}); await hung.refresh();
  assert.equal(hung.snapshot().status,'offline'); hung.close();
});
test('empty page/API failure preserves previous report as stale', async()=>{
  let now=100000;const source=new IpPurity({now:()=>now,reader:{read:async()=>({report:report()})}});
  await source.refresh();now+=INTERVAL;source.reader={read:async()=>({report:null,api:null})};await source.refresh();
  assert.equal(source.snapshot().status,'stale');assert.equal(source.snapshot().ip,'203.0.113.10');source.close();
});
test('demo does not perform real diagnostics', async () => {
  const source=new IpPurity({demo:true,reader:{read:()=>{throw Error('must not call');}}});
  assert.equal((await source.refresh()).status,'demo'); source.close();
});
test('official-page reader uses memory-only sandbox and fixed source/API, closes its window', async () => {
  let options,partition,loaded,windowHandler,window;
  const isolated=new EventEmitter(); isolated.setPermissionRequestHandler=handler=>{let allowed;handler(null,'camera',v=>allowed=v);assert.equal(allowed,false);};
  isolated.setPermissionCheckHandler=handler=>assert.equal(handler(),false);
  isolated.fetch=async(url,options)=>{assert.equal(url,'https://my.ippure.com/v1/info');assert.equal(options.credentials,'omit');return new Response(JSON.stringify({ip:'203.0.113.10'}));};
  class Window {
    constructor(value){options=value;window=this;this.dead=false;this.webContents=new EventEmitter();this.webContents.setWindowOpenHandler=handler=>{windowHandler=handler;};this.webContents.executeJavaScript=async code=>code===READ_REPORT?report():undefined;}
    async loadURL(url){loaded=url;} isDestroyed(){return this.dead;} destroy(){this.dead=true;}
  }
  const reader=new IpPurityReader({BrowserWindow:Window,session:{fromPartition:value=>{partition=value;return isolated;}}});
  const result=await reader.read();
  assert.equal(loaded,'https://ippure.com/'); assert.equal(partition.startsWith('persist:'),false);
  assert.equal(options.webPreferences.session,isolated); assert.equal(options.webPreferences.sandbox,true);
  assert.equal(options.webPreferences.nodeIntegration,false); assert.equal(options.webPreferences.contextIsolation,true);
  assert.equal('preload' in options.webPreferences,false); assert.equal(options.show,false); assert.equal(window.isDestroyed(),true);
  assert.equal(result.report.ip,'203.0.113.10'); assert.deepEqual(windowHandler(),{action:'deny'});
  let prevented=false;window.webContents.emit('will-navigate',{preventDefault:()=>{prevented=true;}},'https://example.test/');assert.equal(prevented,true);
  assert.equal(isolated.listenerCount('will-download'),0); reader.close();
});
test('oversized public response is rejected without treating it as diagnostics', async()=>{
  const reader=new IpPurityReader();reader.session={fetch:async()=>new Response('x'.repeat(65537))};
  assert.equal(await reader.readApi(),null); reader.close();
});
test('hung official page returns successful public API before total deadline',async()=>{
  const isolated=new EventEmitter();isolated.setPermissionRequestHandler=()=>{};isolated.setPermissionCheckHandler=()=>{};
  isolated.fetch=async()=>new Response(JSON.stringify({ip:'203.0.113.10'}));
  class Window {constructor(){this.dead=false;this.webContents=new EventEmitter();this.webContents.setWindowOpenHandler=()=>{};}loadURL(){return new Promise(()=>{});}isDestroyed(){return this.dead;}destroy(){this.dead=true;}}
  const reader=new IpPurityReader({BrowserWindow:Window,session:{fromPartition:()=>isolated},duration:10});
  const source=new IpPurity({reader,timeout:1000});const value=await source.refresh();
  assert.equal(value.status,'partial');assert.equal(value.ip,'203.0.113.10');assert.equal(reader.windows.size,0);source.close();
});
