import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { RotateCcw, Trash2, X, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatBytes } from '../../utils';

export interface TrashEntry {
    message_id: number;
    folder_id: number | null;
    name: string;
    size: number;
    deleted_at: number;
}

interface TrashPanelProps {
    onClose: () => void;
    /** Called after a restore/purge so the file list can refresh. */
    onChanged?: () => void;
}

export function TrashPanel({ onClose, onChanged }: TrashPanelProps) {
    const [items, setItems] = useState<TrashEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState<number | null>(null);

    const load = useCallback(async () => {
        try {
            const rows = await invoke<TrashEntry[]>('cmd_get_trash');
            setItems(rows);
        } catch (e) {
            toast.error(`Could not load Trash: ${e}`);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const restore = async (entry: TrashEntry) => {
        setBusyId(entry.message_id);
        try {
            await invoke('cmd_restore_from_trash', { messageIds: [entry.message_id] });
            await load();
            onChanged?.();
            toast.success(`Restored "${entry.name}"`);
        } catch (e) {
            toast.error(`Restore failed: ${e}`);
        } finally {
            setBusyId(null);
        }
    };

    const purge = async (entry: TrashEntry) => {
        if (!window.confirm(`Permanently delete "${entry.name}"? This cannot be undone.`)) return;
        setBusyId(entry.message_id);
        try {
            await invoke('cmd_purge_trash', { messageIds: [entry.message_id] });
            await load();
            onChanged?.();
            toast.success('Permanently deleted');
        } catch (e) {
            toast.error(`Delete failed: ${e}`);
        } finally {
            setBusyId(null);
        }
    };

    const emptyAll = async () => {
        if (items.length === 0) return;
        if (!window.confirm(`Permanently delete all ${items.length} item(s) in Trash? This cannot be undone.`)) return;
        try {
            await invoke('cmd_empty_trash');
            await load();
            onChanged?.();
            toast.success('Trash emptied');
        } catch (e) {
            toast.error(`Empty failed: ${e}`);
        }
    };

    return (
        <div
            className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={onClose}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="trash-panel-title"
                className="bg-telegram-surface border border-telegram-border rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-telegram-border">
                    <h2 id="trash-panel-title" className="flex items-center gap-2 text-sm font-semibold text-telegram-text">
                        <Trash2 className="h-4 w-4 text-red-400" aria-hidden="true" />
                        Trash
                    </h2>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={emptyAll}
                            disabled={items.length === 0}
                            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
                        >
                            Empty trash
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 rounded-lg text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
                            aria-label="Close Trash"
                            title="Close"
                        >
                            <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <div className="max-h-[65vh] overflow-y-auto">
                    {loading ? (
                        <div className="flex items-center justify-center py-10 text-telegram-subtext gap-2 text-sm">
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
                        </div>
                    ) : items.length === 0 ? (
                        <p className="py-10 text-center text-sm text-telegram-subtext">Trash is empty.</p>
                    ) : (
                        <ul className="divide-y divide-telegram-border/40">
                            {items.map((entry) => (
                                <li key={`${entry.folder_id ?? 'root'}-${entry.message_id}`} className="flex items-center gap-3 px-5 py-3">
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm text-telegram-text" title={entry.name}>{entry.name}</p>
                                        <p className="text-[11px] text-telegram-subtext">
                                            {formatBytes(entry.size)} · Deleted {new Date(entry.deleted_at * 1000).toLocaleDateString()}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => restore(entry)}
                                        disabled={busyId === entry.message_id}
                                        className="inline-flex items-center gap-1 rounded-lg border border-telegram-border px-2.5 py-1.5 text-xs text-telegram-text hover:bg-telegram-hover disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
                                        title="Restore file"
                                    >
                                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Restore
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => purge(entry)}
                                        disabled={busyId === entry.message_id}
                                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-red-400 hover:bg-red-500/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60"
                                        title="Delete forever"
                                    >
                                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>
        </div>
    );
}
