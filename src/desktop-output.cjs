'use strict';

// A GUI may outlive the launcher that was reading its inherited stdout/stderr.
// Electron also writes IPC failures to stderr before returning them to the
// renderer. A closed logging pipe must not turn that failure into a fatal dialog.
const installed = new WeakMap();
const closedPipe = error => error?.code === 'EPIPE' || error?.code === 'ERR_STREAM_DESTROYED';

function installDesktopOutputHandlers(streams = [process.stdout, process.stderr]) {
  const outputs = [...new Set(streams)].filter(output => output && typeof output.on === 'function' && typeof output.write === 'function');
  for (const output of outputs) {
    const existing = installed.get(output);
    if (existing) { existing.users++; continue; }
    const originalWrite = output.write;
    const state = { users: 1, failure: null };
    const onError = error => {
      if (!closedPipe(error)) throw error;
      state.failure = error;
    };
    const failedWrite = (args, error) => {
      const callback = typeof args.at(-1) === 'function' ? args.at(-1) : null;
      if (callback) queueMicrotask(() => callback(error));
      return false;
    };
    function write(...args) {
      if (state.failure) return failedWrite(args, state.failure);
      try { return originalWrite.apply(this, args); }
      catch (error) {
        if (!closedPipe(error)) throw error;
        state.failure = error;
        return failedWrite(args, error);
      }
    }
    Object.assign(state, { originalWrite, write, onError });
    output.on('error', onError);
    output.write = write;
    installed.set(output, state);
  }
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    for (const output of outputs) {
      const state = installed.get(output);
      if (!state || --state.users > 0) continue;
      output.removeListener('error', state.onError);
      if (output.write === state.write) output.write = state.originalWrite;
      installed.delete(output);
    }
  };
}

module.exports = { installDesktopOutputHandlers };
