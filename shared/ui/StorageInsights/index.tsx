import { getFileTypeCategory } from '../utils';
import { StorageOverview, type StorageOverviewApi } from '../StorageOverview';
import type { StorageFolderInput } from '../StorageOverview/stats';

/** Accent color per file-type category (bar fill). */
export const CATEGORY_COLORS: Record<string, string> = {
  docs: 'bg-blue-400',
  excel: 'bg-green-400',
  slides: 'bg-orange-400',
  pdf: 'bg-red-400',
  images: 'bg-pink-400',
  video: 'bg-purple-400',
  audio: 'bg-yellow-400',
  archives: 'bg-teal-400',
  text: 'bg-sky-400',
  executable: 'bg-rose-400',
  other: 'bg-telegram-subtext',
};

export type StorageApi = StorageOverviewApi;

export interface TypeStat { count: number; bytes: number }

/** Pure stats computation from a single file list (kept for existing callers/tests). */
export function computeStorageStats(files: any[]): {
  totalBytes: number; fileCount: number; folderCount: number; byType: Record<string, TypeStat>;
} {
  const byType: Record<string, TypeStat> = {};
  let totalBytes = 0, fileCount = 0, folderCount = 0;
  for (const item of files) {
    if (item.type === 'folder') { folderCount++; continue; }
    fileCount++;
    const size = Number(item.size) || 0;
    totalBytes += size;
    const cat = getFileTypeCategory(item.name || '');
    if (!byType[cat]) byType[cat] = { count: 0, bytes: 0 };
    byType[cat].count++;
    byType[cat].bytes += size;
  }
  return { totalBytes, fileCount, folderCount, byType };
}

export interface StorageInsightsProps {
  /** Kept for backwards compatibility; the dashboard now covers all folders. */
  folderId?: number | null;
  folderName?: string;
  onClose: () => void;
  api: StorageApi;
  /** All folders in the drive. The dashboard scans each one. */
  folders?: StorageFolderInput[];
  onOpenFolder?: (folderId: number | null) => void;
}

/**
 * Storage Insights modal. Shows the complete storage dashboard:
 * totals, folder/subfolder counts, files per folder and visuals.
 */
export function StorageInsights({
  onClose, api, folders = [], onOpenFolder,
}: StorageInsightsProps) {
  return (
    <StorageOverview
      variant="modal"
      folders={folders}
      api={api}
      onClose={onClose}
      onOpenFolder={onOpenFolder}
    />
  );
}

export { StorageOverview } from '../StorageOverview';
export type { StorageOverviewProps } from '../StorageOverview';
