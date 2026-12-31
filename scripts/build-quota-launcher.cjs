'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { powershellExecutable } = require('../src/windows-system.cjs');

// Compile once, on the Windows build host. Never invoke a compiler or a
// PowerShell script from the installed widget's quota polling path.
function stageQuotaLauncher({ resources, platform = process.platform, env = process.env } = {}) {
  if (platform !== 'win32') return null;
  if (!path.isAbsolute(resources)) throw new Error('Expected an absolute application resources directory');
  const file = path.join(resources, 'quota-launcher.exe');
  if (fs.existsSync(file)) throw new Error('Refusing to reuse an existing quota launcher');
  const powershell = powershellExecutable(env);
  if (!path.win32.isAbsolute(powershell)) throw new Error('Cannot resolve system Windows PowerShell');
  const result = spawnSync(powershell, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:MAID_QUOTA_SOURCE)) -OutputAssembly $env:MAID_QUOTA_OUTPUT -OutputType ConsoleApplication",
  ], { windowsHide: true, timeout: 30000, encoding: 'utf8',
    env: { ...env, MAID_QUOTA_SOURCE: path.join(__dirname, 'quota-launcher.cs'), MAID_QUOTA_OUTPUT: file } });
  if (result.status !== 0 || !fs.statSync(file, { throwIfNoEntry: false })?.isFile())
    throw new Error('Failed to build the Windows quota launcher: ' + (result.error?.code || result.stderr || result.status));
  return file;
}

module.exports = { stageQuotaLauncher };
