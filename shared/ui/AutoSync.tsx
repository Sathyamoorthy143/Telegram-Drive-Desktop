import { useEffect, useRef, useState } from 'react';
import { X, FolderSync, Play, Square, RefreshCw, FolderOpen } from 'lucide-react';

export interface AutoSyncProps {
  open: boolean;
  onClose: () => void;
  folders: any[];
  currentFolderId: number | null;
  onPickLocal: () => Promise<{ name: string; token: any } | null>;
  onSync: (token: any, cloudFolderId: number | null, options?: { conflictMode?: 'skip' | 'overwrite' | 'rename'; exts?: string; minSize?: number }) => Promise<void>;
}

const CFG_KEY = 'td_autosync_cfg';

interface Cfg {
  localName: string;
  cloudFolderId: number | null;
  intervalSec: number;
  auto: boolean;
  token?: any;
  conflictMode?: 'skip' | 'overwrite' | 'rename';
  exts?: string;
  minSize?: number;
}

function loadCfg(): Cfg | null {
  try { return JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch { return null; }
}
function saveCfg(c: Cfg) {
  try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch {}
}

export function AutoSync({ open, onClose, folders, currentFolderId, onPickLocal, onSync }: AutoSyncProps) {
  const [cfg, setCfg] = useState<Cfg>(() => loadCfg() || {
    localName: '',
    cloudFolderId: currentFolderId ?? null,
    intervalSec: 60,
    auto: false,
  });
  const [token, setToken] = useState<any>(cfg.token ?? null);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string>('');
  const [log, setLog] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('td_sync_history') || '[]'); } catch { return []; } });
  const timerRef = useRef<any>(null);

  useEffect(() => {
    if (cfg.cloudFolderId == null && currentFolderId != null) {
      setCfg((c) => ({ ...c, cloudFolderId: currentFolderId }));
    }
  }, [currentFolderId]);

  useEffect(() => {
    saveCfg({ ...cfg, token: typeof token === 'string' ? token : undefined });
  }, [cfg, token]);

  const append = (m: string) => setLog((l) => { const n = [`${new Date().toLocaleTimeString()} ${m}`, ...l].slice(0, 50); try { localStorage.setItem('td_sync_history', JSON.stringify(n)); } catch {} return n; });

  const syncNow = async () => {
    if (!token) { append('Pick a local folder first.'); return; }
    setSyncing(true);
    try {
      await onSync(token, cfg.cloudFolderId, { conflictMode: cfg.conflictMode || 'skip', exts: cfg.exts || '', minSize: cfg.minSize || 0 });
      setLastSync(new Date().toLocaleTimeString());
      append('Sync finished.');
    } catch (e: any) {
      append(`Sync failed: ${e?.message || e}`);
    } finally {
      setSyncing(false);
    }
  };

  const pickLocal = async () => {
    const r = await onPickLocal();
    if (r) {
      setToken(r.token);
      setCfg((c) => ({ ...c, localName: r.name }));
      append(`Local folder selected: ${r.name}`);
    }
  };

  useEffect(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    if (open && cfg.auto && token) {
      timerRef.current = setInterval(() => { syncNow(); }, Math.max(10, cfg.intervalSec) * 1000);
    }
    return () => { if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; } };
  }, [open, cfg.auto, cfg.intervalSec, token]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col bg-telegram-surface border border-telegram-border rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-telegram-border shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <FolderSync className="w-5 h-5 text-telegram-primary shrink-0" />
            <h2 className="font-bold text-telegram-text truncate">Auto sync</h2>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-telegram-hover text-telegram-subtext focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 shrink-0" title="Close" aria-label="Close Auto Sync">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="p-5 space-y-4 overflow-y-auto min-h-0">
          <div className="space-y-1">
            <label className="text-xs font-bold text-telegram-subtext uppercase tracking-widest">Local folder</label>
            <div className="flex items-center gap-2 mt-1">
              <button onClick={pickLocal} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-telegram-hover border border-telegram-border text-sm text-telegram-text min-w-0">
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span className="truncate">{cfg.localName || 'Pick folder'}</span>
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold text-telegram-subtext uppercase tracking-widest">Cloud folder</label>
            <select
              value={cfg.cloudFolderId ?? ''}
              onChange={(e) => setCfg((c) => ({ ...c, cloudFolderId: e.target.value === '' ? null : Number(e.target.value) }))}
              className="mt-1 w-full px-3 py-2 rounded-lg bg-telegram-hover border border-telegram-border text-sm text-telegram-text"
            >
              <option value="">Saved Messages (root)</option>
              {(folders || []).map((f: any) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm text-telegram-text">
              <input type="checkbox" checked={cfg.auto} onChange={(e) => setCfg((c) => ({ ...c, auto: e.target.checked }))} />
              Auto sync
            </label>
            <div className="flex items-center gap-2 text-sm text-telegram-text">
              <span>Every</span>
              <input
                type="number" min={10} value={cfg.intervalSec}
                onChange={(e) => setCfg((c) => ({ ...c, intervalSec: Number(e.target.value) || 60 }))}
                className="w-16 px-2 py-1 rounded bg-telegram-hover border border-telegram-border text-sm"
              />
              <span>sec</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-bold text-telegram-subtext uppercase tracking-widest">Conflict</label>
              <select value={cfg.conflictMode || 'skip'} onChange={(e) => setCfg((c) => ({ ...c, conflictMode: e.target.value as any }))} className="mt-1 w-full px-2 py-1.5 rounded bg-telegram-hover border border-telegram-border text-sm text-telegram-text">
                <option value="skip">Skip existing</option>
                <option value="overwrite">Overwrite</option>
                <option value="rename">Rename (copy)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-telegram-subtext uppercase tracking-widest">Extensions</label>
              <input value={cfg.exts || ''} onChange={(e) => setCfg((c) => ({ ...c, exts: e.target.value }))} placeholder=".jpg,.pdf" className="mt-1 w-full px-2 py-1.5 rounded bg-telegram-hover border border-telegram-border text-sm text-telegram-text" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-telegram-subtext uppercase tracking-widest">Min size (MB)</label>
              <input type="number" min={0} value={cfg.minSize || 0} onChange={(e) => setCfg((c) => ({ ...c, minSize: Number(e.target.value) || 0 }))} className="mt-1 w-full px-2 py-1.5 rounded bg-telegram-hover border border-telegram-border text-sm text-telegram-text" />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={syncNow}
              disabled={syncing || !token}
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-telegram-primary text-white text-sm disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
            >
              {syncing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              Sync now
            </button>
            {cfg.auto && (
              <button onClick={() => setCfg((c) => ({ ...c, auto: false }))} className="flex items-center gap-2 px-4 py-2 rounded-lg border border-telegram-border text-sm text-telegram-text">
                <Square className="w-4 h-4" /> Stop auto
              </button>
            )}
          </div>

          {lastSync && <p className="text-xs text-telegram-subtext">Last sync: {lastSync}</p>}

          {log.length > 0 && (
            <div className="max-h-32 overflow-y-auto custom-scrollbar bg-telegram-hover/40 border border-telegram-border rounded-lg p-2 text-xs text-telegram-subtext font-mono break-words">
              {log.map((l, i) => <div key={i} className="whitespace-pre-wrap break-words">{l}</div>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
