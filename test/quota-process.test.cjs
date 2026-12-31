'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { installedLauncher } = require('../src/quota-process.cjs');
const { stageQuotaLauncher, frameworkCompiler } = require('../scripts/build-quota-launcher.cjs');

test('POSIX quota guards preserve argv and fall back only before a shell PID was created', () => {
  const vm = require('node:vm');
  for (const platform of ['linux', 'darwin']) {
    const commands = [];
    const module = { exports: {} };
    const source = fs.readFileSync(require.resolve('../src/quota-process.cjs'), 'utf8');
    vm.runInNewContext(source, { module, process: { platform }, require(name) {
      if (name === 'node:fs') return { existsSync: file => file === '/bin/sh' };
      if (name === 'node:path') return path;
      if (name === 'node:child_process') return { spawn(file, args) {
        commands.push([file, ...args]);
        return {};
      } };
      throw Error('unexpected dependency');
    } });
    const { spawnQuotaProcess, guardUnavailable } = module.exports;
    const invocation = { file: '/tmp/本地 CLI & $(fixture)/codex', args: ['app-server', '--listen', 'stdio://'] };
    const options = { detached: true };
    const shell = spawnQuotaProcess(invocation, options);
    assert.equal(commands[0][0], '/bin/sh');
    assert.deepEqual(commands[0].slice(4), [invocation.file, ...invocation.args]);
    assert.equal(guardUnavailable(shell), true);
    const cli = spawnQuotaProcess(invocation, options, true);
    assert.deepEqual(commands[1], [invocation.file, ...invocation.args]);
    assert.equal(guardUnavailable(cli), false);
    Object.assign(shell, { pid: 555, exitCode: 83 });
    assert.equal(guardUnavailable(shell), false);
  }
});

test('quota launcher discovery only uses a regular file alongside the packaged archive', () => {
  const resources = 'R:\\程序 & 挂件\\resources';
  const directory = path.win32.join(resources, 'app.asar', 'src');
  const expected = path.win32.join(resources, 'quota-launcher.exe');
  const files = { lstatSync(file) {
    assert.equal(file, expected);
    return { isFile: () => true, isSymbolicLink: () => false };
  } };
  assert.equal(installedLauncher(resources, directory, files), expected);
  assert.equal(installedLauncher(resources, 'S:\\source\\src', files), null);
  assert.equal(installedLauncher('resources', directory, files), null);
  assert.equal(installedLauncher(resources, directory, { lstatSync() { throw Error('absent'); } }), null);
  assert.equal(installedLauncher(resources, directory, {
    lstatSync() { return { isFile: () => true, isSymbolicLink: () => true }; },
  }), null);
  assert.equal(stageQuotaLauncher({ platform: 'linux' }), null);
});

test('build-time compiler discovery uses a verified framework folder on the selected system drive', () => {
  const windows = 'R:\\定制 系统', base = path.win32.join(windows, 'Microsoft.NET', 'Framework');
  const file = path.win32.join(base, 'v4.2.9', 'csc.exe');
  const files = {
    lstatSync(name) {
      if (name === base) return { isDirectory: () => true };
      if (name === file || name === path.win32.join(base, 'v4.2.9', 'mscorlib.dll')) return { isFile: () => true };
    },
    readdirSync(directory) {
      assert.equal(directory, base);
      return ['v4.2.10', 'v4.2.9', 'v2.0', 'not-a-version'].map(name => ({ name, isDirectory: () => true }));
    },
  };
  assert.equal(frameworkCompiler({ WINDIR: windows, PATH: 'Q:\\other' }, files), file);
  assert.throws(() => frameworkCompiler({ SystemRoot: 'relative' }, files), /absolute/);
  assert.throws(() => frameworkCompiler({ SystemRoot: 'S:\\system' }, files), /compiler not available/);
});

const fixture = String.raw`
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { FIXTURE, MARKER, GIT_FIXTURE, OUTCOME } = process.env;
setTimeout(() => process.exit(2), 30000);
if (process.argv[2] === 'leaf') {
  // Optional offline Git process on an open input pipe. hash-object without
  // -w does not create an object or require a repository.
  const git = GIT_FIXTURE && spawn(GIT_FIXTURE, ['--no-optional-locks', 'hash-object', '--stdin'],
    { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  fs.writeFileSync(MARKER, JSON.stringify([process.pid, ...(git ? [git.pid] : [])]));
  setInterval(() => { if (!fs.existsSync(MARKER)) process.exit(0); }, 20);
  return;
}
const args = process.argv.slice(process.argv.indexOf('app-server'));
if (args.join(' ') !== 'app-server --listen stdio:// -c analytics.enabled=false -c features.plugins=false')
  process.exit(3);
if (process.env.CODEX_HOME !== process.env.HOME) process.exit(4);
const leaf = spawn(process.execPath, [FIXTURE, 'leaf'],
  { stdio: 'ignore', windowsHide: true, detached: process.platform === 'win32' });
require('node:readline').createInterface({input: process.stdin}).on('line', async line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') {
    while (!fs.existsSync(MARKER)) await new Promise(resolve => setTimeout(resolve, 20));
    process.stdout.write(JSON.stringify({ id: m.id, result: {} }) + '\n');
  } else if (m.method === 'account/read') {
    if (OUTCOME === 'exit') process.exit(83);
    if (OUTCOME === 'timeout') return;
    process.stdout.write(JSON.stringify({ id: m.id, result: { name: '中文回复' } }) + '\n');
  }
});
`;

