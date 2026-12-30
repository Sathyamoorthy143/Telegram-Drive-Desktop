import { useState, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { QueueItem } from '../types';
import { useFileDrop } from './useFileDrop';
import { IStore as Store } from '../services/apiBridge';
import { stat } from '@tauri-apps/plugin-fs';
import { pushNotification } from '@shared/ui/notifications';

interface ProgressPayload {
    id: string;
    percent: number;
    speed?: number;
    eta?: number;
}

const logTransfer = (name: string, type: 'upload' | 'download', size: number, status: 'success' | 'error', error?: string) => {
    try {
        const saved = localStorage.getItem('transfer_logs');
        const logs = saved ? JSON.parse(saved) : [];
        const newLog = {
            id: Math.random().toString(36).substr(2, 9),
            name,
            type,
            size,
            status,
            timestamp: Date.now(),
            error
        };
        logs.push(newLog);
        // Keep only last 1000 logs
        localStorage.setItem('transfer_logs', JSON.stringify(logs.slice(-1000)));
    } catch (e) {
        console.error("Failed to save log:", e);
    }
};

export function useFileUpload(activeFolderId: number | null, store: Store | null) {
    const queryClient = useQueryClient();
    const [uploadQueue, setUploadQueue] = useState<QueueItem[]>([]);
    const [processing, setProcessing] = useState(false);
    const [initialized, setInitialized] = useState(false);
    const cancelledRef = useRef<Set<string>>(new Set());

    // Listen for progress events from Rust
    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        listen<ProgressPayload>('upload-progress', (event) => {
            setUploadQueue(q => q.map(i =>
                i.id === event.payload.id ? { 
                    ...i, 
                    progress: event.payload.percent,
                    speed: event.payload.speed,
                    eta: event.payload.eta 
                } : i
            ));
        }).then(fn => { unlisten = fn; });
        return () => { unlisten?.(); };
    }, []);

    useEffect(() => {
        if (!store || initialized) return;
        store.get<QueueItem[]>('uploadQueue').then((saved) => {
            if (saved && saved.length > 0) {
                const pending = saved.filter(i => i.status === 'pending');
                if (pending.length > 0) {
                    setUploadQueue(pending);
                    toast.info(`Restored ${pending.length} pending uploads`);
                }
            }
            setInitialized(true);
        });
    }, [store, initialized]);

    useEffect(() => {
        if (!store || !initialized) return;
        const pending = uploadQueue.filter(i => i.status === 'pending');
        store.set('uploadQueue', pending).then(() => store.save());
    }, [store, uploadQueue, initialized]);

    useEffect(() => {
        if (processing) return;
        const nextItem = uploadQueue.find(i => i.status === 'pending');
        if (nextItem) {
            processItem(nextItem);
        }
    }, [uploadQueue, processing]);

    const processItem = async (item: QueueItem) => {
        setProcessing(true);
        setUploadQueue(q => q.map(i => i.id === item.id ? { ...i, status: 'uploading', progress: 0 } : i));
        try {
            await invoke('cmd_upload_file', { path: item.path, folderId: item.folderId, transferId: item.id });
            // Check if cancelled during upload
            if (cancelledRef.current.has(item.id)) {
                cancelledRef.current.delete(item.id);
            } else {
                setUploadQueue(q => q.map(i => i.id === item.id ? { ...i, status: 'success', progress: 100 } : i));
                logTransfer(item.path.split(/[/\\]/).pop() || 'Unknown', 'upload', item.size, 'success');
                pushNotification({ type: 'success', title: 'Upload complete', body: item.path.split(/[/\\]/).pop() || 'Unknown' });
                queryClient.invalidateQueries({ queryKey: ['files', item.folderId] });
            }
        } catch (e) {
            if (!cancelledRef.current.has(item.id)) {
                setUploadQueue(q => q.map(i => i.id === item.id ? { ...i, status: 'error', error: String(e) } : i));
                logTransfer(item.path.split(/[/\\]/).pop() || 'Unknown', 'upload', item.size, 'error', String(e));
                toast.error(`Upload failed for ${item.path.split('/').pop()}: ${e}`);
            } else {
                cancelledRef.current.delete(item.id);
            }
        } finally {
            setProcessing(false);
        }
    };

    const handleManualUpload = async () => {
        try {
            const selected = await open({ multiple: true, directory: false });
            if (selected) {
                const paths = Array.isArray(selected) ? selected : [selected];
                await handleDroppedFiles(paths);
            }
        } catch (err) {
            toast.error("Failed to open file dialog or get file info: " + err);
        }
    };

    const handleDroppedFiles = async (paths: string[]) => {
        try {
            const newItems: QueueItem[] = [];
            for (const path of paths) {
                const info = await stat(path);
                newItems.push({
                    id: Math.random().toString(36).substr(2, 9),
                    path,
                    size: info.size,
                    folderId: activeFolderId,
                    status: 'pending'
                });
            }
            
            setUploadQueue(prev => [...prev, ...newItems]);
            toast.info(`Queued ${paths.length} files for upload`);
        } catch (err) {
            toast.error("Failed to process dropped files: " + err);
        }
    };

    const handleFolderUpload = async () => {
        try {
            const selected = await open({ multiple: false, directory: true });
            if (selected && typeof selected === 'string') {
                toast.info(`Scanning folder: ${selected.split(/[/\\]/).pop()}`);
                await invoke('cmd_upload_folder', { path: selected, folderId: activeFolderId });
                toast.success("Folder upload finished");
                queryClient.invalidateQueries({ queryKey: ['files', activeFolderId] });
            }
        } catch (e) {
            toast.error("Failed to upload folder: " + e);
        }
    };

    const cancelAll = () => {
        setUploadQueue(q => {
            const uploading = q.find(i => i.status === 'uploading');
            if (uploading) cancelledRef.current.add(uploading.id);
            return q
                .filter(i => i.status !== 'pending')
                .map(i => i.status === 'uploading' ? { ...i, status: 'cancelled' as const } : i);
        });
        toast.info('All uploads cancelled');
    };

    const { isDragging } = useFileDrop();

    return {
        uploadQueue,
        setUploadQueue,
        handleManualUpload,
        handleFolderUpload,
        handleDroppedFiles,
        cancelAll,
        isDragging
    };
}
