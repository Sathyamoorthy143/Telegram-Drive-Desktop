import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { File, Folder, HardDrive, LockKeyhole, RefreshCw, X } from 'lucide-react';
import { getStore } from '../../services/apiBridge';
import { formatBytes } from '../../utils';
import './drive.css';

type State = {
  status: 'signedOut' | 'connecting' | 'qr' | 'code' | 'password' | 'ready' | 'mounted';
  busy: boolean; problem: string; hasApi: boolean; qr?: string; name?: string;
  letter: string; mounted: string | null; letters: string[]; winfsp: boolean; rclone: boolean;
  autoMount: boolean; allChannels: boolean; cache: boolean; cacheGB: number; previewMB: number;
  thumbnails: boolean; cacheDrive: string; encrypted: boolean; locked: boolean; vault: boolean;
  files: number; folders: number; bytes: number; revision: number; syncing: boolean;
  last: number | null; next: number | null; auto: boolean; daily: boolean; minutes: number;
  time: string; selected: number; progress?: string;
  links: { key: string; title: string; hidden: boolean }[];
  activity: { id: string; name: string; done: number; size: number; cancel: boolean }[];
};
type Chat = { key: string; title: string; on: boolean };
type Listing = { total: number; entries: { path: string; dir: boolean; bytes: number; encrypted: boolean }[] };
type Args = Record<string, unknown>;
type Act = (action: string, args?: Args) => Promise<void>;
type Panel = { state: State; act: Act };
const rpc = <T = State,>(action: string, data: Args = {}) =>
  invoke<T>('cmd_windows_drive', { action, data });
const when = (ms: number | null) => ms ? new Date(ms).toLocaleString() : '—';
const tabs = ['Overview', 'Files', 'Sync', 'Settings'] as const;

export function WindowsDrive({ account }: { account?: number }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [installing, setInstalling] = useState(false);
  const [setupError, setSetupError] = useState('');
  const supported = isTauri() && /Windows/i.test(navigator.userAgent);
  useEffect(() => {
    if (!supported || !account) return;
    let live = true;
    setState(null);
    rpc<State | null>('restore').then(s => { if (live) setState(s); }).catch(() => {});
    return () => { live = false; };
  }, [account, supported]);

  useEffect(() => {
    if (!open || installing || setupError) return;
    let live = true;
    let timer: number;
    async function poll(first: boolean) {
      try {
        const s = await rpc(first ? 'start' : 'status');
        if (!live) return;
        setState(s);
        timer = window.setTimeout(() => poll(false), s.busy ? 750 : 2200);
      } catch (e) { if (live) { setState(null); setError(String(e)); } }
    }
    poll(true);
    return () => { live = false; window.clearTimeout(timer); };
  }, [open, installing, setupError]);

  // Keep the sidebar badge current after an automatic mount or unexpected exit.
  const listening = state !== null;
  useEffect(() => {
    if (!listening || open || !supported) return;
    let live = true;
    const interval = window.setInterval(() => {
      rpc('status').then(s => { if (live) setState(s); }).catch(() => { if (live) setState(null); });
    }, 10000);
    return () => { live = false; window.clearInterval(interval); };
  }, [listening, open, supported]);

  if (!supported) return null;
  const act: Act = async (action, args = {}) => {
    setError('');
    if (action === 'setup') {
      setInstalling(true);
      setSetupError('');
      try { await rpc<null>('setup'); }
      catch (e) { setSetupError(String(e)); }
      finally { setInstalling(false); }
      return;
    }
    try {
      const s = await rpc(action, args);
      if (action === 'signOut') { setOpen(false); setState(null); }
      else setState(s);
    } catch (e) { setError(String(e)); }
  };
  return <>
    <button type="button" disabled={!account} onClick={() => { setError(''); setSetupError(''); setOpen(true); }}
      className="flex items-center gap-2.5 w-full px-3 py-2 rounded-lg hover:bg-telegram-hover text-sm disabled:opacity-50">
      <HardDrive size={17} className="text-telegram-primary" /> Windows drive
      {state?.mounted && <span className="ml-auto text-emerald-500">{state.mounted}:</span>}
    </button>
    {open && createPortal(<DriveDialog state={state} act={act} error={setupError || error} installing={installing} canSetup={!!setupError || error.startsWith("Windows drive setup")} close={() => {
      if (state?.status === 'qr') void act('cancelLogin');
      setOpen(false);
    }} />, document.body)}
  </>;
}

