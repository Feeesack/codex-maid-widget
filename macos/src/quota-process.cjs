'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const jobs = new WeakSet();
const groupLeaders = new WeakSet();

function installedLauncher(resources = process.resourcesPath, directory = __dirname, files = fs) {
  // Only accept the companion of this packaged app. Never resolve a launcher
  // from PATH, from the user's data directory or from the current directory.
  if (!resources || !path.win32.isAbsolute(resources)
      || path.win32.relative(path.win32.join(resources, 'app.asar', 'src'), directory)) return null;
  const file = path.win32.join(resources, 'quota-launcher.exe');
  try {
    const stat = files.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() ? file : null;
  } catch { return null; }
}

function spawnQuotaProcess(invocation, options, direct = false, launcher = installedLauncher) {
  const { file, args, windowsVerbatimArguments } = invocation;
  if (!direct && process.platform === 'win32') {
    const binary = launcher();
    // Native quota arguments are fixed, single tokens. For a .cmd shim the
    // CLI resolver already prepared the entire verbatim /d /s /c command.
    if (binary && (windowsVerbatimArguments || args.every(arg => /^[^\s"]+$/.test(arg)))) {
      try {
        const child = spawn(binary, [file, args.join(' ')], options);
        jobs.add(child);
        return child;
      } catch { /* spawn itself failed before returning a process */ }
    }
  }
  if (!direct && options.detached && (process.platform === 'darwin' || process.platform === 'linux')
      && fs.existsSync('/bin/sh')) {
    // Remain the group leader until the CLI exits. At that point the shell
    // can safely signal its own group, even if the CLI exited unexpectedly.
    // No argument is interpolated into shell source or reparsed as code.
    try {
      const leader = spawn('/bin/sh', ['-c', '"$@"; kill -KILL -$$', 'quota-guard', file, ...args], options);
      groupLeaders.add(leader);
      return leader;
    } catch { /* the shell could not be spawned at all */ }
  }
  return spawn(file, args, { ...options, ...(windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
}

function isQuotaJob(child) { return jobs.has(child); }
function guardUnavailable(child) {
  if (groupLeaders.has(child)) return !child.pid;
  // 83 is emitted only before CreateProcess succeeds. A CLI's own exit
  // status (including 83) is deliberately never forwarded by the launcher.
  return jobs.has(child) && (!child.pid || child.exitCode === 83);
}

module.exports = { installedLauncher, spawnQuotaProcess, isQuotaJob, guardUnavailable };
