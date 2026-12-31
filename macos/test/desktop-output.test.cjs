'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');

// Only output streams are imported; no application, home-directory resolver,
// authentication reader or user data is involved in these isolated children.
// This suite also runs in a standalone macos/ source checkout.
for (const folder of ['src']) {
  const helper = path.resolve(__dirname, '..', folder, 'desktop-output.cjs');
  const { installDesktopOutputHandlers } = require(helper);
  const failure = code => Object.assign(new Error('synthetic output failure'), { code });
  test(folder + ': output handlers cover synchronous and asynchronous closed pipes without hiding unrelated errors', async () => {
    for (const code of ['EPIPE', 'ERR_STREAM_DESTROYED']) {
      for (const synchronous of [true, false]) {
        const output = new EventEmitter(); let writes = 0;
        const original = output.write = function () { assert.equal(this, output); writes++; if (synchronous) throw failure(code); return true; };
        const remove = installDesktopOutputHandlers([output]);
        if (synchronous) assert.equal(output.write('first'), false);
        else { assert.equal(output.write('first'), true); assert.doesNotThrow(() => output.emit('error', failure(code))); }
        assert.equal(output.write('after closure'), false);
        const callbackError = await new Promise(resolve => output.write('callback', resolve));
        assert.equal(callbackError.code, code); assert.equal(writes, 1);
        remove(); assert.equal(output.write, original); assert.equal(output.listenerCount('error'), 0);
      }
    }
    const output = new EventEmitter(), unexpected = failure('EIO');
    output.write = () => { throw unexpected; };
    const remove = installDesktopOutputHandlers([output]);
    assert.throws(() => output.write('data'), error => error === unexpected);
    assert.throws(() => output.emit('error', unexpected), error => error === unexpected);
    remove();
  });
  test(folder + ': multiple installations restore the original output once and preserve normal writes', () => {
    const output = new EventEmitter(), calls = [];
    const original = output.write = (...args) => { calls.push(args); return true; };
    const remove1 = installDesktopOutputHandlers([output, output]), wrapper = output.write;
    const remove2 = installDesktopOutputHandlers([output]);
    assert.equal(output.write, wrapper); assert.equal(output.listenerCount('error'), 1);
    assert.equal(output.write('normal', 'utf8'), true); assert.deepEqual(calls, [['normal', 'utf8']]);
    remove1(); remove1(); assert.equal(output.write, wrapper); assert.equal(output.listenerCount('error'), 1);
    remove2(); assert.equal(output.write, original); assert.equal(output.listenerCount('error'), 0);
  });
  test(folder + ': application entry installs output protection before Electron for both main and helper startup', () => {
    const entry = fs.readFileSync(path.resolve(__dirname, '..', folder, 'entry.cjs'), 'utf8');
    assert.ok(entry.indexOf("require('./desktop-output.cjs').installDesktopOutputHandlers()") < entry.indexOf("require('electron')"));
    assert.ok(entry.includes("process.argv.includes('--watch-codex')"));
  });
  for (const name of ['stdout', 'stderr']) {
    test(folder + ': actual closed ' + name + ' pipe does not kill an isolated background process', { timeout: 10000 }, async () => {
      const child = spawn(process.execPath, ['-e', `
        require(${JSON.stringify(helper)}).installDesktopOutputHandlers();
        const output=process[${JSON.stringify(name)}];let timer;
        output.once('error',error=>{
          clearInterval(timer);
          // Future Electron/console logging uses the same protected output.
          for(let index=0;index<10;index++)output.write('logging after closure\\n');
          process.send({handled:error.code},()=>process.exit(0));
        });
        process.on('message',()=>{timer=setInterval(()=>output.write('background output\\n'),10);});
        process.send({ready:true});
      `], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let handled;
      const completed = new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', (code, signal) => resolve({ code, signal })); });
      child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
      child.on('message', message => {
        if (message.ready) { child[name].destroy(); child.send({ write: true }); }
        if (message.handled) handled = message.handled;
      });
      const watchdog = setTimeout(() => child.kill(), 7000);
      try {
        assert.deepEqual(await completed, { code: 0, signal: null });
        assert.ok(['EPIPE', 'ERR_STREAM_DESTROYED'].includes(handled));
      } finally { clearTimeout(watchdog); if (child.exitCode === null) child.kill(); }
    });
  }
  test(folder + ': unrelated failures remain fatal in the isolated process', () => {
    const child = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(helper)}).installDesktopOutputHandlers();process.stdout.emit('error',Object.assign(new Error('unrelated output failure'),{code:'EIO'}));`], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
    assert.equal(child.status, 1); assert.match(child.stderr, /unrelated output failure/); assert.match(child.stderr, /EIO/);
  });
}