function DriveDialog({ state, act, error, close, installing, canSetup }: { installing: boolean; canSetup: boolean; state: State | null; act: Act; error: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<typeof tabs[number]>('Overview');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const ready = state?.status === 'ready' || state?.status === 'mounted';
  return <dialog ref={dialog} onKeyDown={e => e.stopPropagation()} onCancel={close} aria-labelledby="drive-title" className="td-drive">
    <header className="flex justify-between items-center">
      <div className="flex items-center gap-3"><HardDrive className="text-telegram-primary" />
        <h2 id="drive-title">Windows drive</h2></div>
      <button aria-label="Close drive settings" onClick={close}><X size={17} /></button>
    </header>
    {ready && <nav className="flex gap-2">{tabs.map(t =>
      <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</nav>}
    {(error || state?.problem) && <p role="alert">{error || state?.problem}</p>}
    {!state ? <section className="grid gap-3">
      {installing ? <><h3>Setting up your drive…</h3><p>Follow the prompts in the Windows setup window. A temporary drive will open and close while setup checks it.</p></> :
        canSetup ? <><h3>Set up the drive on this PC</h3>
          <p>Close standalone Tele2Drive first. Setup can install Node.js, WinFsp and rclone, then download the pinned Tele2Drive engine for personal use. You may see Windows approval prompts.</p>
          <div><button type="button" onClick={() => void act('setup')}>Set up Windows drive</button></div>
        </> : <h3>{error ? 'Close this panel and try again after reconnecting.' : 'Connecting…'}</h3>}
      </section> :
      !ready ? <Login state={state} act={act} /> :
      <div className="grid gap-3">
        {tab === 'Overview' && <Overview state={state} act={act} />}
        {tab === 'Files' && <Files state={state} act={act} />}
        {tab === 'Sync' && <Sync state={state} act={act} />}
        {tab === 'Settings' && <Settings state={state} act={act} />}
      </div>}
    <footer>Tele2Drive by dimzfrantic · Based on Xerife TeleDisco · Created by Xerife Tech</footer>
  </dialog>;
}

function Login({ state: s, act }: Panel) {
  const [manual, setManual] = useState(false);
  const [phone, setPhone] = useState(false);
  const [hint, setHint] = useState('');
  async function useDesktopKey() {
    try {
      const store = await getStore();
      const apiId = await store.get<string>('api_id');
      const apiHash = await store.get<string>('api_hash');
      if (!apiId || !apiHash) throw new Error();
      await act('api', { apiId, apiHash });
    } catch { setHint('Enter your Telegram app credentials below.'); setManual(true); }
  }
  const password = s.status === 'password';
  return <section className="grid gap-3">
    <h3>Link this PC to Telegram</h3>
    <p>Authorize the same account once for the drive. This creates or reuses a private Tele2Drive channel. Existing drive links and tagged [TD] folders can appear here. Keep a separate backup.</p>
    {hint && <p>{hint}</p>}
    {(!s.hasApi || manual) && <>
      {!manual && <button className="primary" onClick={useDesktopKey}>Use desktop API credentials</button>}
      <form onSubmit={async e => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        await act('api', { apiId: f.get('id'), apiHash: f.get('hash') }); setManual(false);
      }}>
        <input name="id" placeholder="API ID" aria-label="API ID" required />
        <input name="hash" type="password" autoComplete="off" placeholder="API hash" aria-label="API hash" required />
        <button>Save key</button>
      </form>
    </>}
    {s.hasApi && !manual && (s.status === 'qr' || s.status === 'connecting' || s.busy ?
      <div className="grid justify-items-center gap-3">
        {s.qr ? <><img width={208} src={s.qr} alt="Telegram login QR code" /><p>Telegram → Settings → Devices → Link Desktop Device</p></> :
          <p>Waiting for Telegram…</p>}
        <button onClick={() => act('cancelLogin')}>Cancel sign-in</button>
      </div> : s.status === 'code' || password ?
      <form key={s.status} onSubmit={e => {
        e.preventDefault(); const form = e.currentTarget;
        act(s.status, { value: new FormData(form).get('value') }); form.reset();
      }}>
        <input type={password ? 'password' : 'text'} required name="value" autoComplete="off"
          aria-label="Verification" placeholder={password ? 'Two-step password' : 'Telegram code'} />
        <button className="primary">Continue</button>
        <button type="button" onClick={() => act('cancelLogin')}>Cancel</button>
      </form> :
      <div className="grid gap-3">
        <div className="flex gap-2">
          <button className="primary" onClick={() => act('qr')}>Show QR code</button>
          <button onClick={() => setPhone(!phone)}>Use phone number</button>
          <button onClick={() => setManual(true)}>Change API key</button>
        </div>
        {phone && <form onSubmit={e => { e.preventDefault(); act('phone', { phone: new FormData(e.currentTarget).get('phone') }); }}>
          <input name="phone" type="tel" placeholder="Phone with country code" aria-label="Phone" required />
          <button>Send code</button>
        </form>}
      </div>)}
  </section>;
}

function Overview({ state: s, act }: Panel) {
  const [chosen, choose] = useState('');
  const letter = [chosen, s.letter, ...s.letters].find(l => s.letters.includes(l)) || '';
  return <>
    <section className="flex flex-wrap gap-3 items-center">
      <div className="grow"><h3>{s.mounted ? s.mounted + ': in File Explorer' : 'Choose a drive letter'}</h3>
        <p>{s.name} · {s.cache ? 'Disk cache' : 'Direct upload'} · {s.encrypted ? 'Encrypted uploads' : 'Standard uploads'}</p></div>
      {s.mounted ? <>
        <button className="primary" onClick={() => act('explore')}>Open Explorer</button>
        <button disabled={s.busy || !!s.activity.length} onClick={() => act('unmount')}>Unmount</button>
      </> : <>
        <select value={letter} onChange={e => choose(e.target.value)} aria-label="Drive letter">
          {s.letters.map(l => <option key={l} value={l}>{l}:</option>)}
        </select>
        <button title="Refresh letters" onClick={() => act('letters')}><RefreshCw size={15} /></button>
        <button className="primary" disabled={!letter || s.busy || s.locked || !s.winfsp || !s.rclone}
          onClick={() => act('mount', { letter })}>Mount</button>
      </>}
      {s.locked && <p className="w-full">Open Settings to unlock encrypted files.</p>}
      {(!s.winfsp || !s.rclone) && <p className="w-full">WinFsp and rclone are required. Run drive:setup.</p>}
    </section>
    <div className="grid grid-cols-3 gap-3">{[['Files', s.files.toLocaleString()], ['Folders', s.folders.toLocaleString()], ['Indexed data', formatBytes(s.bytes)]].map(([title, value]) =>
      <section key={title}><p>{title}</p><strong className="text-xl">{value}</strong></section>)}</div>
    <section>
      <div className="flex justify-between items-center gap-3">
        <div><h3>{s.syncing ? 'Syncing ' + (s.progress || 'folders…') : 'Drive index'}</h3>
          <p>Last import {when(s.last)} · Next {when(s.next)}</p></div>
        <button disabled={s.busy || s.syncing} onClick={() => act('sync')}>Sync now</button>
        <button disabled={s.busy} onClick={() => act('backup')}>Back up index</button>
      </div>
      {s.activity.map(a => <div className="flex items-center gap-2 mt-3" key={a.id}>
        <span className="truncate flex-1">{a.name}</span><span>{formatBytes(a.done)} / {formatBytes(a.size)}</span>
        {a.cancel && <button onClick={() => act('cancel', { id: a.id })}>Cancel</button>}
      </div>)}
      {s.busy && <p role="status">Working…</p>}
    </section>
    <p>Closing the window keeps the drive in the system tray. Finish transfers before quitting. Deleting files inside linked folders may delete their Telegram messages.</p>
  </>;
}

function Files({ state: s, act }: Panel) {
  const [path, setPath] = useState('/');
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState<Listing>();
  const [error, setError] = useState('');
  const visit = (dir: string) => { setPath(dir); setOffset(0); setList(undefined); };
  useEffect(() => {
    let live = true;
    if (!s.busy) rpc<Listing>('list', { path, offset }).then(v => {
      if (live) { setList(v); setError(''); }
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [s.revision, s.busy, path, offset]);
  return <section className="grid gap-2">
    <div className="flex items-center gap-3">
      <button disabled={path === '/'} onClick={() => visit(path.slice(0, path.lastIndexOf('/')) || '/')}>Up</button>
      <h3 className="grow break-all">{path}</h3>
      {s.mounted && <button onClick={() => act('explore')}>Open drive</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!list ? <p>Loading…</p> : !list.total ? <p>No files here yet. Use Sync to import Telegram files.</p> :
      list.entries.map(n => <button className="file" key={n.path} disabled={!n.dir} onClick={() => visit(n.path)}>
        {n.dir ? <Folder size={16} /> : <File size={16} />}
        <span className="truncate grow text-left">{n.path.split('/').pop()}</span>
        {n.encrypted && <LockKeyhole size={14} />}{!n.dir && formatBytes(n.bytes)}
      </button>)}
    {list && list.total > 100 && <div className="flex gap-2">
      <button disabled={!offset} onClick={() => setOffset(offset - 100)}>Previous</button>
      <button disabled={offset + 100 >= list.total} onClick={() => setOffset(offset + 100)}>Next</button>
    </div>}
  </section>;
}

function Sync({ state: s, act }: Panel) {
  const [chats, setChats] = useState<Chat[]>();
  const [message, setMessage] = useState('');
  const [daily, setDaily] = useState(s.daily);
  async function load() {
    setMessage('Loading chats…');
    try { setChats(await rpc<Chat[]>('chats')); setMessage(''); }
    catch (e) { setMessage(String(e)); }
  }
  return <>
    <section className="grid gap-3">
      <h3>Import from Telegram · {s.selected} selected</h3>
      <p>Imports appear under /Telegram by category. They reference the original messages. Linked private channels appear at the drive root.</p>
      {message && <p>{message}</p>}
      {!chats ? <button onClick={load}>Choose Saved Messages, groups or channels</button> : <>
        <div className="grid gap-2 max-h-44 overflow-y-auto">{chats.map(c =>
          <label key={c.key}><input type="checkbox" checked={c.on} onChange={() => setChats(chats.map(v =>
            v.key === c.key ? { ...v, on: !v.on } : v))} />{c.title}</label>)}</div>
        <button className="primary" onClick={() => act('sources', { keys: chats.filter(c => c.on).map(c => c.key) }).then(() => setChats(undefined))}>Save selection</button>
      </>}
    </section>
    <section className="grid gap-3">
      <h3>Import schedule</h3>
      <form onSubmit={e => {
        e.preventDefault(); const f = new FormData(e.currentTarget);
        act('schedule', { auto: f.has('auto'), daily, minutes: Number(f.get('minutes') || s.minutes), time: f.get('time') || s.time });
      }}>
        <label><input type="checkbox" name="auto" defaultChecked={s.auto} />Automatic</label>
        <select aria-label="Frequency" value={daily ? 'daily' : 'minutes'} onChange={e => setDaily(e.target.value === 'daily')}>
          <option value="minutes">Every</option><option value="daily">Daily at</option>
        </select>
        {daily ? <input type="time" name="time" aria-label="Local time" defaultValue={s.time} required /> :
          <label><input type="number" name="minutes" min={5} max={1440} defaultValue={s.minutes} required />minutes</label>}
        <button>Save schedule</button>
        <button type="button" disabled={s.busy || s.syncing} onClick={() => act('sync')}>Sync now</button>
      </form>
      <p>Next import {when(s.next)}. Linked folders and other PCs are checked separately while connected.</p>
    </section>
    {!!s.links.length && <section className="grid gap-2"><h3>Linked folders</h3>
      {s.links.map(link => <div className="flex justify-between items-center gap-3" key={link.key}>
        <span className="truncate">{link.title}</span>
        <button onClick={() => act(link.hidden ? 'restore' : 'hide', { key: link.key })}>{link.hidden ? 'Restore' : 'Hide'}</button>
      </div>)}
    </section>}
  </>;
}

function Settings({ state: s, act }: Panel) {
  return <>
    <section className="grid gap-3">
      <h3>Mount and storage</h3>
      {s.mounted && <p>Unmount the drive before changing storage options.</p>}
      <form onSubmit={e => {
        e.preventDefault(); const f = new FormData(e.currentTarget);
        act('preferences', { cache: f.has('cache'), thumbnails: f.has('thumbnails'), cacheGB: Number(f.get('gb')),
          previewMB: Number(f.get('mb')), cacheDrive: f.get('drive'), allChannels: f.has('all'), autoMount: f.has('mount') });
      }}>
        <fieldset className="grid grid-cols-2 gap-3 w-full" disabled={!!s.mounted}>
          <label><input type="checkbox" name="mount" defaultChecked={s.autoMount} />Mount on desktop sign-in</label>
          <label><input type="checkbox" name="thumbnails" defaultChecked={s.thumbnails} />Preload thumbnails</label>
          <label><input type="checkbox" name="cache" defaultChecked={s.cache} />Disk cache for editing</label>
          <label>Disk limit (GB)<input name="gb" type="number" min="1" max="500" required defaultValue={s.cacheGB} /></label>
          <label>Preview limit (MB)<input name="mb" type="number" min="0" max="10240" required defaultValue={s.previewMB} /></label>
          <label>Cache disk<select name="drive" defaultValue={s.cacheDrive}>
            <option value="">App default</option>{[...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(d => <option key={d} value={d}>{d}:</option>)}
          </select></label>
          <label className="col-span-2"><input name="all" type="checkbox" defaultChecked={s.allChannels} />Also link all private channels I own</label>
          <p className="col-span-2">Use a local cache disk. Additional channels stay linked until hidden under Sync. Deleting a linked file may remove its original message.</p>
          <button className="primary">Save settings</button>
          <button type="button" onClick={() => act('clearPreviews')}>Clear preview cache</button>
        </fieldset>
      </form>
    </section>
    <section className="grid gap-3">
      <h3>File encryption · {s.locked ? 'Locked' : s.encrypted ? 'On' : 'Off'}</h3>
      <p>Applies to new drive uploads. Names in the index and local caches may remain readable. Keep the password somewhere safe.</p>
      <form onSubmit={e => {
        e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
        const action = f.get('next') ? 'changePassword' : s.locked ? 'unlock' : 'encrypt';
        act(action, { value: f.get('value'), next: f.get('next') }); form.reset();
      }}>
        <input type="password" name="value" aria-label="Encryption password" placeholder="Encryption password" autoComplete="off" minLength={6} required />
        {s.vault && !s.locked && <input type="password" name="next" placeholder={s.encrypted ? "New password" : "New password (optional)"} required={s.encrypted} aria-label="New password" minLength={6} autoComplete="off" />}
        <button>{s.locked ? 'Unlock' : s.encrypted ? 'Change password' : 'Enable encryption'}</button>
        {s.encrypted && <button type="button" onClick={() => act('plain')}>Turn off</button>}
      </form>
    </section>
    <button disabled={s.busy || s.syncing || !!s.activity.length} onClick={() => act('signOut')}>Sign out of Windows drive</button>
  </>;
}
