import { useState, useEffect, useCallback, useRef } from 'react';
import { check, Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

interface UpdateState {
    checking: boolean;
    available: boolean;
    downloading: boolean;
    progress: number;
    error: string | null;
    version: string | null;
    notes: string | null;
}

export function useUpdateCheck() {
    const [state, setState] = useState<UpdateState>({
        checking: false,
        available: false,
        downloading: false,
        progress: 0,
        error: null,
        version: null,
        notes: null,
    });
    const [update, setUpdate] = useState<Update | null>(null);
    // Version the user chose to skip for this session.
    const skippedVersionRef = useRef<string | null>(null);
    const lastCheckRef = useRef(0);
    const downloadingRef = useRef(false);

    const checkForUpdates = useCallback(async () => {
        if (downloadingRef.current) return;
        lastCheckRef.current = Date.now();
        setState(s => ({ ...s, checking: true, error: null }));
        try {
            const updateInfo = await check();
            if (updateInfo) {
                setUpdate(updateInfo);
                const skipped = skippedVersionRef.current === updateInfo.version;
                setState(s => ({
                    ...s,
                    checking: false,
                    available: !skipped && !s.downloading,
                    version: updateInfo.version,
                    notes: updateInfo.body ?? null,
                }));
            } else {
                setState(s => ({ ...s, checking: false, available: false }));
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to check for updates';
            setState(s => ({
                ...s,
                checking: false,
                error: message,
            }));
        }
    }, []);

    const downloadAndInstall = useCallback(async () => {
        if (!update) return;

        downloadingRef.current = true;
        setState(s => ({ ...s, downloading: true, progress: 0 }));
        let downloaded = 0;
        let contentLength = 0;

        try {
            await update.downloadAndInstall((event) => {
                if (event.event === 'Started') {
                    const data = event.data as { contentLength?: number };
                    contentLength = data.contentLength || 0;
                } else if (event.event === 'Progress') {
                    const data = event.data as { chunkLength?: number };
                    downloaded += data.chunkLength || 0;
                    if (contentLength > 0) {
                        const pct = Math.round((downloaded / contentLength) * 100);
                        setState(s => ({ ...s, progress: Math.min(pct, 100) }));
                    }
                }
            });

            await relaunch();
        } catch (err: unknown) {
            downloadingRef.current = false;
            const message = err instanceof Error ? err.message : 'Failed to install update';
            setState(s => ({
                ...s,
                downloading: false,
                error: message,
            }));
        }
    }, [update]);

    const dismissUpdate = useCallback(() => {
        setState(s => {
            skippedVersionRef.current = s.version;
            return { ...s, available: false };
        });
    }, []);

    useEffect(() => {
        const initialTimer = setTimeout(() => {
            checkForUpdates();
        }, 5000);
        // Like Chrome or VS Code: keep checking while the app stays open.
        const interval = setInterval(() => {
            checkForUpdates();
        }, 30 * 60 * 1000);
        const onFocus = () => {
            // Throttle focus checks to once every 5 minutes.
            if (Date.now() - lastCheckRef.current > 5 * 60 * 1000) {
                checkForUpdates();
            }
        };
        window.addEventListener('focus', onFocus);
        return () => {
            clearTimeout(initialTimer);
            clearInterval(interval);
            window.removeEventListener('focus', onFocus);
        };
    }, [checkForUpdates]);

    return {
        ...state,
        checkForUpdates,
        downloadAndInstall,
        dismissUpdate,
    };
}
