'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {productionClosure,stageRuntimeResources,validateNativeTargets}=require('../scripts/chat-runtime-resources.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'挂件资源 独立目录 '));t.after(()=>{const target=fs.realpathSync(root);assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(target).startsWith('挂件资源 独立目录 '));fs.rmSync(target,{recursive:true,force:true});});const write=(relative,value)=>{const p=path.join(root,relative);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,typeof value==='string'?value:JSON.stringify(value));};return{root,write};}
test('portable dependency closure retains nested versions and excludes development-only packages',t=>{
 const{root,write}=fixture(t);write('package.json',{dependencies:{runtime:'1'},devDependencies:{private:'1'}});write('node_modules/runtime/package.json',{name:'runtime',version:'1',dependencies:{shared:'1'},optionalDependencies:{missing:'1'}});write('node_modules/runtime/node_modules/shared/package.json',{name:'shared',version:'1'});write('node_modules/private/package.json',{name:'private',version:'1'});
 const closure=productionClosure(root);assert.deepEqual(closure.map(x=>x.manifest.name).sort(),['runtime','shared']);assert.ok(closure.some(x=>x.relative===path.join('runtime','node_modules','shared')));
});
test('staging binds pinned model bytes, copies notices and omits extra resource files',t=>{
 const{root,write}=fixture(t);const bytes=Buffer.from('synthetic model only'),sha256=crypto.createHash('sha256').update(bytes).digest('hex');write('package.json',{version:'9.8.7',dependencies:{runtime:'1'}});write('node_modules/runtime/package.json',{name:'runtime',version:'1',license:'MIT'});write('node_modules/runtime/LICENSE','synthetic dependency notice');write('src/chat-semantic-manifest.cjs','module.exports='+JSON.stringify({files:{'onnx/model.onnx':{size:bytes.length,sha256}}}));write('resources/chat-semantic/model/onnx/model.onnx',bytes.toString());write('resources/chat-semantic/private-note.txt','must not ship');
 const destination=path.join(root,'非默认运行目录 空格','resources'),manifest=stageRuntimeResources({root,resources:destination});assert.equal(manifest.version,'9.8.7');assert.equal(manifest.modelFiles.length,1);assert.equal(fs.readFileSync(path.join(destination,'node_modules/runtime/LICENSE'),'utf8'),'synthetic dependency notice');assert.equal(fs.existsSync(path.join(destination,'chat-semantic/private-note.txt')),false);
 write('resources/chat-semantic/model/onnx/model.onnx','changed');assert.throws(()=>stageRuntimeResources({root,resources:path.join(root,'other resources')}),/mismatch/);
 assert.throws(()=>stageRuntimeResources({root,resources:destination}),/fresh/);
});
test('dependency lookup never silently imports an ancestor npm installation',t=>{
 const{root,write}=fixture(t);write('node_modules/runtime/package.json',{name:'runtime',version:'1'});write('child/package.json',{dependencies:{runtime:'1'}});assert.throws(()=>productionClosure(path.join(root,'child')),/Missing production dependency/);
});
test('native validation follows declared legacy and current ONNX N-API layouts in isolated localized paths',t=>{
 for(const version of [3,6]){
  const{root,write}=fixture(t),source=path.join(root,'定制 npm tree','onnxruntime-node');
  write(`定制 npm tree/onnxruntime-node/bin/napi-v${version}/win32/x64/onnxruntime_binding.node`,'synthetic binding');
  const deps=[{source,manifest:{name:'onnxruntime-node',binary:{napi_versions:[version]}}},{manifest:{name:'@img/sharp-win32-x64'}}];
  assert.doesNotThrow(()=>validateNativeTargets(deps,'win32','x64'));
  assert.throws(()=>validateNativeTargets(deps,'win32','arm64'),/Missing target ONNX CPU runtime: win32\/arm64/);
 }
});
test('a stale ABI directory cannot satisfy the installed ONNX package declaration',t=>{
 const{root,write}=fixture(t),source=path.join(root,'node_modules/onnxruntime-node');
 write('node_modules/onnxruntime-node/bin/napi-v3/win32/x64/onnxruntime_binding.node','stale binding');
 const deps=[{source,manifest:{name:'onnxruntime-node',binary:{napi_versions:[6]}}},{manifest:{name:'@img/sharp-win32-x64'}}];
 assert.throws(()=>validateNativeTargets(deps,'win32','x64'),/Missing target ONNX CPU runtime/);
 for(const versions of [undefined,[],['6'],['../../escape'],[0]]){
  deps[0].manifest.binary.napi_versions=versions;
  assert.throws(()=>validateNativeTargets(deps,'win32','x64'),/valid N-API binding versions/);
 }
});
test('the locked Mac runtime contains real CPU bindings and libraries for both architectures', () => {
  const root = path.resolve(__dirname, '..');
  const { machOArchitectures } = require('../scripts/verify-package.cjs');
  const { onnxRuntimeVersion } = require('../src/chat-semantic-manifest.cjs');
  const lock = require('../package-lock.json').packages;
  const ort = productionClosure(root).filter(entry => entry.manifest.name === 'onnxruntime-node');
  assert.equal(ort.length, 1);
  const { source, relative, manifest } = ort[0];
  assert.equal(manifest.version, onnxRuntimeVersion);
  assert.equal(lock['node_modules/' + relative.split(path.sep).join('/')].version, onnxRuntimeVersion);
  for (const arch of ['arm64', 'x64']) {
    for (const name of ['sharp', 'sharp-libvips']) {
      const entry = lock['node_modules/@img/' + name + '-darwin-' + arch];
      assert.ok(entry?.optional && entry.cpu.includes(arch) && entry.os.includes('darwin') && entry.integrity);
    }
    const directory = manifest.binary.napi_versions
      .map(version => path.join(source, 'bin', 'napi-v' + version, 'darwin', arch))
      .find(dir => fs.existsSync(path.join(dir, 'onnxruntime_binding.node')));
    assert.ok(directory, 'Missing ONNX CPU binding for darwin/' + arch);
    for (const name of ['onnxruntime_binding.node', 'libonnxruntime.' + manifest.version + '.dylib']) {
      const file = path.join(directory, name);
      assert.ok(fs.lstatSync(file).isFile());
      const fd = fs.openSync(file, 'r'), header = Buffer.alloc(1024);
      try {
        const length = fs.readSync(fd, header, 0, header.length, 0);
        assert.ok(machOArchitectures(header.subarray(0, length)).includes(arch), name + ' for ' + arch);
      } finally { fs.closeSync(fd); }
    }
  }
});
test('universal native validation requires both ONNX and Sharp target architectures',t=>{
 const{root,write}=fixture(t),source=path.join(root,'node_modules/onnxruntime-node');
 write('node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/onnxruntime_binding.node','arm binding');
 const deps=[{source,manifest:{name:'onnxruntime-node',binary:{napi_versions:[6]}}},{manifest:{name:'@img/sharp-darwin-arm64'}}];
 assert.throws(()=>validateNativeTargets(deps,'darwin','universal'),/Missing target ONNX CPU runtime: darwin\/x64/);
 write('node_modules/onnxruntime-node/bin/napi-v6/darwin/x64/onnxruntime_binding.node','intel binding');
 assert.throws(()=>validateNativeTargets(deps,'darwin','universal'),/Missing target Sharp runtime/);
 deps.push({manifest:{name:'@img/sharp-darwin-x64'}});
 assert.doesNotThrow(()=>validateNativeTargets(deps,'darwin','universal'));
});
test('staging preserves the installed napi-v6 binding layout without loading native code',t=>{
 const{root,write}=fixture(t),bytes=Buffer.from('isolated fake model'),sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 write('package.json',{version:'9.8.7',dependencies:{'onnxruntime-node':'1.30.0','@img/sharp-win32-x64':'1'}});
 write('node_modules/onnxruntime-node/package.json',{name:'onnxruntime-node',version:'1.30.0',binary:{napi_versions:[6]}});
 write('node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node','isolated fake native bytes');
 write('node_modules/@img/sharp-win32-x64/package.json',{name:'@img/sharp-win32-x64',version:'1'});
 write('src/chat-semantic-manifest.cjs','module.exports='+JSON.stringify({files:{'onnx/model.onnx':{size:bytes.length,sha256}}}));
 write('resources/chat-semantic/model/onnx/model.onnx',bytes.toString());
 const destination=path.join(root,'自定义盘符环境 空格','resources'),manifest=stageRuntimeResources({root,resources:destination,platform:'win32',arch:'x64'});
 assert.equal(fs.readFileSync(path.join(destination,'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node'),'utf8'),'isolated fake native bytes');
 assert.equal(fs.existsSync(path.join(destination,'node_modules/onnxruntime-node/bin/napi-v3')),false);
 assert.ok(manifest.packages.some(entry=>entry.name==='onnxruntime-node'&&entry.version==='1.30.0'));
});
