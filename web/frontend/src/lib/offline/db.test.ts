// @vitest-environment jsdom
// Offline IndexedDB cache: pure helpers (keys, freshness, shape validation)
// plus graceful degradation when IndexedDB is unavailable (jsdom has
// localStorage but no indexedDB — exactly the blocked-storage case).
import { describe, it, expect, beforeEach } from 'vitest';
import {
  folderKey,
  isFresh,
  readListing,
  openOfflineDb,
  idbPut,
  idbGet,
  idbDel,
  idbClear,
  saveFolderListing,
  loadFolderListing,
  migrateLocalStorageListings,
  LISTING_TTL_MS,
} from './db';

describe('folderKey', () => {
  it('maps null/undefined/empty to root and stringifies ids', () => {
    expect(folderKey(null)).toBe('root');
    expect(folderKey(undefined)).toBe('root');
    expect(folderKey('')).toBe('root');
    expect(folderKey(0)).toBe('0');
    expect(folderKey(-123)).toBe('-123');
  });
});

describe('isFresh', () => {
  const now = 1_000_000_000_000;
  it('accepts entries within the TTL and rejects older ones', () => {
    expect(isFresh(now - 1000, now)).toBe(true);
    expect(isFresh(now - LISTING_TTL_MS, now)).toBe(true); // boundary inclusive
    expect(isFresh(now - LISTING_TTL_MS - 1, now)).toBe(false);
  });
  it('rejects future timestamps and non-numbers', () => {
    expect(isFresh(now + 60_000, now)).toBe(false);
    expect(isFresh(NaN, now)).toBe(false);
    expect(isFresh(Infinity, now)).toBe(false);
  });
});

describe('readListing', () => {
  it('returns the rows for a well-formed entry', () => {
    expect(readListing({ at: 1, files: [{ id: 1 }] })).toEqual([{ id: 1 }]);
    expect(readListing({ at: 1, files: [] })).toEqual([]);
  });
  it('rejects malformed entries instead of throwing', () => {
    expect(readListing(null)).toBeNull();
    expect(readListing(undefined)).toBeNull();
    expect(readListing('nope')).toBeNull();
    expect(readListing({ at: 'x', files: [] })).toBeNull();
    expect(readListing({ at: 1, files: 'nope' })).toBeNull();
    expect(readListing({ files: [] })).toBeNull();
  });
});

describe('graceful degradation without IndexedDB', () => {
  it('openOfflineDb resolves null and all ops no-op', async () => {
    expect(await openOfflineDb()).toBeNull();
    expect(await idbPut('listings', 'k', { at: 1, files: [] })).toBe(false);
    expect(await idbGet('listings', 'k')).toBeNull();
    expect(await idbDel('listings', 'k')).toBe(false);
    expect(await idbClear('listings')).toBe(false);
    expect(await saveFolderListing(5, [{ id: 1 }])).toBe(false);
    expect(await loadFolderListing(5)).toBeNull();
  });

  it('loadFolderListing returns null (never throws) for any key', async () => {
    expect(await loadFolderListing(null, { requireFresh: true })).toBeNull();
    expect(await loadFolderListing('root')).toBeNull();
  });
});

describe('migrateLocalStorageListings', () => {
  beforeEach(() => localStorage.clear());

  it('copies legacy files_cache:* snapshots without deleting them', async () => {
    localStorage.setItem('files_cache:root', JSON.stringify({ at: Date.now(), files: [{ id: 1 }] }));
    localStorage.setItem('files_cache:-42', JSON.stringify({ at: Date.now(), files: [{ id: 2 }] }));
    localStorage.setItem('unrelated', 'keep-me');
    // No IndexedDB in jsdom → migration degrades to 0 but must not throw
    // and must leave localStorage untouched (tier-1 fallback).
    const migrated = await migrateLocalStorageListings();
    expect(typeof migrated).toBe('number');
    expect(localStorage.getItem('files_cache:root')).toContain('"id":1');
    expect(localStorage.getItem('unrelated')).toBe('keep-me');
  });

  it('skips malformed entries without throwing', async () => {
    localStorage.setItem('files_cache:bad', '{not json');
    localStorage.setItem('files_cache:shape', JSON.stringify({ at: 'nope', files: 'nope' }));
    await expect(migrateLocalStorageListings()).resolves.toBeTypeOf('number');
  });

  it('is a no-op when localStorage is missing', async () => {
    const g = globalThis as any;
    const original = g.localStorage;
    delete g.localStorage;
    try {
      await expect(migrateLocalStorageListings()).resolves.toBe(0);
    } finally {
      g.localStorage = original;
    }
  });
});
