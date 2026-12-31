'use strict';
// Run with the installed Electron binary in Node mode. Never load a checkout
// or a developer's node_modules when testing the packaged native libraries.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');

async function check() {
  assert.ok(['linux', 'darwin'].includes(process.platform));
  assert.ok(process.versions.electron && process.getuid() !== 0);
  const executableDirectory = path.dirname(fs.realpathSync(process.execPath));
  const resources = path.resolve(executableDirectory, process.platform === 'darwin' ? '../Resources' : 'resources');
  const root = path.join(resources, 'app.asar', 'src');
  const load = createRequire(path.join(root, 'entry.cjs'));
  const runtime = createRequire(path.join(resources, 'loader.cjs'));
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-maid-semantic-'));
  try {
    for (const key of ['HOME', 'CODEX_HOME', 'CODEX_MAID_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME']) {
      process.env[key] = path.join(fixture, key);
      fs.mkdirSync(process.env[key], { mode: 0o700 });
    }
    const { createChatProject } = load('./chat-project.cjs');
    const { createConversation, commitCheckpoint } = load('./chat-archive.cjs');
    const { ChatHistory } = load('./chat-history.cjs');
    const project = createChatProject({ parentDir: fixture, userNickname: '离线 测试' });
    assert.equal(typeof runtime('sharp'), 'function');
    for (const day of ['01', '02']) {
      const stamp = '2026-10-' + day + 'T12:00:00+08:00';
      const conversation = createConversation({ root: project.root, startedAt: stamp,
        timezone: 'Asia/Shanghai', nativeThreadId: 'synthetic-' + process.platform + '-' + day });
      commitCheckpoint({ root: project.root, conversation, sourceComplete: true, trigger: 'new-conversation',
        records: [
          { turn: { id: 'T1', observed_at: null } },
          { id: 'M1', turn_id: 'T1', role: 'user', time: stamp, content: [{ text: 'Synthetic notebook number ' + day }] },
          { turn_result: { id: 'T1', observed_at: null, status: 'completed' } },
        ] });
      const history = new ChatHistory({ projectRoot: project.root, measure: Buffer.byteLength,
        semanticOptions: { resourceRoot: path.join(resources, 'chat-semantic') } });
      try {
        const result = await history.syncIndex({ waitSemantic: true });
        assert.equal(result.indexed, 1);
        const health = history.health();
        assert.equal(health.semantic, 'ready', health.semanticReason);
        assert.equal(health.pendingVectors, 0);
        assert.equal(health.indexedVectors, Number(day));
        assert.equal(health.encodedTextWindows, 1);
        console.log('PASS packaged index, startup', day, 'cached vectors', Number(day) - 1);
      } finally { await history.close(); }
    }
    console.log('PASS Electron', process.versions.electron, 'Sharp', runtime('sharp').versions.sharp,
      'and restarted ONNX processes', process.platform, process.arch);
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
