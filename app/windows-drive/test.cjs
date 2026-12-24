'use strict';
// No Telegram credentials or network service needed. WebDAV tests use loopback only.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { once } = require('node:events');
const { Engine } = require('tele2drive/src/engine');
const { createAdapter, safeError } = require('./adapter.cjs');
const { configStore } = require('./worker.cjs');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function setup(t, user = '100') {
  const dir = tmp(t);
  const engine = new Engine({ dataDir: dir, rclonePath: 'none', config: { syncAuto: false } });
  const channels = [{ id: '9', title: 'Orders [TD]' }, { id: '8', title: 'Other' }];
  let created, renamed;
  engine._newClient = () => {
    engine.tg = {
      me: async () => ({ id: user }), logout: async () => {}, disconnect: async () => {},
      meusCanais: async () => channels, criarCanal: async title => { created = title; },
      renomearCanal: async (_, title) => { renamed = title; },
      listarConversas: async () => [{ key: 'self', title: 'Saved Messages', kind: 'salvas', ref: { type: 'self' } }],
      preaquecer() {}
    };
  };
  const { run } = createAdapter(engine, '100');
  engine._newClient();
  engine.status = 'conectado';
  engine.index.onChange = () => {};
  t.after(async () => {
    clearTimeout(engine.index._saveTimer);
    clearTimeout(engine._backupTimer);
    clearTimeout(engine.pastas._timer);
    if (engine.server?.close) await engine.server.close();
  });
  return { engine, run, titles: () => [created, renamed] };
}

test('wrong account rejected before a channel or index can be attached', async t => {
  const { engine } = setup(t, '101');
  await assert.rejects(engine.tg.me(), /same Telegram account/);
  assert.equal(engine.status, 'desconectado');
  assert.equal(engine.config.session, '');
});

test('shared folders keep the desktop tag in Telegram, without importing unrelated channels', async t => {
  const { engine, titles } = setup(t);
  assert.equal((await engine.tg.me()).id, '100');
  assert.deepEqual(await engine.tg.meusCanais(), [{ id: '9', title: 'Orders' }]);
  await engine.tg.criarCanal('Fabric');
  await engine.tg.renomearCanal({}, 'Cutting [TD]');
  assert.deepEqual(titles(), ['Fabric [TD]', 'Cutting [TD]']);
  engine.config.allChannels = true;
  assert.equal((await engine.tg.meusCanais()).length, 2);
});

test('hide preserves link for restore and leaves source messages untouched', async t => {
  const { engine, run } = setup(t);
  await engine.pastas.detectar();
  assert(engine.index.get('/Orders'));
  assert((await run('hide', { key: '/orders' })).links[0].hidden);
  assert(!engine.index.get('/Orders'));
  await engine.pastas.detectar();
  assert(!engine.index.get('/Orders'));
  assert(!(await run('restore', { key: '/orders' })).links[0].hidden);
  assert(engine.index.get('/Orders'));
});

test('only server-listed sources can be selected, schedules validate both modes', async t => {
  const { run, engine } = setup(t);
  await assert.rejects(run('sources', { keys: ['self'] }));
  assert.equal((await run('chats'))[0].on, false);
  assert.equal((await run('sources', { keys: ['self', 'unknown'] })).selected, 1);
  assert.equal(engine.index.meta.sync.chats.unknown, undefined);
  const options = { auto: true, daily: true, minutes: 30, time: '09:05' };
  assert.equal((await run('schedule', options)).time, '09:05');
  assert.equal((await run('schedule', { ...options, daily: false })).minutes, 30);
  await assert.rejects(run('schedule', { ...options, minutes: 4 }));
  await assert.rejects(run('schedule', { ...options, time: '27:61' }));
});

test('file pages exclude message references, secrets, paths on disk and logs', async t => {
  const { run, engine } = setup(t);
  engine.config.session = 'session-secret';
  engine.config.apiHash = 'api-secret';
  engine.log('log-secret');
  for (let i = 0; i < 105; i++) {
    engine.index.putFile('/file-' + i, { size: 4, parts: [{ msgId: i, chat: { hash: 'access-secret' } }] });
  }
  const page = await run('list', { path: '/', offset: 100 });
  assert.equal(page.total, 105);
  assert.equal(page.entries.length, 5);
  assert.doesNotMatch(JSON.stringify([page, await run('status')]), /secret|dataDir|apiHash|msgId/);
  assert.doesNotMatch(safeError(new Error('internal-secret')), /secret/);
  await assert.rejects(run('list', { path: '/', offset: -1 }));
});

