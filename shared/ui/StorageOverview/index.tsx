import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight, ChevronDown, ChevronRight, Files, Folder, FolderOpen,
  FolderTree, HardDrive, Layers, RefreshCw, TriangleAlert, X,
} from 'lucide-react';
import { formatBytes, getFileTypeCategory } from '../utils';
import {
  buildStorageOverview, type FolderStat, type StorageFolderInput,
  type StorageOverviewData,
} from './stats';
import { scanStorageFolders, type FolderScanApi } from './loader';

export interface StorageOverviewApi extends FolderScanApi {
  getBandwidth?: () => Promise<{ up_bytes: number; down_bytes: number }>;
}

export interface StorageOverviewProps {
  folders?: StorageFolderInput[];
  api: StorageOverviewApi;
  /** `page` fills the main area; `modal` opens a centered dialog. */
  variant?: 'page' | 'modal';
  onClose?: () => void;
  /** Open a folder in the file list (root uses null). */
  onOpenFolder?: (folderId: number | null) => void;
  className?: string;
}

const DONUT_COLORS = [
  '#60a5fa', '#34d399', '#f59e0b', '#f472b6', '#a78bfa',
  '#2dd4bf', '#fb7185', '#94a3b8',
];

const TYPE_COLORS: Record<string, string> = {
  docs: 'bg-blue-400',
  excel: 'bg-green-400',
  slides: 'bg-orange-400',
  pdf: 'bg-red-400',
  images: 'bg-pink-400',
  video: 'bg-purple-400',
  audio: 'bg-yellow-400',
  archives: 'bg-teal-400',
  text: 'bg-sky-400',
  executable: 'bg-rose-400',
  other: 'bg-telegram-subtext',
};

const cardClass = 'rounded-2xl border border-telegram-border bg-telegram-surface/70 p-4';
const sectionTitle = 'text-sm font-semibold text-telegram-text';

function fileLabel(n: number): string {
  return `${n.toLocaleString()} file${n === 1 ? '' : 's'}`;
}
function folderLabel(n: number): string {
  return `${n.toLocaleString()} folder${n === 1 ? '' : 's'}`;
}

/** Build donut slices from top-level folders plus root files. */
export function buildDonutSlices(data: StorageOverviewData): { name: string; bytes: number; color: string }[] {
  const items: { name: string; bytes: number }[] = [];
  if (data.rootBytes > 0 || data.rootFileCount > 0) {
    items.push({ name: 'Saved Messages', bytes: data.rootBytes });
  }
  for (const c of data.root.children) {
    if (c.recursiveBytes > 0 || c.recursiveFileCount > 0) {
      items.push({ name: c.name, bytes: c.recursiveBytes });
    }
  }
  items.sort((a, b) => b.bytes - a.bytes);
  const top = items.slice(0, 5);
  const rest = items.slice(5).reduce((s, i) => s + i.bytes, 0);
  if (rest > 0 || items.length > 5) top.push({ name: 'Other folders', bytes: rest });
  return top.map((item, i) => ({ ...item, color: DONUT_COLORS[i % DONUT_COLORS.length] }));
}