function alive(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

async function waitGone(pids) {
  for (let i = 0; i < 120 && pids.some(alive); i++) await delay(25);
  assert.equal(pids.some(alive), false, 'owned child still running');
}

test('quota launchers reclaim early-exit, shutdown and timeout descendants; unrelated jobs stay live', {
  skip: !['darwin', 'linux', 'win32'].includes(process.platform), timeout: 60000,
}, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), '额度 & helper '));
  let other;
  t.after(async () => {
    if (other?.pid) {
      other.kill();
      await waitGone([other.pid]);
    }
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 6 });
  });
  const env = { HOME: root, USERPROFILE: root, TEMP: root, TMP: root, TMPDIR: root,
    APPDATA: root, LOCALAPPDATA: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root,
    CODEX_HOME: root, CODEX_MAID_HOME: root, PATH: root, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(root, 'empty.gitconfig'), GIT_CEILING_DIRECTORIES: root,
    FIXTURE: path.join(root, '脚本 & quota.cjs'), NODE_EXE: process.execPath };
  for (const key of ['SystemRoot', 'windir', 'ComSpec']) if (process.env[key]) env[key] = process.env[key];
  if (process.env.MAID_QUOTA_TEST_GIT) {
    assert.ok(path.isAbsolute(process.env.MAID_QUOTA_TEST_GIT));
    env.GIT_FIXTURE = process.env.MAID_QUOTA_TEST_GIT;
  }
  const windows = process.platform === 'win32';
  const launcher = stageQuotaLauncher({ resources: root, env });
  const shim = path.join(root, '中文 & codex.cmd');
  fs.writeFileSync(env.FIXTURE, fixture);
  fs.writeFileSync(shim, '@echo off\r\n"%NODE_EXE%" "%FIXTURE%" %*\r\n');
  other = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 50000)'],
    { stdio: 'ignore', windowsHide: true, env, cwd: root });
  for (const variant of ['..', '../macos']) {
    const { ReadOnlyAppServer } = require(variant + '/src/codex-data.cjs');
    const { codexCommandInvocation } = require(variant + '/src/codex-cli.cjs');
    const { spawnQuotaProcess, isQuotaJob } = require(variant + '/src/quota-process.cjs');
    for (const mode of ['control', 'early', 'shutdown', 'timeout', ...(windows ? ['shim', 'unavailable'] : [])]) {
      const marker = path.join(root, 'leaf');
      const natural = ['control', 'early', 'shim'].includes(mode);
      const launches = [];
      let guard;
      const server = new ReadOnlyAppServer({
        codexPath: mode === 'shim' ? shim : process.execPath, codexHome: root,
        env: { ...env, MARKER: marker, OUTCOME: natural ? 'exit' : mode },
        spawn(file, args, options, direct) {
          const invocation = mode === 'shim' ? codexCommandInvocation(file, args, { env })
            : { file, args: ['-e', 'require(process.env.FIXTURE)', '--', ...args] };
          launches.push(direct);
          options.cwd = root;
          if (mode === 'control') return spawn(file, invocation.args, options);
          guard = spawnQuotaProcess(invocation, options, direct, () => mode === 'unavailable'
            ? path.join(root, 'missing.exe') : launcher);
          return guard;
        },
      });
      try {
        await server.connect();
        if (windows && mode !== 'control') assert.equal(isQuotaJob(guard), mode !== 'unavailable');
        const pids = JSON.parse(fs.readFileSync(marker, 'utf8'));
        assert.ok(pids.every(alive));
        if (natural) await assert.rejects(server.request('account/read'), { code: 'EXIT' });
        else if (mode === 'timeout') await assert.rejects(server.request('account/read', {}, 150), { code: 'TIMEOUT' });
        else assert.equal((await server.request('account/read')).name, '中文回复');
        await server.close();
        if (mode === 'control') {
          await delay(180);
          assert.ok(pids.every(alive), 'negative control must leave the leaf alive');
          fs.unlinkSync(marker);
        }
        await waitGone(pids);
        assert.ok(alive(other.pid));
        assert.deepEqual(launches, mode === 'unavailable' ? [false, true] : [false]);
      } catch (error) {
        t.diagnostic(variant + ' ' + mode);
        throw error;
      } finally {
        await server.close();
        fs.rmSync(marker, { force: true });
      }
    }
  }
});
