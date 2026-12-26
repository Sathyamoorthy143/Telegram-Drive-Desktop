'use strict';
// This adapter is the only place that depends on the pinned engine's internal API.
const path = require('node:path');
const { spawn } = require('node:child_process');

const statuses = {
  desconectado: 'signedOut', reconectando: 'connecting', 'aguardando-qr': 'qr',
  'aguardando-codigo': 'code', 'aguardando-senha': 'password', conectado: 'ready', montado: 'mounted'
};
const tagged = name => /\s*\[td\]$/i.test(name);
const label = name => name.replace(/\s*\[td\]$/i, '').trim();
const channelTitle = name => Array.from(label(name)).slice(0, 123).join('') + ' [TD]';

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function integer(n, min, max) {
  requireValue(Number.isInteger(n) && n >= min && n <= max, 'Number outside allowed range.');
  return n;
}
function isLetter(v) { return typeof v === 'string' && /^[D-Z]$/.test(v); }

// Keep identities separate. Check the account before ensureChannel, restoring an index or starting timers.
function bindAccount(engine, expected) {
  const create = engine._newClient.bind(engine);
  engine._newClient = (...args) => {
    create(...args);
    const tg = engine.tg;
    const me = tg.me.bind(tg);
    const channels = tg.meusCanais.bind(tg);
    const createChannel = tg.criarCanal.bind(tg);
    const rename = tg.renomearCanal.bind(tg);
    tg.me = async () => {
      const user = await me();
      if (String(user.id) !== expected) {
        engine.status = 'desconectado';
        engine.config.session = '';
        await tg.logout().catch(() => {});
        await tg.disconnect().catch(() => {});
        throw new Error('Use the same Telegram account as the desktop app.');
      }
      return user;
    };
    // Keep existing bindings from a restored Tele2Drive index. Only discover new
    // untagged channels after opt-in. Never let a channel occupy the import root.
    tg.meusCanais = async () => (await channels())
      .filter(c => tagged(c.title) || engine.config.allChannels || engine.pastas.porCanal(c.id))
      .map(c => {
        const title = label(c.title) || 'Folder ' + c.id;
        return { ...c, title: /^telegram[. ]*$/i.test(title) ? title + ' [TD]' : title };
      });
    tg.criarCanal = name => createChannel(channelTitle(name));
    tg.renomearCanal = (ref, name) => rename(ref, channelTitle(name));
  };
}

