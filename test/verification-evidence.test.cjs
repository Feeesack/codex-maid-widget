'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { beginRun, finishRun, validateReceipt } = require('../scripts/verification-evidence.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verification-evidence-中文 空格-'));
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  fs.writeFileSync(path.join(root, 'src', 'input.txt'), 'isolated fixture input');
  t.after(() => {
    const relative = path.relative(os.tmpdir(), root);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.ok(path.basename(root).startsWith('verification-evidence-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const begin = (patch = {}) => beginRun({ root, outputRoot: 'tmp/evidence', version: '1.2.3', stage: 'unit-tests', inputFiles: ['src/input.txt'], ...patch });
  const finish = (run, patch = {}) => {
    fs.writeFileSync(path.join(run.directory, 'TESTS.log'), 'synthetic tests executed', { flag: 'wx' });
    return finishRun(run, { exitCode: 0, summary: { ok: true, tests: 2 }, artifacts: ['TESTS.log'], ...patch });
  };
  const validate = (run, patch = {}) => validateReceipt({ root, receiptFile: path.join(run.directory, 'RECEIPT.json'), version: '1.2.3', stage: 'unit-tests', ...patch });
  return { root, begin, finish, validate };
}
test('new evidence binds the current version, exact sources, start identity and artifact bytes', t => {
  const h = fixture(t), run = h.begin(), result = h.finish(run);
  assert.equal(result.ok, true); assert.equal(h.validate(run).runId, run.runId);
  assert.ok(run.inputFiles.some(file => file.path === 'package.json'));
  assert.equal(result.artifacts[0].path, 'TESTS.log');
});
test('old versions and changed source inputs cannot be accepted as current passes', t => {
  const h = fixture(t); assert.throws(() => h.begin({ version: '1.2.2' }), /version/);
  const run = h.begin(); h.finish(run);
  assert.throws(() => h.validate(run, { version: '1.2.4' }), /version/);
  fs.writeFileSync(path.join(h.root, 'src/input.txt'), 'new source');
  assert.throws(() => h.validate(run), /stale/);
});
test('a source change during execution records a failed receipt rather than a fresh pass', t => {
  const h = fixture(t), run = h.begin(); fs.writeFileSync(path.join(h.root, 'src/input.txt'), 'edited during run');
  const result = h.finish(run);
  assert.equal(result.ok, false); assert.match(result.errors.join(' '), /changed/);
  assert.throws(() => h.validate(run), /stale/);
});
test('changed, missing or outside-run artifacts do not qualify', t => {
  const h = fixture(t), run = h.begin(); h.finish(run);
  fs.appendFileSync(path.join(run.directory, 'TESTS.log'), 'altered');
  assert.throws(() => h.validate(run), /artifact changed/);
  const missing = h.begin();
  const result = finishRun(missing, { exitCode: 0, summary: { ok: true }, artifacts: ['missing.log'] });
  assert.equal(result.ok, false);
  const outside = h.begin();
  assert.equal(finishRun(outside, { exitCode: 0, artifacts: ['../../package.json'] }).ok, false);
});
test('nonzero exit, summary failure and explicit failure are always failed evidence', t => {
  for (const patch of [{ exitCode: 1 }, { summary: { ok: false } }, { failure: 'synthetic assertion failure' }]) {
    const h = fixture(t), run = h.begin(), result = h.finish(run, patch);
    assert.equal(result.ok, false); assert.throws(() => h.validate(run), /did not succeed/);
    assert.equal(h.validate(run, { requireSuccess: false }).ok, false);
  }
});
test('a newer unfinished or failed attempt prevents fallback to an older passing receipt', t => {
  const h = fixture(t), first = h.begin(); h.finish(first);
  const newer = h.begin(); assert.throws(() => h.validate(first), /newer/);
  h.finish(newer, { exitCode: 1 }); assert.throws(() => h.validate(first), /newer/);
  assert.throws(() => h.validate(newer), /did not succeed/);
});
test('finishing twice cannot overwrite the first receipt or erase its failure', t => {
  const h = fixture(t), run = h.begin(); h.finish(run, { exitCode: 1 });
  const bytes = fs.readFileSync(path.join(run.directory, 'RECEIPT.json'));
  assert.throws(() => finishRun(run, { exitCode: 0, summary: { ok: true } }), /EEXIST/);
  assert.deepEqual(fs.readFileSync(path.join(run.directory, 'RECEIPT.json')), bytes);
});
test('copying or retagging a prior receipt into a new run fails identity checks', t => {
  const h = fixture(t), first = h.begin(); h.finish(first);
  const second = h.begin();
  const copied = JSON.parse(fs.readFileSync(path.join(first.directory, 'RECEIPT.json'), 'utf8'));
  copied.version = '1.2.3';
  fs.writeFileSync(path.join(second.directory, 'RECEIPT.json'), JSON.stringify(copied));
  assert.throws(() => h.validate(second), /identity mismatch/);
});
test('input traversal, absolute inputs and symlinks fail without reading external data', t => {
  const h = fixture(t);
  assert.throws(() => h.begin({ inputFiles: ['../outside.txt'] }), /traversal/);
  assert.throws(() => h.begin({ inputFiles: [path.join(h.root, 'package.json')] }), /Relative/);
  assert.throws(() => h.begin({ outputRoot: '../external-evidence' }), /traversal/);
  const target = path.join(h.root, 'src'), link = path.join(h.root, 'linked-src');
  try { fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('Symlink creation is unavailable on this host'); throw error; }
  assert.throws(() => h.begin({ inputFiles: ['linked-src/input.txt'] }), /Symlink/);
});
