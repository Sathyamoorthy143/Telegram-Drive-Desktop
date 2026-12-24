'use strict';
// Optional Windows-only acceptance check. Mount temporary memory-backed storage,
// never connect to a Telegram account or read the user's drive profile.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const { setTimeout: sleep } = require('node:timers/promises');
const { createAdapter } = require('./adapter.cjs');
const { configStore } = require('./worker.cjs');

async function smoke() {
  assert.equal(process.platform, 'win32', 'Run the native drive test on Windows after drive:setup.');
  const runtime = path.join(process.env.LOCALAPPDATA, 'TelegramDrive', 'runtime-v1');
  const load = createRequire(path.join(runtime, 'package.json'));
  const { Engine } = load('tele2drive/src/engine');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'telegram-drive-smoke-'));
  const store = configStore(dir);
  const engine = new Engine({ dataDir: dir, config: { miniaturas: false, syncAuto: false },
    saveConfig: store.save, rclonePath: path.join(runtime, 'rclone.exe') });
  const { run } = createAdapter(engine, '1');
  const files = new Map();
  let seq = 0;
  engine.tg = {
    preaquecer() {},
    novoEnvio() {
      const chunks = [];
      return {
        escrever: async b => chunks.push(b), cancelar: () => {},
        concluir: async () => {
          const bytes = Buffer.concat(chunks);
          files.set(++seq, bytes);
          return { msgId: seq, size: bytes.length };
        }
      };
    },
    async *readRange(part, start, end) { yield files.get(part.msgId).subarray(start, end + 1); },
    async deleteMessages(ids) { for (const id of ids) files.delete(id); }
  };
  try {
    engine.status = 'conectado';
    await engine._startServer();
    const letters = await engine.refreshLetters();
    const letter = letters.at(-1);
    assert(letter, 'No free drive letter.');
    await run('mount', { letter });
    for (let i = 0; i < 120 && (await run('status')).busy; i++) await sleep(500);
    const state = await run('status');
    if (state.mounted !== letter) {
      // This test only has synthetic data. Do not print the WebDAV token.
      for (const line of engine.logLines.slice(-8)) console.error(line.replaceAll(engine.token, '[hidden]'));
      assert.fail(state.problem || 'Mount timeout.');
    }
    assert.equal(engine.mounter.mode, 'rclone');
    assert.equal(store.load().letter, letter, 'The protected profile did not round trip.');
    const file = letter + ':\\td-smoke-' + process.pid + '.txt';
    const data = Buffer.from('Windows drive smoke check');
    await fs.writeFile(file, data, { flag: 'wx' });
    assert.deepEqual(await fs.readFile(file), data);
    assert.equal((await run('list', { path: '/', offset: 0 })).total, 1);
    await fs.unlink(file);
    assert.equal((await run('list', { path: '/', offset: 0 })).total, 0);
    await run('unmount');
    assert.equal((await run('status')).mounted, null);
    console.log('PASS: DPAPI, WinFsp, rclone, authenticated WebDAV, write, read, delete, unmount.');
  } finally {
    clearTimeout(engine._backupTimer);
    await engine.shutdown();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
smoke().catch(err => { console.error(err.message); process.exitCode = 1; });