function createAdapter(engine, account) {
  bindAccount(engine, account);
  const cfg = engine.config;
  let choices = null;
  let problem = '';
  let pending = null;
  const save = () => engine.saveConfig(cfg);
  const ready = () => ['conectado', 'montado'].includes(engine.status);
  const start = task => {
    requireValue(!pending, 'A drive operation is already running.');
    problem = '';
    pending = Promise.resolve().then(task).catch(e => {
      problem = safeError(e);
    }).finally(() => { pending = null; });
  };
  async function mount(letter) {
    requireValue(isLetter(letter), 'Choose a letter between D and Z.');
    const state = engine.state();
    requireValue(state.rclone && state.winfsp, 'Install WinFsp and rclone before mounting.');
    requireValue(!state.cifra.precisaSenha, 'Unlock encrypted files before mounting.');
    requireValue(!state.mounted, 'Unmount the current drive first.');
    requireValue(cfg.pastaCache?.slice(0, 1) !== letter, 'Choose a drive letter different from the cache disk.');
    requireValue((await engine.refreshLetters()).includes(letter), 'This drive letter is in use.');
    await engine.mount(letter);
  }
  let mounting = false;
  engine.onLoggedIn = () => {
    engine.refreshLetters().catch(() => {});
    if (cfg.autoMount) {
      mounting = true;
      mount(cfg.letter || 'T').catch(e => { problem = safeError(e); }).finally(() => { mounting = false; });
    }
  };
  function state() {
    const s = engine.state();
    const sync = s.sync;
    // Never spread engine.state(), the local config, logs or raw chat/part objects into IPC.
    return {
      status: statuses[s.status] || 'signedOut', busy: !!pending || mounting, problem,
      hasApi: s.hasApi, qr: s.qr?.dataUrl, name: s.user?.name, letter: s.letter,
      mounted: s.mounted?.letter || null, letters: s.freeLetters, winfsp: s.winfsp, rclone: s.rclone,
      autoMount: !!cfg.autoMount, allChannels: !!cfg.allChannels,
      cache: s.modoEnvio === 'cache', cacheGB: s.cacheSizeGB, previewMB: s.cachePreviasMB,
      thumbnails: s.miniaturas.ligado, cacheDrive: cfg.pastaCache?.slice(0, 1) || '',
      encrypted: s.cifra.ligado, locked: s.cifra.precisaSenha, vault: s.cifra.existe,
      files: s.stats.files, folders: s.stats.dirs, bytes: s.stats.bytes, revision: engine.index.rev,
      syncing: sync.rodando, last: sync.ultimo, next: sync.marcadas ? sync.proxima : null,
      auto: sync.auto, daily: sync.modo === 'horario', minutes: sync.intervaloMin,
      time: sync.horario, selected: sync.marcadas, progress: sync.progresso?.conversa,
      links: sync.pastas.map(p => ({ key: p.chave, title: p.title, hidden: p.off })),
      activity: s.activity.map(a => ({ id: a.id, name: a.name, done: a.done, size: a.total, cancel: a.cancelavel }))
    };
  }
  function idle() {
    requireValue(!pending && !mounting && !engine._sync && !engine._backingUp && !engine.server?.active.size &&
      !engine.state().activity.length, 'Wait for active transfers and sync to finish.');
  }
  async function drain() {
    idle();
    if (engine.mounter.rc) requireValue(!(await engine.mounter.filaRclone()).length, 'Wait for cached uploads to finish.');
  }
  async function run(action, data = {}) {
    if (action === 'status') return state();
    if (action === 'resume') {
      if (cfg.session && engine.status === 'reconectando' && !pending) start(() => engine.resume());
      return state();
    }
    if (action === 'cancelLogin') {
      requireValue(!ready(), 'Sign in is already complete.');
      engine.cancelQr();
      engine.pararReconexao();
      if (!ready()) engine.status = 'desconectado';
      return state();
    }
    if (['signOut', 'stop', 'quit'].includes(action)) {
      engine.cancelQr();
      engine.pararReconexao();
      if (action !== 'stop') {
        if (pending && !ready()) await pending;
        await drain();
      }
      if (action === 'signOut') {
        if (engine._backupTimer && ready()) await engine.backupNow();
        if (engine.mounter.letter) await engine.unmount();
        if (engine.tg && ready()) await engine.tg.logout().catch(() => {});
        cfg.session = ''; cfg.chaveCifra = ''; cfg.cifrar = false; cfg.apiHash = ''; cfg.autoMount = false;
        save();
      }
      if (engine.server) await engine.shutdown();
      return { stopped: true };
    }
    if (action === 'cancel') {
      const item = engine.state().activity.find(a => a.id === data.id && a.cancelavel);
      requireValue(item && !/(^|[\\/])\.\.([\\/]|$)/.test(item.id) && !/^rc:[\\/]|^rc:.*:/.test(item.id),
        'Choose an active transfer.');
      await engine.cancelarTransferencia(item.id);
      return state();
    }
    requireValue(!pending && !mounting, 'Wait for the current operation to finish.');
    problem = '';
    if (!ready()) {
      switch (action) {
        case 'api': await engine.setApiKey(data.apiId, data.apiHash); break;
        case 'qr': start(() => engine.startQr()); break;
        case 'phone': start(() => engine.sendCode(data.phone)); break;
        case 'code':
          requireValue(engine.status === 'aguardando-codigo', 'Request a code first.');
          start(() => engine.signIn(String(data.value))); break;
        case 'password':
          requireValue(engine.status === 'aguardando-senha', 'Sign in first.');
          start(() => engine.checkPassword(data.value)); break;
        default: throw new Error('Sign in to the Windows drive first.');
      }
      return state();
    }
    switch (action) {
      case 'mount': start(() => mount(data.letter)); break;
      case 'unmount':
        await drain();
        await engine.unmount(); await engine.refreshLetters(); break;
      case 'letters': await engine.refreshLetters(); break;
      case 'explore': {
        const drive = engine.mounter.letter;
        requireValue(isLetter(drive), 'Mount a drive first.');
        const explorer = spawn(path.join(process.env.SystemRoot, 'explorer.exe'), [drive + ':\\'], { stdio: 'ignore' });
        explorer.on('error', () => { problem = 'Could not open File Explorer.'; });
        explorer.unref();
        break;
      }
      case 'sync': start(() => engine.sincronizar()); break;
      case 'backup': start(() => engine.backupNow()); break;
      case 'chats':
        choices = await engine.listarConversas();
        return choices.map(c => ({ key: c.key, title: c.title, on: !!engine.index.meta.sync?.chats?.[c.key]?.on }));
      case 'sources':
        requireValue(choices && Array.isArray(data.keys), 'Refresh the list of chats.');
        engine.salvarSync({ conversas: choices.map(c => ({ ...c, on: data.keys.includes(c.key) })) });
        choices = null;
        break;
      case 'schedule':
        requireValue(/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time), 'Enter a valid local time.');
        engine.salvarSync({ auto: !!data.auto, modo: data.daily ? 'horario' : 'intervalo',
          intervaloMin: integer(data.minutes, 5, 1440), horario: data.time });
        break;
      case 'hide': case 'restore':
        requireValue(engine.state().sync.pastas.some(p => p.chave === data.key), 'Unknown folder.');
        idle();
        if (action === 'hide') {
          const entry = engine.pastas.mapa()[data.key];
          requireValue(engine.pastas.antesDeApagar(entry.path), 'Folder no longer linked.');
          if (engine.index.get(entry.path)) engine.index.remove(entry.path);
        } else engine.reativarPasta(data.key);
        break;
      case 'preferences': {
        idle();
        requireValue(!engine.mounter.letter, 'Unmount the drive to change its settings.');
        const drive = data.cacheDrive;
        requireValue(drive === '' || (typeof drive === 'string' && /^[C-Z]$/.test(drive)), 'Choose a local disk.');
        if (drive) {
          const free = await engine.refreshLetters();
          requireValue(!free.includes(drive), 'Choose an existing local disk.');
        }
        const gb = integer(data.cacheGB, 1, 500);
        const mb = integer(data.previewMB, 0, 10240);
        engine.setOpcoesCache({ modoEnvio: data.cache ? 'cache' : 'direto', cachePreviasMB: mb,
          pastaCache: drive ? drive + ':\\TelegramDriveCache\\' + account : '' });
        engine.setCacheSize(gb); engine.setMiniaturas(!!data.thumbnails);
        cfg.autoMount = !!data.autoMount;
        cfg.allChannels = !!data.allChannels;
        save(); break;
      }
      case 'clearPreviews': await engine.limparPrevias(); break;
      case 'encrypt': await engine.ligarCifra(data.value); break;
      case 'unlock': engine.desbloquearCifra(data.value); break;
      case 'changePassword': engine.trocarSenhaCifra(data.value, data.next); break;
      case 'plain': engine.desligarCifra(); break;
      case 'list': {
        const folder = engine.index.get(data.path);
        requireValue(folder?.type === 'dir', 'Folder no longer exists.');
        const offset = integer(data.offset, 0, 100000000);
        const rows = engine.index.list(folder.path).sort((a, b) => a.type.localeCompare(b.type) || a.path.localeCompare(b.path));
        return { total: rows.length, entries: rows.slice(offset, offset + 100).map(n => ({
          path: n.path, dir: n.type === 'dir', bytes: n.size || 0, encrypted: !!n.parts?.some(p => p.cx)
        })) };
      }
      default: throw new Error('Unknown drive command.');
    }
    return state();
  }
  return { run };
}

// Pass only known user-facing errors through. Network and process errors can contain secrets.
function safeError(e) {
  const msg = String(e?.message || '');
  const delay = msg.match(/FLOOD_WAIT_(\d+)/);
  if (delay) return 'Telegram asks you to wait ' + delay[1] + ' seconds.';
  if (/PHONE_CODE|PASSWORD_HASH|PHONE_NUMBER|API_ID_INVALID/.test(msg)) return 'Telegram rejected the credentials. Check your details.';
  if (/^(Use the same|Install WinFsp|Unlock encrypted|Choose |Wait for|The password|Wrong encryption password|Wrong password|Incorrect password|Enter a valid|Mount a drive|Unmount |This drive|Sign in |Number outside|api_id must|api_hash must|Refresh the list|Incomplete number|Folder no longer|A drive operation|Request a code)/.test(msg)) return msg.slice(0, 160);
  return 'Drive operation failed. Check your connection, credentials and local drive settings.';
}

module.exports = { createAdapter, safeError };
