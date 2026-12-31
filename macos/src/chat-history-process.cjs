'use strict';
const { fork } = require('node:child_process');
const { EventEmitter } = require('node:events');

// Keep the Mac ONNX native binding in its own process. Restarting an index
// must not depend on the binding supporting a reload in a new worker thread.
// Reuse the same worker protocol and keep project paths out of argv.
function forkHistory(file, workerData) {
  const env = {};
  for (const key of ['HOME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'TZ', 'LANG', 'LC_ALL', 'LC_CTYPE']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  const child = fork(file, [], {
    env, windowsHide: true, execArgv: [], serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const worker = new EventEmitter(), pending = new Set();
  let closing = false, failed = false;
  function fail(error) {
    if (failed) return;
    failed = true;
    if (child.connected) child.kill();
    worker.emit('error', error);
  }
  child.on('error', fail);
  child.on('message', message => {
    if (pending.delete(message.id) && !pending.size) child.channel?.unref();
    worker.emit('message', message);
  });
  child.once('exit', code => {
    if (!closing || code !== 0) fail(new Error('CHAT_HISTORY_WORKER_FAILED'));
    worker.emit('exit', code);
  });
  worker.unref = () => { child.unref(); child.channel?.unref(); };
  worker.postMessage = message => {
    if (message.method === 'close') closing = true;
    if (message.id) { pending.add(message.id); child.channel?.ref(); }
    child.send(message, error => { if (error) fail(error); });
  };
  worker.terminate = () => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGKILL');
  });
  worker.postMessage({ workerData });
  return worker;
}

module.exports = { forkHistory };
