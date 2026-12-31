'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { build } = require('../../scripts/build.cjs');
const { checkVersions } = require('../check-versions.cjs');

const root = path.resolve(__dirname, '../..');
const name = 'codex-maid-widget';
const desktopId = 'io.github.feeesack.CodexMaidWidget';

function control(version, size) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(size) || size < 1) throw new Error('Invalid package metadata');
  return [
    'Package: ' + name,
    'Version: ' + version + '~rc1',
    'Architecture: amd64',
    'Section: utils',
    'Priority: optional',
    'Maintainer: ' + require('../../package.json').author,
    'Homepage: https://github.com/Feeesack/codex-maid-widget',
    'Installed-Size: ' + size,
    'Depends: apparmor (>= 4.0~), libc6 (>= 2.35), libasound2t64, libatspi2.0-0t64, libgtk-3-0t64, ' +
      'libnss3, libnspr4, libgbm1, libdrm2, libx11-xcb1, libxss1, libxtst6, libxkbcommon0, libstdc++6, libudev1, libnotify4',
    'Recommends: fonts-noto-cjk, xwayland',
    'Description: Desktop companion for Codex quota and local usage',
    ' Standalone X11 or XWayland widget with synthetic demo mode.',
    '',
  ].join('\n');
}

// Ubuntu Base omits ordinary /usr/share/doc files. The Debian copyright
// path is retained on minimal installations as well as full desktops.
function copyright(app) {
  const runtime = path.join(app, 'resources', 'node_modules');
  const onnx = JSON.parse(fs.readFileSync(path.join(runtime, 'onnxruntime-node', 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(onnx.version)) throw new Error('Invalid ONNX Runtime version');
  const content = [
    'Codex Maid Widget contributors',
    'Source: https://github.com/Feeesack/codex-maid-widget',
    'Contact: https://github.com/Feeesack/codex-maid-widget/issues',
    'Chromium notices: /opt/codex-maid-widget/LICENSES.chromium.html',
    'Dependency inventory: /opt/codex-maid-widget/resources/chat-runtime-resources.json',
    'ONNX Runtime: https://github.com/microsoft/onnxruntime/blob/v' + onnx.version + '/ThirdPartyNotices.txt',
  ];
  const files = ['LICENSE', 'NOTICE', 'ARTWORK_LICENSE.md', 'licenses/CC-BY-4.0.txt',
    'licenses/DSH-MIT.txt', 'licenses/hugeicons-LICENSE.txt', 'licenses/multilingual-e5-MIT.txt',
    'src/vendor/motion/LICENSE.md', 'src/vendor/sortable/LICENSE'];
  for (const [label, file] of [
    ...files.map(file => [file, path.join(root, file)]),
    ['Electron', path.join(app, 'LICENSE')],
    ['ONNX Runtime ' + onnx.version, path.join(__dirname, 'onnxruntime-MIT.txt')],
    ['Sharp', path.join(runtime, 'sharp/LICENSE')],
    ['Transformers.js', path.join(runtime, '@huggingface/transformers/LICENSE')],
  ]) content.push('\n--- ' + label + ' ---\n', fs.readFileSync(file, 'utf8'));
  return content.join('\n') + '\n';
}

// Electron archives may carry writable runtime libraries and locale files.
// dpkg sets ownership, but keeps their permission bits from the staging tree.
function normalizeAppPermissions(target, fileSystem = fs) {
  const stat = fileSystem.lstatSync(target);
  if (stat.isDirectory()) {
    fileSystem.chmodSync(target, 0o755);
    for (const child of fileSystem.readdirSync(target)) {
      normalizeAppPermissions(path.join(target, child), fileSystem);
    }
  } else if (stat.isFile() && stat.nlink === 1) {
    fileSystem.chmodSync(target, (stat.mode & 0o111) ? 0o755 : 0o644);
  } else {
    throw new Error('Unexpected link or special file in Ubuntu application');
  }
}

async function buildDeb() {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Use an Ubuntu or Linux x64 build host');
  const version = checkVersions({ root });
  const out = path.join(root, 'release', 'linux');
  fs.mkdirSync(out, { recursive: true });
  const stage = fs.mkdtempSync(path.join(out, '.stage-'));
  const pkg = path.join(stage, 'package');
  const install = (source, relative, mode = 0o644) => {
    const target = path.join(pkg, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    fs.chmodSync(target, mode);
  };
  try {
    const portable = await build({ out: path.join(stage, 'portable'), platform: 'linux' });
    const app = path.join(pkg, 'opt', name);
    fs.mkdirSync(path.dirname(app), { recursive: true });
    fs.renameSync(portable, app);
    normalizeAppPermissions(app);
    for (const binary of [name, 'chrome-sandbox']) {
      fs.chmodSync(path.join(app, binary), 0o755);
    }
    fs.mkdirSync(path.join(pkg, 'usr/bin'), { recursive: true });
    fs.symlinkSync('../../opt/' + name + '/' + name, path.join(pkg, 'usr/bin', name));
    install(path.join(__dirname, desktopId + '.desktop'), 'usr/share/applications/' + desktopId + '.desktop');
    for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
      install(path.join(root, 'assets/icons/app-' + size + '.png'),
        'usr/share/icons/hicolor/' + size + 'x' + size + '/apps/' + desktopId + '.png');
    }
    const docs = path.join(pkg, 'usr/share/doc', name);
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(path.join(docs, 'copyright'), copyright(app), { mode: 0o644 });
    install(path.join(__dirname, name + '.apparmor'), 'etc/apparmor.d/' + name);
    for (const file of ['postinst', 'prerm']) install(path.join(__dirname, file), 'DEBIAN/' + file, 0o755);
    fs.writeFileSync(path.join(pkg, 'DEBIAN/conffiles'), '/etc/apparmor.d/' + name + '\n');
    const size = parseInt(execFileSync('du', ['--apparent-size', '-sk', pkg], { encoding: 'utf8' }), 10);
    fs.writeFileSync(path.join(pkg, 'DEBIAN/control'), control(version, size));
    const filename = name + '_' + version + '~rc1_amd64.deb';
    const built = path.join(stage, filename);
    execFileSync('dpkg-deb', ['--root-owner-group', '-Zzstd', '-z7', '--threads-max=2', '--build', pkg, built], { stdio: 'inherit' });
    const digest = createHash('sha256');
    for await (const bytes of fs.createReadStream(built)) digest.update(bytes);
    fs.writeFileSync(built + '.sha256', digest.digest('hex') + '  ' + filename + '\n');
    for (const suffix of ['', '.sha256']) fs.renameSync(built + suffix, path.join(out, filename + suffix));
    console.log('Ubuntu x64 candidate: ' + path.join(out, filename));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (require.main === module) {
  process.umask(0o022);
  buildDeb().catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { buildDeb, control, desktopId, normalizeAppPermissions };
