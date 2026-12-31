import { getFileTypeCategory } from '../utils';

/** Key used for files that live directly in Saved Messages (root). */
export const STORAGE_ROOT_KEY = 'root';

export interface StorageFolderInput {
  id: number;
  name: string;
  parent_id?: number | null;
}

export interface StorageTypeStat {
  count: number;
  bytes: number;
}

export interface FolderStat {
  /** null for the root (Saved Messages). */
  id: number | null;
  name: string;
  parentId: number | null;
  path: string;
  depth: number;
  /** Files directly inside this folder (not children). */
  directFileCount: number;
  directBytes: number;
  /** Number of direct child folders. */
  subfolderCount: number;
  /** Files in this folder plus all nested subfolders. */
  recursiveFileCount: number;
  recursiveBytes: number;
  children: FolderStat[];
}

export interface StorageOverviewData {
  totalBytes: number;
  fileCount: number;
  folderCount: number;
  subfolderCount: number;
  topLevelFolderCount: number;
  rootFileCount: number;
  rootBytes: number;
  byType: Record<string, StorageTypeStat>;
  root: FolderStat;
  /** All folders in tree order (root excluded). */
  folders: FolderStat[];
  /** Folders sorted by total bytes, biggest first. */
  largestFolders: FolderStat[];
}

/** Resolve a folder's parent, treating missing parents and cycles as top level. */
function effectiveParent(f: StorageFolderInput, byId: Map<number, StorageFolderInput>): number | null {
  const initial = f.parent_id ?? null;
  if (initial == null || !byId.has(initial)) return null;
  let pid: number | null = initial;
  const seen = new Set<number>([f.id]);
  while (pid != null && byId.has(pid)) {
    if (seen.has(pid)) return null;
    seen.add(pid);
    pid = byId.get(pid)!.parent_id ?? null;
  }
  return initial;
}

/**
 * Build complete storage stats from a folder list and per-folder file lists.
 * Pure and platform independent: shared by Windows, web and Android.
 *
 * `filesByFolder` keys are folder id strings; root files use `STORAGE_ROOT_KEY`.
 */
export function buildStorageOverview(
  folders: StorageFolderInput[],
  filesByFolder: Record<string, any[]>,
): StorageOverviewData {
  const byId = new Map<number, StorageFolderInput>();
  for (const f of folders || []) {
    if (f && typeof f.id === 'number') byId.set(f.id, f);
  }

  const parentOf = new Map<number, number | null>();
  for (const f of byId.values()) parentOf.set(f.id, effectiveParent(f, byId));

  const roots: StorageFolderInput[] = [];
  const childrenOf = new Map<number, StorageFolderInput[]>();
  for (const f of byId.values()) {
    const pid = parentOf.get(f.id) ?? null;
    if (pid === null) {
      roots.push(f);
    } else {
      const list = childrenOf.get(pid);
      if (list) list.push(f);
      else childrenOf.set(pid, [f]);
    }
  }

  const byType: Record<string, StorageTypeStat> = {};
  let totalBytes = 0;
  let fileCount = 0;
  let subfolderCount = 0;
  for (const pid of parentOf.values()) if (pid !== null) subfolderCount++;
  const flat: FolderStat[] = [];

  const keyOf = (folder: StorageFolderInput | null) =>
    folder ? String(folder.id) : STORAGE_ROOT_KEY;

  const build = (
    folder: StorageFolderInput | null,
    parentId: number | null,
    depth: number,
    parentPath: string,
  ): FolderStat => {
    const name = folder ? folder.name : 'Saved Messages';
    const path = folder ? (parentPath ? `${parentPath} / ${name}` : name) : name;
    const rows = (filesByFolder && filesByFolder[keyOf(folder)]) || [];

    let directFileCount = 0;
    let directBytes = 0;
    for (const f of rows) {
      if (!f || f.type === 'folder') continue;
      const size = Number(f.size) || 0;
      directFileCount++;
      directBytes += size;
      totalBytes += size;
      fileCount++;
      const cat = getFileTypeCategory(f.name || '');
      if (!byType[cat]) byType[cat] = { count: 0, bytes: 0 };
      byType[cat].count++;
      byType[cat].bytes += size;
    }

    const kids = (folder ? childrenOf.get(folder.id) : roots) || [];
    const children = kids
      .map((k) => build(k, folder ? folder.id : null, depth + 1, path))
      .sort((a, b) => b.recursiveBytes - a.recursiveBytes || a.name.localeCompare(b.name));

    let recursiveFileCount = directFileCount;
    let recursiveBytes = directBytes;
    for (const c of children) {
      recursiveFileCount += c.recursiveFileCount;
      recursiveBytes += c.recursiveBytes;
    }

    const stat: FolderStat = {
      id: folder ? folder.id : null,
      name,
      parentId: folder ? parentId : null,
      path,
      depth,
      directFileCount,
      directBytes,
      subfolderCount: children.length,
      recursiveFileCount,
      recursiveBytes,
      children,
    };
    if (folder) flat.push(stat);
    return stat;
  };

  const root = build(null, null, 0, '');
  const largestFolders = flat
    .slice()
    .sort(
      (a, b) =>
        b.recursiveBytes - a.recursiveBytes ||
        b.recursiveFileCount - a.recursiveFileCount ||
        a.name.localeCompare(b.name),
    )
    .slice(0, 5);

  return {
    totalBytes,
    fileCount,
    folderCount: byId.size,
    subfolderCount,
    topLevelFolderCount: roots.length,
    rootFileCount: root.directFileCount,
    rootBytes: root.directBytes,
    byType,
    root,
    folders: flat,
    largestFolders,
  };
}