export function StorageOverview({
  folders = [],
  api,
  variant = 'page',
  onClose,
  onOpenFolder,
  className = '',
}: StorageOverviewProps) {
  const [filesByFolder, setFilesByFolder] = useState<Record<string, any[]> | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [failedFolders, setFailedFolders] = useState(0);
  const [scanMs, setScanMs] = useState(0);
  const [bandwidth, setBandwidth] = useState<{ up_bytes: number; down_bytes: number } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const scanToken = useRef(0);

  const foldersKey = useMemo(
    () => folders.map((f) => `${f.id}:${f.parent_id ?? ''}:${f.name}`).join('|'),
    [folders],
  );

  useEffect(() => {
    const token = ++scanToken.current;
    let cancelled = false;
    const isCancelled = () => cancelled || token !== scanToken.current;

    const run = async () => {
      setLoading(true);
      setError(null);
      setFailedFolders(0);
      setProgress({ done: 0, total: folders.length + 1 });
      const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
      try {
        const result = await scanStorageFolders(api, folders, {
          isCancelled,
          onProgress: (done, total) => {
            if (!isCancelled()) setProgress({ done, total });
          },
          onFolderError: () => {
            if (!isCancelled()) setFailedFolders((n) => n + 1);
          },
        });
        if (isCancelled()) return;
        setFilesByFolder(result);
        try {
          if (api.getBandwidth) setBandwidth(await api.getBandwidth());
        } catch {
          setBandwidth(null);
        }
      } catch (e) {
        if (!isCancelled()) {
          setError(e instanceof Error ? e.message : 'Failed to load storage stats');
        }
      } finally {
        if (!isCancelled()) {
          const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
          setScanMs(Math.round(ended - started));
          setLoading(false);
        }
      }
    };

    run();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [foldersKey, reloadKey]);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const data = useMemo<StorageOverviewData | null>(
    () => (filesByFolder ? buildStorageOverview(folders, filesByFolder) : null),
    [folders, filesByFolder],
  );

  const byTypeSorted = useMemo(() => {
    if (!data) return [] as [string, { count: number; bytes: number }][];
    return Object.entries(data.byType)
      .filter(([, d]) => d.count > 0)
      .sort((a, b) => b[1].bytes - a[1].bytes || b[1].count - a[1].count);
  }, [data]);

  const topFiles = useMemo(() => {
    if (!filesByFolder) return [] as any[];
    const all = Object.values(filesByFolder).flat();
    const seen = new Set<string>();
    const unique: any[] = [];
    for (const f of all) {
      if (!f || f.type === 'folder') continue;
      const k = `${f.folder_id ?? ''}:${f.id ?? ''}:${f.name ?? ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push(f);
    }
    return unique.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0)).slice(0, 8);
  }, [filesByFolder]);

  const maxFolderBytes = useMemo(
    () => Math.max(1, ...(data?.folders || []).map((f) => f.recursiveBytes), data?.rootBytes || 0),
    [data],
  );
  const maxTypeBytes = Math.max(1, ...byTypeSorted.map(([, d]) => d.bytes));

  const slices = useMemo(() => (data ? buildDonutSlices(data) : []), [data]);
  const donutTotal = slices.reduce((s, x) => s + x.bytes, 0);
  const conic = useMemo(() => {
    if (donutTotal <= 0 || slices.length === 0) return 'var(--tw-gradient-from, #94a3b8)';
    let acc = 0;
    const stops = slices.map((s) => {
      const start = (acc / donutTotal) * 360;
      acc += s.bytes;
      const end = (acc / donutTotal) * 360;
      return `${s.color} ${start}deg ${end}deg`;
    });
    return `conic-gradient(${stops.join(', ')})`;
  }, [slices, donutTotal]);

  const toggleCollapsed = (id: number | null) => {
    const key = id === null ? 'root' : String(id);
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const renderFolderRow = (node: FolderStat, isRoot = false) => {
    const key = node.id === null ? 'root' : String(node.id);
    const isCollapsed = collapsed.has(key);
    const hasChildren = node.children.length > 0;
    const pct = Math.max(2, Math.round((node.recursiveBytes / maxFolderBytes) * 100));
    return (
      <div key={key}>
        <div
          className="group flex items-center gap-2 rounded-xl border border-transparent px-2 py-2 hover:border-telegram-border hover:bg-telegram-hover/40 transition-colors"
          style={{ paddingLeft: `${8 + node.depth * 16}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleCollapsed(node.id)}
              className="rounded-md p-0.5 text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text"
              title={isCollapsed ? 'Show subfolders' : 'Hide subfolders'}
              aria-label={isCollapsed ? `Show subfolders of ${node.name}` : `Hide subfolders of ${node.name}`}
              aria-expanded={!isCollapsed}
            >
              {isCollapsed ? <ChevronRight className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            </button>
          ) : (
            <span className="inline-block h-4 w-4 shrink-0" />
          )}
          {isRoot ? (
            <HardDrive className="h-4 w-4 shrink-0 text-telegram-primary" aria-hidden="true" />
          ) : (
            <FolderOpen className="h-4 w-4 shrink-0 text-telegram-primary" aria-hidden="true" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenFolder?.(node.id)}
                disabled={!onOpenFolder}
                className="flex min-w-0 items-center gap-1 truncate text-left text-sm font-medium text-telegram-text hover:text-telegram-primary disabled:cursor-default disabled:hover:text-telegram-text"
                title={onOpenFolder ? `Open ${node.path}` : node.path}
              >
                <span className="truncate">{node.name}</span>
                {onOpenFolder && <ArrowUpRight className="h-3 w-3 shrink-0 opacity-0 group-hover:opacity-70" aria-hidden="true" />}
              </button>
            </div>
            <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-telegram-subtext">
              <span>{fileLabel(node.directFileCount)} here</span>
              {node.children.length > 0 && <span>• {folderLabel(node.subfolderCount)} inside</span>}
              {node.children.length > 0 && <span>• {fileLabel(node.recursiveFileCount)} total</span>}
            </p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-telegram-border/70" title={`${formatBytes(node.recursiveBytes)} total`}>
              <div className="h-full rounded-full bg-telegram-primary/70" style={{ width: `${pct}%` }} />
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-xs font-semibold text-telegram-text">{formatBytes(node.recursiveBytes)}</p>
            <p className="text-[10px] text-telegram-subtext">{fileLabel(node.recursiveFileCount)}</p>
          </div>
        </div>
        {!isCollapsed && node.children.map((c) => renderFolderRow(c))}
      </div>
    );
  };

  const summaryCards = data ? [
    { label: 'Total storage', value: formatBytes(data.totalBytes), sub: `${fileLabel(data.fileCount)}`, icon: HardDrive },
    { label: 'Folders', value: data.folderCount.toLocaleString(), sub: `${data.topLevelFolderCount} top-level`, icon: Folder },
    { label: 'Subfolders', value: data.subfolderCount.toLocaleString(), sub: 'nested folders', icon: FolderTree },
    { label: 'Files', value: data.fileCount.toLocaleString(), sub: data.fileCount > 0 ? `avg ${formatBytes(data.totalBytes / data.fileCount)}` : 'no files', icon: Files },
    { label: 'Root files', value: data.rootFileCount.toLocaleString(), sub: formatBytes(data.rootBytes), icon: Layers },
  ] : [];

  const body = (
    <div className={`space-y-5 ${variant === 'page' ? 'p-4 sm:p-6' : 'p-5'}`}>
      {loading && (
        <div className="rounded-2xl border border-telegram-border bg-telegram-hover/30 p-5">
          <div className="flex items-center justify-between gap-3 text-sm text-telegram-text">
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-telegram-primary" aria-hidden="true" />
              Scanning folders…
            </span>
            <span className="text-xs text-telegram-subtext tabular-nums">
              {progress.done} / {progress.total}
            </span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-telegram-border/70">
            <div
              className="h-full rounded-full bg-telegram-primary transition-all"
              style={{ width: `${progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-telegram-subtext">This reads every folder once. Big drives can take a moment.</p>
        </div>
      )}

      {!loading && error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-400">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && data && (
        <>
          {failedFolders > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-3 text-xs text-yellow-400">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{failedFolders} folder{failedFolders === 1 ? '' : 's'} could not be read and show 0 files.</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {summaryCards.map((card) => (
              <div key={card.label} className={cardClass}>
                <div className="mb-2 flex items-center gap-1.5 text-telegram-subtext">
                  <card.icon className="h-3.5 w-3.5 text-telegram-primary" aria-hidden="true" />
                  <span className="text-[10px] font-bold uppercase tracking-widest">{card.label}</span>
                </div>
                <p className="text-xl font-bold leading-tight text-telegram-text">{card.value}</p>
                <p className="mt-0.5 truncate text-[11px] text-telegram-subtext">{card.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <section className={`${cardClass} lg:col-span-2`} aria-label="Storage by top-level folder">
              <h3 className={`${sectionTitle} mb-4`}>Storage split</h3>
              {slices.length === 0 || donutTotal <= 0 ? (
                <p className="py-8 text-center text-sm text-telegram-subtext">No file size data yet.</p>
              ) : (
                <div className="flex flex-col items-center gap-5 sm:flex-row">
                  <div
                    className="relative h-36 w-36 shrink-0 rounded-full"
                    style={{ background: conic }}
                    role="img"
                    aria-label="Storage split by top-level folder"
                  >
                    <div className="absolute inset-4 flex flex-col items-center justify-center rounded-full bg-telegram-surface text-center">
                      <span className="text-[10px] uppercase tracking-widest text-telegram-subtext">Total</span>
                      <span className="text-sm font-bold text-telegram-text">{formatBytes(data.totalBytes)}</span>
                    </div>
                  </div>
                  <ul className="w-full min-w-0 space-y-2">
                    {slices.map((s) => (
                      <li key={s.name} className="flex items-center gap-2 text-xs">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                        <span className="min-w-0 flex-1 truncate text-telegram-text" title={s.name}>{s.name}</span>
                        <span className="shrink-0 text-telegram-subtext">
                          {formatBytes(s.bytes)} · {Math.round((s.bytes / donutTotal) * 100)}%
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className={`${cardClass} lg:col-span-3`} aria-label="Files by type">
              <h3 className={`${sectionTitle} mb-4`}>By file type</h3>
              {byTypeSorted.length === 0 ? (
                <p className="py-8 text-center text-sm text-telegram-subtext">No files yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {byTypeSorted.map(([cat, d]) => (
                    <div key={cat} className="flex items-center gap-3">
                      <span className="w-20 shrink-0 truncate text-xs font-medium capitalize text-telegram-text">{cat}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-telegram-border/70" title={`${fileLabel(d.count)} · ${formatBytes(d.bytes)}`}>
                        <div
                          className={`h-full rounded-full ${TYPE_COLORS[cat] || TYPE_COLORS.other}`}
                          style={{ width: `${Math.max(2, (d.bytes / maxTypeBytes) * 100)}%` }}
                        />
                      </div>
                      <span className="w-20 shrink-0 text-right text-xs text-telegram-text">{formatBytes(d.bytes)}</span>
                      <span className="w-16 shrink-0 text-right text-[10px] text-telegram-subtext">{d.count.toLocaleString()} files</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className={cardClass} aria-label="Folders and file counts">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className={sectionTitle}>Folders and files</h3>
                <p className="mt-0.5 text-xs text-telegram-subtext">
                  {folderLabel(data.folderCount)} • {data.subfolderCount} subfolder{data.subfolderCount === 1 ? '' : 's'} • {fileLabel(data.fileCount)}
                </p>
              </div>
              <span className="text-[11px] text-telegram-subtext">Files here = direct files in that folder</span>
            </div>
            <div className="max-h-[26rem] overflow-y-auto pr-1 custom-scrollbar">
              {renderFolderRow(data.root, true)}
              {data.root.children.length === 0 && data.rootFileCount === 0 && data.folderCount === 0 && (
                <p className="py-10 text-center text-sm text-telegram-subtext">No folders or files yet.</p>
              )}
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className={cardClass} aria-label="Largest folders">
              <h3 className={`${sectionTitle} mb-3`}>Largest folders</h3>
              {data.largestFolders.length === 0 ? (
                <p className="py-6 text-center text-sm text-telegram-subtext">No folders yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.largestFolders.map((f) => (
                    <li key={f.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-telegram-hover">
                      <FolderOpen className="h-4 w-4 shrink-0 text-telegram-primary" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-telegram-text" title={f.path}>{f.name}</span>
                      <span className="shrink-0 text-[11px] text-telegram-subtext">{fileLabel(f.recursiveFileCount)}</span>
                      <span className="w-20 shrink-0 text-right text-xs font-medium text-telegram-text">{formatBytes(f.recursiveBytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={cardClass} aria-label="Largest files and details">
              <h3 className={`${sectionTitle} mb-3`}>Largest files</h3>
              {topFiles.length === 0 ? (
                <p className="py-6 text-center text-sm text-telegram-subtext">No files yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {topFiles.map((f) => (
                    <li key={`${f.folder_id ?? ''}:${f.id}:${f.name}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm hover:bg-telegram-hover">
                      <span className="min-w-0 flex-1 truncate text-telegram-text" title={f.name}>{f.name}</span>
                      <span className="shrink-0 text-[11px] text-telegram-subtext capitalize">{getFileTypeCategory(f.name || '')}</span>
                      <span className="w-20 shrink-0 text-right text-xs font-medium text-telegram-text">{formatBytes(Number(f.size) || 0)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-telegram-border pt-3 text-xs">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-telegram-subtext">Biggest category</p>
                  <p className="mt-0.5 font-semibold capitalize text-telegram-text">{byTypeSorted[0]?.[0] || '—'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-telegram-subtext">Bandwidth</p>
                  <p className="mt-0.5 font-semibold text-telegram-text">
                    {bandwidth ? `↑ ${formatBytes(bandwidth.up_bytes)}  ↓ ${formatBytes(bandwidth.down_bytes)}` : '—'}
                  </p>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );

  const header = (
    <div className={`flex items-center gap-3 ${variant === 'modal' ? 'sticky top-0 z-10 rounded-t-2xl border-b border-telegram-border bg-telegram-surface px-5 py-4' : 'mb-5'}`}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-telegram-primary/15 text-telegram-primary">
        <HardDrive className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-bold text-telegram-text">Storage dashboard</h2>
        <p className="truncate text-xs text-telegram-subtext">
          All folders and files
          {!loading && scanMs > 0 ? ` • scanned in ${(scanMs / 1000).toFixed(1)}s` : ''}
          {loading && progress.total > 0 ? ` • ${progress.done}/${progress.total} folders` : ''}
        </p>
      </div>
      <button
        type="button"
        onClick={refresh}
        disabled={loading}
        className="rounded-lg p-2 text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
        title="Rescan all folders"
        aria-label="Rescan all folders"
      >
        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
      </button>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-2 text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
          title="Close"
          aria-label="Close storage dashboard"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  if (variant === 'modal') {
    return (
      <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Storage dashboard">
        <div className={`flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-telegram-border bg-telegram-surface shadow-2xl ${className}`}>
          {header}
          <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">{body}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex-1 overflow-y-auto custom-scrollbar ${className}`}>
      <div className="mx-auto max-w-6xl">
        {header}
        {body}
      </div>
    </div>
  );
}
