// Realtime device sync via Server-Sent Events (`GET /api/events`).
//
// Uses fetch + ReadableStream instead of EventSource: the backend reads the
// subscriber's scope only from `x-org-token` / `Authorization` headers, and
// EventSource can't send headers. One long-lived stream per dashboard
// replaces per-poll invalidation; TanStack Query does the refetching.
//
// Reconnect forever with exponential backoff (Render Free sleeps, deploys,
// laptop lid): a dead backend must not become an error storm, and a healthy
// one must be re-subscribed quickly after the first failure.

import { useEffect, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as api from '../api';
import { getDeviceToken, setDeviceToken, notifySessionRevoked } from '../lib/session';

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;

export type EventStreamStatus = 'connecting' | 'open' | 'reconnecting';

export interface SseFrame {
    kind: string;
    payload: any;
}

/**
 * Pure SSE frame parser. The wire format is `event: <kind>\n
 * data: <json>\n\n`; heartbeats are `: ping\n\n` comments. Chunks may split
 * a frame anywhere, so the unparsed tail is returned for the next call.
 */
export function parseSseFrames(buffer: string): { frames: SseFrame[]; rest: string } {
    const frames: SseFrame[] = [];
    let rest = buffer;
    for (;;) {
        const idx = rest.indexOf('\n\n');
        if (idx === -1) break;
        const raw = rest.slice(0, idx);
        rest = rest.slice(idx + 2);
        let kind = 'message';
        const dataLines: string[] = [];
        for (const line of raw.split('\n')) {
            if (line.startsWith(':')) continue; // comment / heartbeat
            if (line.startsWith('event:')) kind = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
        }
        if (dataLines.length === 0) continue;
        let payload: any = null;
        try { payload = JSON.parse(dataLines.join('\n')); } catch { /* keep raw null */ }
        frames.push({ kind, payload });
    }
    return { frames, rest };
}

/**
 * Pure mapping: event kind → query-key prefixes to invalidate (prefix match
 * covers `['files', folderId]` etc.). Unknown kinds invalidate nothing.
 */
export function queryKeysForEvent(kind: string): (readonly unknown[])[] {
    switch (kind) {
        case 'file.uploaded':
            return [['files'], ['recent']];
        case 'file.deleted':
            return [['files'], ['trash'], ['favorites']];
        case 'file.restored':
            return [['files'], ['trash']];
        case 'file.moved':
            // Forwarding rewrites message ids in both folders.
            return [['files'], ['favorites'], ['recent']];
        case 'folder.updated':
            return [['folders'], ['files']];
        case 'org.alert':
            // Alerts are polled by useOrgAlerts (no query cache), but the
            // activity log view is keyed — nudge it if it's mounted.
            return [['activity']];
        default:
            return [];
    }
}

/**
 * Apply one event. `session.revoked` is special: the client doesn't know its
 * own device_id, so it re-reads `/auth/session` — an unauthenticated answer
 * means *this* device was revoked (clear token + notify), otherwise just
 * refresh the device list.
 */
export async function handleEvent(frame: SseFrame, qc: QueryClient): Promise<void> {
    if (frame.kind === 'session.revoked') {
        try {
            const sess = await api.getAuthSession();
            if (sess && sess.authenticated === false) {
                setDeviceToken(null);
                notifySessionRevoked('master');
            } else {
                qc.invalidateQueries({ queryKey: ['devices'] });
            }
        } catch {
            qc.invalidateQueries({ queryKey: ['devices'] });
        }
        return;
    }
    for (const key of queryKeysForEvent(frame.kind)) {
        qc.invalidateQueries({ queryKey: key });
    }
}

/**
 * Open (and keep open) the SSE stream for the current session. Returns the
 * connection status; disabled under vitest so tests never open sockets
 * (the pure helpers above are unit-tested instead).
 */
export function useEventStream(): EventStreamStatus {
    const qc = useQueryClient();
    const [status, setStatus] = useState<EventStreamStatus>('connecting');
    const qcRef = useRef(qc);
    qcRef.current = qc;

    useEffect(() => {
        if (import.meta.env.MODE === 'test') return;

        let cancelled = false;
        let failures = 0;
        let controller: AbortController | null = null;

        const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

        const connect = async () => {
            while (!cancelled) {
                controller = new AbortController();
                try {
                    const headers: Record<string, string> = { Accept: 'text/event-stream' };
                    // Same credential rules as api(): org token wins over the
                    // master device token so an org session never leaks the
                    // master credential on the wire.
                    const orgToken = api.getOrgToken();
                    if (orgToken) headers['X-Org-Token'] = orgToken;
                    else {
                        const deviceToken = getDeviceToken();
                        if (deviceToken) headers['Authorization'] = `Bearer ${deviceToken}`;
                    }
                    const res = await fetch(`${api.API_BASE}/api/events`, {
                        headers,
                        cache: 'no-store',
                        signal: controller.signal,
                    });
                    if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`);
                    setStatus('open');
                    const reader = res.body.getReader();
                    const decoder = new TextDecoder();
                    let buf = '';
                    let firstChunk = true;
                    while (!cancelled) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        if (firstChunk) {
                            // A stream that delivered bytes is a healthy
                            // backend: restart the backoff clock.
                            firstChunk = false;
                            failures = 0;
                        }
                        buf += decoder.decode(value, { stream: true });
                        const { frames, rest } = parseSseFrames(buf);
                        buf = rest;
                        for (const frame of frames) {
                            if (cancelled) break;
                            await handleEvent(frame, qcRef.current);
                        }
                    }
                } catch {
                    // fall through to reconnect (abort on unmount lands here too)
                }
                if (cancelled) break;
                setStatus('reconnecting');
                failures += 1;
                await sleep(Math.min(INITIAL_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS));
            }
        };

        void connect();
        return () => {
            cancelled = true;
            controller?.abort();
        };
    }, []);

    return status;
}
