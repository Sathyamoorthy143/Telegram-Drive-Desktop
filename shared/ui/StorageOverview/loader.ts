import { STORAGE_ROOT_KEY, type StorageFolderInput } from './stats';

export interface FolderScanApi {
  getFiles: (
    folder_id?: number,
    page?: { limit?: number; offset?: number },
  ) => Promise<any[]>;
}

export interface ScanTarget {
  key: string;
  folderId?: number;
}

/** Web backend clamps one page to 2000 messages. */
export const SCAN_PAGE_LIMIT = 2000;
/** Safety cap per folder (2000 * 10 = 20 000 files). */
export const SCAN_MAX_PAGES = 10;

export function storageScanTargets(folders: StorageFolderInput[]): ScanTarget[] {
  const targets: ScanTarget[] = [{ key: STORAGE_ROOT_KEY, folderId: undefined }];
  const seen = new Set<number>();
  for (const f of folders || []) {
    if (f && typeof f.id === 'number' && !seen.has(f.id)) {
      seen.add(f.id);
      targets.push({ key: String(f.id), folderId: f.id });
    }
  }
  return targets;
}

/**
 * Read all files in one folder. Pages until a short page or no new rows.
 * Desktop returns the full list in one call, so the "no new rows" stop
 * keeps it from looping on duplicate pages.
 */
export async function fetchAllFolderFiles(
  api: FolderScanApi,
  folderId: number | undefined,
  isCancelled?: () => boolean,
): Promise<any[]> {
  const all: any[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (let page = 0; page < SCAN_MAX_PAGES; page++) {
    if (isCancelled?.()) break;
    const rows = await api.getFiles(folderId, { limit: SCAN_PAGE_LIMIT, offset });
    if (!Array.isArray(rows) || rows.length === 0) break;
    let added = 0;
    for (const row of rows) {
      const id = row?.id ?? `${row?.name ?? ''}:${row?.size ?? ''}`;
      const key = `${id}:${row?.name ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(row);
      added++;
    }
    if (rows.length < SCAN_PAGE_LIMIT || added === 0) break;
    offset += rows.length;
  }

  return all;
}

export interface ScanOptions {
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
  isCancelled?: () => boolean;
  onFolderError?: (key: string, error: unknown) => void;
}

/**
 * Scan root and every folder. A failed folder becomes an empty list so one
 * bad channel never hides the rest of the dashboard.
 */
export async function scanStorageFolders(
  api: FolderScanApi,
  folders: StorageFolderInput[],
  options: ScanOptions = {},
): Promise<Record<string, any[]>> {
  const targets = storageScanTargets(folders);
  const out: Record<string, any[]> = {};
  let next = 0;
  let done = 0;
  const total = targets.length;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, total));

  const worker = async () => {
    while (true) {
      if (options.isCancelled?.()) return;
      const index = next++;
      if (index >= total) return;
      const target = targets[index];
      try {
        out[target.key] = await fetchAllFolderFiles(api, target.folderId, options.isCancelled);
      } catch (error) {
        out[target.key] = [];
        options.onFolderError?.(target.key, error);
      }
      done++;
      options.onProgress?.(done, total);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return out;
}
