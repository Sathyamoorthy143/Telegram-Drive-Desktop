import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor, Smartphone, Tablet, Trash2, Users, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import * as api from '../../api';
import type { DeviceRow } from '../../lib/session';

/** Best-effort "2 minutes ago"-style label for last_seen_at. */
export function formatLastSeen(ts: string | null): string {
    if (!ts) return 'never';
    const t = new Date(ts).getTime();
    if (Number.isNaN(t)) return 'never';
    const delta = Date.now() - t;
    if (delta < 60_000) return 'just now';
    if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
    if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
    return `${Math.floor(delta / 86_400_000)}d ago`;
}

function platformIcon(platform: string) {
    const p = (platform || '').toLowerCase();
    if (p.includes('android') || p.includes('iphone')) return Smartphone;
    if (p.includes('tablet') || p.includes('ipad')) return Tablet;
    return Monitor;
}

/**
 * Settings → Devices: list every signed-in device session for the personal
 * (master) drive, revoke individual ones, or sign out all others. Keyed
 * `['devices']` so a `session.revoked` SSE event (see useEventStream)
 * refreshes the list on every open dashboard.
 */
export function DevicesPanel() {
    const queryClient = useQueryClient();
    const [revoking, setRevoking] = useState<string | null>(null);
    const [signingOutAll, setSigningOutAll] = useState(false);

    const { data: devices = [], isLoading, error } = useQuery({
        queryKey: ['devices'],
        queryFn: () => api.getDevices(),
        staleTime: 30_000,
        retry: false,
    });

    const refresh = () => queryClient.invalidateQueries({ queryKey: ['devices'] });

    const handleRevoke = async (d: DeviceRow) => {
        setRevoking(d.id);
        try {
            await api.revokeDevice(d.id);
            toast.success(`Signed out ${d.device_name || 'device'}`);
            refresh();
        } catch (e: any) {
            toast.error(e?.message || 'Revoke failed');
        } finally {
            setRevoking(null);
        }
    };

    const handleSignOutAll = async () => {
        setSigningOutAll(true);
        try {
            const r = await api.logoutAllDevices(true);
            toast.success(`Signed out ${r.revoked} other device${r.revoked === 1 ? '' : 's'}`);
            refresh();
        } catch (e: any) {
            toast.error(e?.message || 'Sign out failed');
        } finally {
            setSigningOutAll(false);
        }
    };

    const others = devices.filter((d) => !d.current && !d.revoked);

    return (
        <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-telegram-text">
                <ShieldCheck className="w-4 h-4 text-telegram-primary" />
                Devices
                <span className="ml-auto text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-telegram-primary/15 text-telegram-primary border border-telegram-primary/30">
                    {devices.filter((d) => !d.revoked).length} active
                </span>
            </div>
            <div className="p-3 bg-telegram-hover/40 border border-telegram-border rounded-xl text-[11px] text-telegram-subtext">
                Every signed-in browser or app gets its own session. Revoking one signs it out immediately —
                the others keep working.
            </div>

            {isLoading && <p className="text-[11px] text-telegram-subtext animate-pulse">Loading devices…</p>}
            {error && <p className="text-[11px] text-red-400">Couldn’t load devices: {String((error as any)?.message || error)}</p>}

            {!isLoading && !error && (
                <ul className="space-y-2">
                    {devices.map((d) => {
                        const Icon = platformIcon(d.platform);
                        return (
                            <li
                                key={d.id}
                                className="flex items-center gap-3 p-2.5 bg-black/20 border border-telegram-border rounded-xl"
                            >
                                <div className="p-2 bg-telegram-primary/15 rounded-lg shrink-0">
                                    <Icon className="w-4 h-4 text-telegram-primary" />
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-semibold text-telegram-text truncate">
                                            {d.device_name || 'Unknown device'}
                                        </span>
                                        {d.current && (
                                            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-green-500/15 text-green-400 border border-green-500/30">
                                                This device
                                            </span>
                                        )}
                                        {d.revoked && (
                                            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30">
                                                Revoked
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-[10px] text-telegram-subtext truncate">
                                        {d.platform || 'web'} · seen {formatLastSeen(d.last_seen_at)}
                                    </div>
                                </div>
                                {!d.current && !d.revoked && (
                                    <button
                                        onClick={() => handleRevoke(d)}
                                        disabled={revoking === d.id}
                                        className="flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-bold rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 disabled:opacity-50 transition-colors shrink-0"
                                    >
                                        <Trash2 className="w-3 h-3" />
                                        {revoking === d.id ? '…' : 'Revoke'}
                                    </button>
                                )}
                            </li>
                        );
                    })}
                    {devices.length === 0 && (
                        <li className="text-[11px] text-telegram-subtext">No other sessions found.</li>
                    )}
                </ul>
            )}

            <button
                onClick={handleSignOutAll}
                disabled={signingOutAll || others.length === 0}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 text-telegram-text transition-colors"
            >
                <Users className="w-3.5 h-3.5" />
                {signingOutAll ? 'Signing out…' : `Sign out all other devices${others.length ? ` (${others.length})` : ''}`}
            </button>
        </div>
    );
}