test('mount rejects invalid and occupied letters, accepts a free one, blocks busy unmount', async t => {
  const { run, engine } = setup(t);
  const state = engine.state.bind(engine);
  engine.state = () => ({ ...state(), rclone: true, winfsp: true });
  engine.refreshLetters = async () => ['T'];
  engine.mount = async l => { engine.mounter.letter = l; };
  for (const letter of ['Z:/', 'C', 'U']) {
    await run('mount', { letter });
    await new Promise(resolve => setImmediate(resolve));
    assert((await run('status')).problem);
    assert(!engine.mounter.letter);
  }
  await run('mount', { letter: 'T' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await run('status')).mounted, 'T');
  engine.server = { active: new Map([['1', { id: '1', type: 'enviando' }]]) };
  for (const action of ['unmount', 'quit', 'signOut']) await assert.rejects(run(action), /active transfers/);
  engine.server.active.clear();
  engine.mounter.rc = {};
  engine.mounter.filaRclone = async () => [{ name: 'pending' }];
  await assert.rejects(run('quit'), /cached uploads/);
  await assert.rejects(run('cancel', { id: 'rc:../unrelated' }));
});

test('settings use a bounded cache and keep file encryption optional', async t => {
  const { run } = setup(t);
  const prefs = { cacheDrive: '', cacheGB: 5, previewMB: 0, cache: true, autoMount: true, thumbnails: false };
  assert.equal((await run('preferences', prefs)).cacheGB, 5);
  await assert.rejects(run('preferences', { ...prefs, cacheDrive: '../' }));
  await assert.rejects(run('preferences', { ...prefs, previewMB: -1 }));
  assert((await run('encrypt', { value: 'temporary test password' })).encrypted);
  const disabled = await run('plain');
  assert(disabled.vault && !disabled.encrypted);
});

test('WebDAV write, browse, range read, rename and delete share the same drive index', async t => {
  const { engine, run } = setup(t);
  const files = new Map();
  let sequence = 0;
  engine.tg.novoEnvio = () => {
    const blocks = [];
    return {
      escrever: async b => blocks.push(b),
      concluir: async () => {
        const bytes = Buffer.concat(blocks);
        files.set(++sequence, bytes);
        return { msgId: sequence, size: bytes.length };
      }
    };
  };
  engine.tg.readRange = async function* (part, start, end) {
    yield files.get(part.msgId).subarray(start, end + 1);
  };
  engine.tg.deleteMessages = async ids => { for (const id of ids) files.delete(id); };
  await engine._startServer();
  const url = 'http://127.0.0.1:' + engine.server.port;
  const headers = { Authorization: 'Bearer ' + engine.token };
  assert.equal((await fetch(url + '/')).status, 401);
  assert.equal((await fetch(url + '/A.txt', { method: 'PUT', headers, body: 'abcdef' })).status, 201);
  const result = await fetch(url + '/A.txt', { headers: { ...headers, Range: 'bytes=1-3' } });
  assert.equal(result.status, 206);
  assert.equal(await result.text(), 'bcd');
  const moved = await fetch(url + '/A.txt', { method: 'MOVE', headers: { ...headers, Destination: url + '/B.txt' } });
  assert(moved.ok);
  assert.equal((await run('list', { path: '/', offset: 0 })).entries[0].path, '/B.txt');
  assert.equal(sequence, 1);
  assert.equal((await fetch(url + '/B.txt', { method: 'DELETE', headers })).status, 204);
  assert.equal((await run('status')).files, 0);
  assert.equal(files.size, 0);
});

test('profile fails closed if Windows credential protection fails', t => {
  const dir = tmp(t);
  const store = configStore(dir, () => { throw new Error('Unavailable'); });
  assert.throws(() => store.save({ session: 'do not write this' }));
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('Windows DPAPI round trip', { skip: process.platform !== 'win32' }, t => {
  const dir = tmp(t);
  const store = configStore(dir);
  store.save({ session: 'temporary test data' });
  assert(!fs.readFileSync(path.join(dir, 'profile.dpapi')).includes('temporary test data'));
  assert.equal(store.load().session, 'temporary test data');
});

test('worker pipe starts signed out and quits without touching an existing index', async t => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, '100'));
  const index = path.join(dir, '100', 'indice.json');
  fs.writeFileSync(index, 'existing index');
  const worker = spawn(process.execPath, [path.join(__dirname, 'worker.cjs'), __dirname, dir, '100'],
    { stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(() => worker.kill());
  const lines = readline.createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
  async function request(action) {
    worker.stdin.write(JSON.stringify({ action }) + '\n');
    const line = await lines.next();
    assert.match(line.value, /^TD1 /);
    return JSON.parse(line.value.slice(4));
  }
  assert.equal((await request('resume')).result.status, 'signedOut');
  assert((await request('unlisted-command')).error);
  const exit = once(worker, 'exit');
  assert((await request('quit')).result.stopped);
  assert.equal((await exit)[0], 0);
  assert.equal(fs.readFileSync(index, 'utf8'), 'existing index');
});

test('setup follows Chocolatey rclone.portable instead of copying its launcher', t => {
  const { resolveRclone } = require('./install.cjs');
  const choco = tmp(t);
  const shim = path.join(choco, 'bin', 'rclone.exe');
  assert.throws(() => resolveRclone(shim, choco), /TD_RCLONE/);
  const exe = path.join(choco, 'lib', 'rclone.portable', 'tools', 'rclone-v1-windows-amd64', 'rclone.exe');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, '');
  assert.equal(resolveRclone(shim, choco), exe);
  assert.equal(resolveRclone(exe, choco), exe);
});
