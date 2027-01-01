// Unit tests for the SSE event-stream helpers: frame parsing (chunk splits,
// heartbeats, comments), kind → query invalidation mapping, and the
// session.revoked refetch rule (client doesn't know its own device_id).
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api', () => ({
  API_BASE: '',
  getOrgToken: () => null,
  getAuthSession: vi.fn(),
}));

vi.mock('../lib/session', () => ({
  getDeviceToken: () => null,
  setDeviceToken: vi.fn(),
  notifySessionRevoked: vi.fn(),
}));

import { parseSseFrames, queryKeysForEvent, handleEvent, type SseFrame } from './useEventStream';
import * as api from '../api';
import { setDeviceToken, notifySessionRevoked } from '../lib/session';
import type { QueryClient } from '@tanstack/react-query';

const getAuthSession = () => api.getAuthSession as unknown as ReturnType<typeof vi.fn>;

function fakeQc() {
  return { invalidateQueries: vi.fn() } as unknown as QueryClient & {
    invalidateQueries: ReturnType<typeof vi.fn>;
  };
}

describe('parseSseFrames', () => {
  it('parses a complete event/data frame', () => {
    const { frames, rest } = parseSseFrames(
      'event: file.uploaded\ndata: {"kind":"file.uploaded","scope":"master","payload":{"name":"a.txt"}}\n\n'
    );
    expect(rest).toBe('');
    expect(frames).toHaveLength(1);
    expect(frames[0].kind).toBe('file.uploaded');
    expect(frames[0].payload.payload.name).toBe('a.txt');
  });

  it('skips heartbeat comments and the connect comment', () => {
    const { frames, rest } = parseSseFrames(': connected\n\n: ping\n\nevent: x\ndata: {"a":1}\n\n');
    expect(rest).toBe('');
    expect(frames.map((f) => f.kind)).toEqual(['x']);
  });

  it('keeps a partial frame in rest and reassembles across chunks', () => {
    const chunk1 = 'event: file.dele';
    const chunk2 = 'ted\ndata: {"kind":"file.deleted"}\n\nevent: folder.updated\ndata: {"kind":"folder.updated"}\n\n';
    const first = parseSseFrames(chunk1);
    expect(first.frames).toHaveLength(0);
    expect(first.rest).toBe('event: file.dele');
    const second = parseSseFrames(first.rest + chunk2);
    expect(second.frames.map((f) => f.kind)).toEqual(['file.deleted', 'folder.updated']);
    expect(second.rest).toBe('');
  });

  it('tolerates malformed JSON payloads without throwing', () => {
    const { frames } = parseSseFrames('event: weird\ndata: not-json\n\n');
    expect(frames).toHaveLength(1);
    expect(frames[0].kind).toBe('weird');
    expect(frames[0].payload).toBeNull();
  });

  it('ignores a data-less frame (comment-only block)', () => {
    const { frames } = parseSseFrames('event: nothing\n\n');
    expect(frames).toHaveLength(0);
  });
});

describe('queryKeysForEvent', () => {
  it('maps file events to their caches', () => {
    expect(queryKeysForEvent('file.uploaded')).toEqual([['files'], ['recent']]);
    expect(queryKeysForEvent('file.deleted')).toEqual([['files'], ['trash'], ['favorites']]);
    expect(queryKeysForEvent('file.restored')).toEqual([['files'], ['trash']]);
    expect(queryKeysForEvent('folder.updated')).toEqual([['folders'], ['files']]);
  });

  it('returns nothing for unknown kinds', () => {
    expect(queryKeysForEvent('session.revoked')).toEqual([]);
    expect(queryKeysForEvent('mystery')).toEqual([]);
  });
});

describe('handleEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('invalidates the mapped caches for a file event', async () => {
    const qc = fakeQc();
    await handleEvent({ kind: 'file.deleted', payload: {} }, qc);
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['files'] });
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['trash'] });
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['favorites'] });
    expect(getAuthSession()).not.toHaveBeenCalled();
  });

  it('session.revoked + still authenticated → refresh device list only', async () => {
    getAuthSession().mockResolvedValue({ authenticated: true, device_id: 'd1' });
    const qc = fakeQc();
    await handleEvent({ kind: 'session.revoked', payload: {} }, qc);
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['devices'] });
    expect(setDeviceToken).not.toHaveBeenCalled();
    expect(notifySessionRevoked).not.toHaveBeenCalled();
  });

  it('session.revoked + unauthenticated → clear token and notify', async () => {
    getAuthSession().mockResolvedValue({ authenticated: false });
    const qc = fakeQc();
    await handleEvent({ kind: 'session.revoked', payload: {} }, qc);
    expect(setDeviceToken).toHaveBeenCalledWith(null);
    expect(notifySessionRevoked).toHaveBeenCalledWith('master');
    expect(qc.invalidateQueries).not.toHaveBeenCalled();
  });

  it('session.revoked + session refetch fails → refresh device list', async () => {
    getAuthSession().mockRejectedValue(new Error('boom'));
    const qc = fakeQc();
    await handleEvent({ kind: 'session.revoked', payload: {} }, qc);
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['devices'] });
    expect(notifySessionRevoked).not.toHaveBeenCalled();
  });
});
