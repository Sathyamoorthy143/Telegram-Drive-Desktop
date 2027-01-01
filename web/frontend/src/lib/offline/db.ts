// Offline cache on IndexedDB (free-tier rule: no server-side cache — the
// browser stores what it already downloaded).
//
// Replaces the multi-MB synchronous localStorage listings cache for the
// folder browser: IDB writes are async (no main-thread jank) and the store
// is quota-friendly. localStorage stays as the first fallback because it
// works even where IndexedDB is blocked (private mode, storage policy);
// this lib is the second, larger tier.
//
// Every IDB call degrades to a no-op when IndexedDB is unavailable — the
// cache must never break the live fetch path.

const DB_NAME = 'td-offline';
const DB_VERSION = 1;

/** Object stores. `listings` holds folder → row-array snapshots. */
export const OFFLINE_STORES = ['listings', 'blobs', 'meta'] as const;
export type OfflineStore = (typeof OFFLINE_STORES)[number];

/** Listings older than this are ignored on read (freshness window). */
export const LISTING_TTL_MS = 24 * 60 * 60 * 1000; // 24h

export interface CachedListing<T = any> {
    at: number;
    files: T[];
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function idbAvailable(): boolean {
    try {
        return typeof indexedDB !== 'undefined' && indexedDB !== null;
    } catch {
        return false;
    }
}

/** Open (once) the offline database. Resolves null when unavailable. */
export function openOfflineDb(): Promise<IDBDatabase | null> {
    if (!idbAvailable()) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                for (const store of OFFLINE_STORES) {
                    if (!db.objectStoreNames.contains(store)) {
                        // listings/blobs key by path-ish string; meta for kv flags.
                        db.createObjectStore(store);
                    }
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
            req.onblocked = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
    return dbPromise;
}

/** Test seam: drop the cached connection (used when the DB is deleted). */
export function resetOfflineDb(): void {
    dbPromise = null;
}

async function run<T>(
    store: OfflineStore,
    mode: IDBTransactionMode,
    fn: (s: IDBObjectStore) => IDBRequest<T>
): Promise<T | null> {
    const db = await openOfflineDb();
    if (!db) return null;
    return new Promise<T | null>((resolve) => {
        try {
            const tx = db.transaction(store, mode);
            const req = fn(tx.objectStore(store));
            req.onsuccess = () => resolve(req.result ?? null);
            req.onerror = () => resolve(null);
            tx.onabort = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

/** Put a structured-cloneable value at `key`. Returns false on failure. */
export async function idbPut(store: OfflineStore, key: IDBValidKey, value: any): Promise<boolean> {
    const r = await run(store, 'readwrite', (s) => s.put(value, key));
    // put() resolves with the key on success — null means it failed.
    return r !== null;
}

/** Get the value at `key`, or null when missing/failed. */
export async function idbGet<T = any>(store: OfflineStore, key: IDBValidKey): Promise<T | null> {
    return run<T>(store, 'readonly', (s) => s.get(key) as IDBRequest<T>);
}

/** Delete the value at `key`. Returns false on failure. */
export async function idbDel(store: OfflineStore, key: IDBValidKey): Promise<boolean> {
    // Note: IDBRequest from delete() resolves with undefined on success, so
    // completion is observed on the transaction instead of the request.
    const db = await openOfflineDb();
    if (!db) return false;
    return new Promise<boolean>((resolve) => {
        try {
            const tx = db.transaction(store, 'readwrite');
            tx.objectStore(store).delete(key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
        } catch {
            resolve(false);
        }
    });
}

/** Wipe one store (or all offline data when omitted). Best-effort. */
export async function idbClear(store?: OfflineStore): Promise<boolean> {
    const db = await openOfflineDb();
    if (!db) return false;
    return new Promise<boolean>((resolve) => {
        try {
            const tx = db.transaction(store ? [store] : [...OFFLINE_STORES], 'readwrite');
            if (store) tx.objectStore(store).clear();
            else for (const s of OFFLINE_STORES) tx.objectStore(s).clear();
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
        } catch {
            resolve(false);
        }
    });
}

// ---- Folder listing cache ----

/** Cache key for a folder listing ('root' for the top level). */
export function folderKey(folderId: number | string | null | undefined): string {
    return folderId === null || folderId === undefined || folderId === '' ? 'root' : String(folderId);
}

/**
 * Freshness check (pure): an entry is fresh when written within `ttl`.
 * `now` is injectable for tests.
 */
export function isFresh(at: number, now: number = Date.now(), ttl: number = LISTING_TTL_MS): boolean {
    return Number.isFinite(at) && now - at >= 0 && now - at <= ttl;
}

/**
 * Validate a raw cached entry (pure): returns the rows only when the shape
 * is sane, regardless of age — staleness is the caller's policy decision
 * (offline fallback intentionally serves stale rows).
 */
export function readListing<T = any>(entry: any): T[] | null {
    if (!entry || typeof entry !== 'object') return null;
    const { at, files } = entry as CachedListing<T>;
    if (typeof at !== 'number' || !Array.isArray(files)) return null;
    return files;
}

/** Persist a folder listing. Returns false when IDB is unavailable. */
export async function saveFolderListing<T = any>(
    folderId: number | string | null | undefined,
    files: T[]
): Promise<boolean> {
    const entry: CachedListing<T> = { at: Date.now(), files };
    return idbPut('listings', folderKey(folderId), entry);
}

/**
 * Load a folder listing. `requireFresh` (default false) drops entries older
 * than the TTL; offline fallback passes false so a stale list still beats
 * an empty screen. Null when missing/unavailable.
 */
export async function loadFolderListing<T = any>(
    folderId: number | string | null | undefined,
    opts: { requireFresh?: boolean; now?: number; ttl?: number } = {}
): Promise<T[] | null> {
    const raw = await idbGet<CachedListing<T>>('listings', folderKey(folderId));
    const files = readListing<T>(raw);
    if (!files) return null;
    if (opts.requireFresh && !isFresh(raw!.at, opts.now ?? Date.now(), opts.ttl ?? LISTING_TTL_MS)) {
        return null;
    }
    return files;
}

/**
 * One-time migration of the legacy synchronous localStorage snapshots
 * (`files_cache:*`, written by Dashboard) into IndexedDB. Best-effort:
 * never throws, never deletes the localStorage copy (it is the tier-1
 * fallback until the service worker ships).
 */
export async function migrateLocalStorageListings(): Promise<number> {
    if (typeof localStorage === 'undefined') return 0;
    let migrated = 0;
    try {
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('files_cache:')) keys.push(k);
        }
        for (const k of keys) {
            try {
                const parsed = JSON.parse(localStorage.getItem(k) || '');
                const files = readListing(parsed);
                if (!files) continue;
                const folderId = k.slice('files_cache:'.length);
                const ok = await idbPut('listings', folderId === 'root' ? 'root' : folderId, {
                    at: typeof parsed.at === 'number' ? parsed.at : Date.now(),
                    files,
                });
                if (ok) migrated += 1;
            } catch {
                /* skip malformed entry */
            }
        }
    } catch {
        /* storage disabled — nothing to migrate */
    }
    return migrated;
}
