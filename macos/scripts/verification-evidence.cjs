'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeNew = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const slash = value => value.split(path.sep).join('/');
function checked(root, value, { absolute = false, missing = false } = {}) {
  assert(typeof value === 'string' && value && !/[\0\r\n]/.test(value), 'Invalid evidence path');
  assert(absolute || !path.isAbsolute(value) && !path.win32.isAbsolute(value), 'Relative input path required');
  assert(!value.replaceAll('\\', '/').split('/').includes('..'), 'Parent path traversal denied');
  const file = path.resolve(root, value), relative = path.relative(root, file);
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Evidence path escaped its root');
  for (let current = root, parts = relative.split(path.sep), index = 0; index < parts.length; index++) {
    current = path.join(current, parts[index]);
    if (!fs.existsSync(current)) { assert(missing, 'Evidence input is missing'); break; }
    assert(!fs.lstatSync(current).isSymbolicLink(), 'Symlink evidence path denied');
  }
  return file;
}
function canonicalRoot(root, version) {
  const absolute = path.resolve(root);
  assert(!fs.lstatSync(absolute).isSymbolicLink(), 'Symlink root denied');
  const canonical = fs.realpathSync(absolute);
  assert(read(checked(canonical, 'package.json')).version === version, 'Source version does not match evidence');
  return canonical;
}
function snapshot(root, inputFiles) {
  const names = [...new Set(inputFiles.map(item => typeof item === 'string' ? item : item.path))].sort();
  const files = names.map(name => {
    const file = checked(root, name); assert(fs.statSync(file).isFile(), 'Evidence input must be a file');
    const bytes = fs.readFileSync(file); return { path: slash(path.relative(root, file)), bytes: bytes.length, sha256: sha(bytes) };
  });
  return { inputFiles: files, inputsHash: sha(JSON.stringify(files)) };
}
function starts(root, outputRoot, stage, version) {
  const runs = checked(root, path.join(outputRoot, 'runs'));
  return fs.readdirSync(runs).filter(name => name.startsWith(stage + '-')).map(name => {
    const file = checked(root, path.join(outputRoot, 'runs', name, 'START.json'));
    const start = read(file);
    assert(start.runId && start.stage === stage && start.sequence > 0, 'Malformed evidence START');
    return start;
  }).filter(start => start.version === version);
}
function beginRun({ root, outputRoot, version, stage, inputFiles }) {
  root = canonicalRoot(root, version);
  assert(/^[a-z][a-z0-9-]{0,63}$/.test(stage), 'Invalid evidence stage');
  const output = checked(root, outputRoot, { absolute: true, missing: true });
  outputRoot = slash(path.relative(root, output));
  const runs = checked(root, path.join(outputRoot, 'runs'), { missing: true }); fs.mkdirSync(runs, { recursive: true });
  const prior = starts(root, outputRoot, stage, version);
  const inputs = snapshot(root, ['package.json', ...inputFiles]);
  const runId = crypto.randomUUID(), directory = path.join(runs, stage + '-' + runId);
  fs.mkdirSync(directory);
  const run = { schemaVersion: 1, runId, version, stage, root, outputRoot, directory,
    sequence: Math.max(0, ...prior.map(start => start.sequence)) + 1, startedAt: new Date().toISOString(),
    ...inputs };
  writeNew(path.join(directory, 'START.json'), run); return run;
}
function loadStart(root, directory) {
  const file = checked(root, path.join(directory, 'START.json'), { absolute: true });
  const start = read(file);
  assert(start.schemaVersion === 1 && /^[a-f0-9-]{36}$/i.test(start.runId) && Number.isInteger(start.sequence), 'Invalid evidence schema');
  assert(start.root === root && path.resolve(start.directory) === directory, 'Evidence START belongs to another location');
  const expected = checked(root, path.join(start.outputRoot, 'runs', start.stage + '-' + start.runId));
  assert(expected === directory, 'Evidence run directory identity mismatch');
  return { start, startHash: sha(fs.readFileSync(file)) };
}
function finishRun(run, { exitCode, summary, artifacts = [], failure = null }) {
  const root = fs.realpathSync(run.root), directory = checked(root, run.directory, { absolute: true });
  const { start, startHash } = loadStart(root, directory);
  assert(start.runId === run.runId && start.version === run.version && start.stage === run.stage && start.inputsHash === run.inputsHash, 'Evidence run identity changed');
  const errors = []; let currentInputsHash = null, files = [];
  try { currentInputsHash = snapshot(root, start.inputFiles).inputsHash; }
  catch (error) { errors.push(error.message); }
  if (currentInputsHash !== start.inputsHash) errors.push('Source inputs changed during the run');
  try {
    files = artifacts.map(value => {
      const file = checked(directory, value, { absolute: true }); assert(fs.statSync(file).isFile(), 'Artifact must be a file');
      const bytes = fs.readFileSync(file); return { path: slash(path.relative(directory, file)), bytes: bytes.length, sha256: sha(bytes) };
    });
  } catch (error) { errors.push(error.message); }
  const ok = Number.isInteger(exitCode) && exitCode === 0 && summary?.ok !== false && !failure && errors.length === 0;
  const receipt = { ...start, startHash, finishedAt: new Date().toISOString(), exitCode, ok,
    currentInputsHash, summary: summary || {}, artifacts: files, failure, errors };
  writeNew(path.join(directory, 'RECEIPT.json'), receipt); return receipt;
}
function validateReceipt({ root, receiptFile, version, stage, requireSuccess = true }) {
  root = canonicalRoot(root, version);
  const file = checked(root, receiptFile, { absolute: true }); assert(path.basename(file) === 'RECEIPT.json', 'Canonical receipt name required');
  const receipt = read(file), directory = path.dirname(file), { start, startHash } = loadStart(root, directory);
  assert(receipt.schemaVersion === 1 && receipt.version === version && start.version === version && receipt.stage === stage && start.stage === stage, 'Evidence version or stage mismatch');
  for (const key of ['runId', 'root', 'directory', 'outputRoot', 'sequence', 'startedAt', 'inputsHash']) assert(receipt[key] === start[key], 'Receipt identity mismatch: ' + key);
  assert(receipt.startHash === startHash, 'START file changed');
  const latest = starts(root, start.outputRoot, stage, version);
  assert(!latest.some(other => other.runId !== start.runId && other.sequence >= start.sequence), 'A newer or ambiguous run supersedes this receipt');
  const current = snapshot(root, start.inputFiles);
  assert(current.inputsHash === start.inputsHash && receipt.currentInputsHash === current.inputsHash, 'Receipt source inputs are stale');
  assert(JSON.stringify(receipt.inputFiles) === JSON.stringify(start.inputFiles), 'Receipt input list changed');
  for (const artifact of receipt.artifacts) {
    const artifactFile = checked(directory, artifact.path), bytes = fs.readFileSync(artifactFile);
    assert(bytes.length === artifact.bytes && sha(bytes) === artifact.sha256, 'Receipt artifact changed: ' + artifact.path);
  }
  assert(Number.isFinite(Date.parse(receipt.finishedAt)) && Date.parse(receipt.finishedAt) >= Date.parse(start.startedAt), 'Invalid receipt chronology');
  if (requireSuccess) assert(receipt.ok === true && receipt.exitCode === 0 && receipt.summary?.ok !== false && !receipt.failure && receipt.errors.length === 0, 'Evidence run did not succeed');
  return receipt;
}
module.exports = { beginRun, finishRun, validateReceipt };
