'use strict';
// Personal installation only. Never package the upstream source, rclone or Node in a release.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');

// Chocolatey exposes a launcher in bin. Copying it can break relocation and
// makes it impossible to reliably track and stop the actual mount process.
function resolveRclone(candidate, choco = process.env.ChocolateyInstall) {
  if (choco && path.normalize(candidate).toLowerCase() === path.join(choco, 'bin', 'rclone.exe').toLowerCase()) {
    for (const pkg of ['rclone.portable', 'rclone']) {
      const tools = path.join(choco, 'lib', pkg, 'tools');
      if (!fs.existsSync(tools)) continue;
      const matches = fs.readdirSync(tools, { recursive: true }).filter(file =>
        path.basename(file).toLowerCase() === 'rclone.exe');
      if (matches.length === 1) return path.join(tools, matches[0]);
    }
    throw new Error('Set TD_RCLONE to rclone.exe in the Chocolatey package tools folder.');
  }
  return candidate;
}

function install() {
  if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 20) {
    throw new Error('Run this command in Windows x64 with Node.js 20 or newer.');
  }
  const system = path.join(process.env.SystemRoot, 'System32');
  const npm = process.env.npm_execpath;
  if (!npm || path.basename(npm) !== 'npm-cli.js') throw new Error('Use npm run drive:setup from app.');
  const rclone = resolveRclone(process.env.TD_RCLONE || execFileSync(path.join(system, 'where.exe'), ['rclone.exe'],
    { cwd: system, encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0]);
  if (!path.isAbsolute(rclone) || !fs.statSync(rclone).isFile()) throw new Error('Set TD_RCLONE to the full path of rclone.exe.');
  const base = path.join(process.env.LOCALAPPDATA, 'TelegramDrive');
  fs.mkdirSync(base, { recursive: true });
  const target = path.join(base, 'runtime-v1');
  const stage = fs.mkdtempSync(path.join(base, 'setup-'));
  const old = stage + '-previous';
  try {
    for (const file of ['package.json', 'package-lock.json']) {
      fs.copyFileSync(path.join(__dirname, file), path.join(stage, file));
    }
    execFileSync(process.execPath, [npm, 'ci', '--ignore-scripts', '--omit=dev', '--no-fund', '--no-audit'],
      { cwd: stage, stdio: 'inherit' });
    const runtime = createRequire(path.join(stage, 'package.json'));
    const { Engine } = runtime('tele2drive/src/engine');
    if (typeof Engine !== 'function') throw new Error('The installed drive engine could not be loaded.');
    if (!runtime('tele2drive/src/mount').winfspInstalled()) {
      throw new Error('Install WinFsp x64 before running drive:setup.');
    }
    fs.copyFileSync(process.execPath, path.join(stage, 'node.exe'));
    const stagedRclone = path.join(stage, 'rclone.exe');
    fs.copyFileSync(rclone, stagedRclone);
    const version = execFileSync(stagedRclone, ['version'], {
      cwd: stage, encoding: 'utf8', windowsHide: true, timeout: 15000
    });
    if (!/^rclone v[0-9]/m.test(version)) throw new Error('Cannot run the installed rclone binary.');
    console.log(version.split(/\r?\n/)[0]);
    if (fs.existsSync(target)) fs.renameSync(target, old);
    try { fs.renameSync(stage, target); }
    catch (err) {
      if (fs.existsSync(old)) fs.renameSync(old, target);
      throw err;
    }
    fs.rmSync(old, { recursive: true, force: true });
    console.log('Windows drive ready. Open Telegram Drive → Windows drive.');
    console.log('Tele2Drive by dimzfrantic, based on Xerife TeleDisco. Created by Xerife Tech.');
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

module.exports = { resolveRclone };
if (require.main === module) {
  try { install(); }
  catch (error) {
    console.error(error.message);
    console.error('Close Telegram Drive, install WinFsp and rclone, then run npm run drive:setup again.');
    process.exitCode = 1;
  }
}
