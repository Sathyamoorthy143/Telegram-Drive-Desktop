'use strict';
// One worker per signed-in account. Requests and responses use anonymous pipes.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const { createAdapter, safeError } = require('./adapter.cjs');

function protect(bytes, decrypt) {
  // The command line never carries credentials. Only read/write base64 on inherited pipes.
  const command = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$result = [Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') +
      '($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))'
  ].join('\n');
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const out = execFileSync(exe, ['-NoProfile', '-NonInteractive', '-Command', command], {
    input: bytes.toString('base64'), encoding: 'ascii', timeout: 15000, windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore']
  });
  if (!out.trim()) throw new Error('Windows credential protection unavailable.');
  return Buffer.from(out.trim(), 'base64');
}

function configStore(dir, transform = protect) {
  const file = path.join(dir, 'profile.dpapi');
  return {
    load() {
      if (!fs.existsSync(file)) return { syncAuto: false, autoMount: false };
      return JSON.parse(transform(fs.readFileSync(file), true).toString('utf8'));
    },
    save(cfg) {
      const bytes = transform(Buffer.from(JSON.stringify(cfg)), false);
      fs.writeFileSync(file + '.tmp', bytes, { flush: true });
      fs.renameSync(file + '.tmp', file);
    }
  };
}

function singleInstance(dir) {
  const lock = path.join(dir, 'worker.lock');
  if (fs.existsSync(lock)) {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid lock.');
    try { process.kill(pid, 0); throw new Error('Already running.'); }
    catch (e) {
      if (e.code !== 'ESRCH') throw e;
      fs.unlinkSync(lock);
    }
  }
  fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
  process.on('exit', () => { try { fs.unlinkSync(lock); } catch { /* stale lock checked at start */ } });
}

function main(runtime, root, account) {
  if (!/^\d+$/.test(account)) throw new Error('Missing desktop account.');
  const dir = path.join(root, account);
  fs.mkdirSync(dir, { recursive: true });
  singleInstance(dir);
  const store = configStore(dir);
  const load = createRequire(path.join(runtime, 'package.json'));
  const { Engine } = load('tele2drive/src/engine');
  const engine = new Engine({
    dataDir: dir, config: store.load(), saveConfig: store.save, rclonePath: path.join(runtime, 'rclone.exe')
  });
  const { run } = createAdapter(engine, account);
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let closing = false;
  let chain = Promise.resolve();
  function reply(payload, stop = false) {
    if (stop) closing = true;
    process.stdout.write('TD1 ' + JSON.stringify(payload) + '\n', () => { if (stop) process.exit(0); });
  }
  input.on('line', line => {
    chain = chain.then(async () => {
      if (closing) return;
      try {
        const { action, data } = JSON.parse(line);
        const result = await run(action, data);
        reply({ result }, result.stopped);
      } catch (err) { reply({ error: safeError(err) }); }
    });
  });
  // A parent crash must not leave an unowned WebDAV server or an rclone mount behind.
  input.on('close', async () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(1), 15000).unref();
    try { if (engine.server) await engine.shutdown(); } finally { process.exit(0); }
  });
}

if (require.main === module) main(...process.argv.slice(2));
module.exports = { configStore, singleInstance };
