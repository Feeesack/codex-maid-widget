'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Discover the .NET Framework compiler installed with Windows. Do not search
// the working directory, PATH or a user-installed SDK for an executable.
function frameworkCompiler(env = process.env, files = fs) {
  const key = Object.keys(env).find(k => /^SystemRoot$/i.test(k))
    || Object.keys(env).find(k => /^windir$/i.test(k));
  const windows = key && env[key];
  if (typeof windows !== 'string' || !/^[a-z]:[\\/]/i.test(windows) || /[\0\r\n]/.test(windows))
    throw new Error('Expected an absolute Windows system directory');
  for (const family of ['Framework64', 'Framework']) {
    const base = path.win32.join(windows, 'Microsoft.NET', family);
    if (!files.lstatSync(base, { throwIfNoEntry: false })?.isDirectory()) continue;
    const folders = files.readdirSync(base, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && /^v4(?:\.\d+)+$/i.test(entry.name))
      .sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }));
    for (const folder of folders) {
      const directory = path.win32.join(base, folder.name);
      if (!['csc.exe', 'mscorlib.dll'].every(name =>
        files.lstatSync(path.win32.join(directory, name), { throwIfNoEntry: false })?.isFile())) continue;
      return path.win32.join(directory, 'csc.exe');
    }
  }
  throw new Error('Windows .NET Framework 4 compiler not available');
}

// Compile on the build host only. Pass paths as individual arguments, without
// PowerShell Add-Type, shell quoting or a temporary CodeDOM source file.
function stageQuotaLauncher({ resources, platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32') return null;
  if (!path.isAbsolute(resources)) throw new Error('Expected an absolute application resources directory');
  const file = path.join(resources, 'quota-launcher.exe');
  if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error('Refusing to reuse an existing quota launcher');
  const compiler = frameworkCompiler(env);
  const result = spawnSync(compiler, ['/nologo', '/noconfig', '/target:exe', '/platform:anycpu',
    '/optimize+', '/out:' + file, path.join(__dirname, 'quota-launcher.cs')], {
    cwd: path.dirname(compiler), windowsHide: true, timeout: 30000, encoding: 'utf8', env,
  });
  if (result.status !== 0 || !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    const detail = result.error?.code || result.stdout?.match(/\bCS\d{4}\b/)?.[0] || result.status;
    throw new Error('Failed to build the Windows quota launcher: ' + detail);
  }
  return file;
}

module.exports = { stageQuotaLauncher, frameworkCompiler };
