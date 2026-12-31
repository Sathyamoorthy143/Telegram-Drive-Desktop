import * as api from '../../../api';
import {
  StorageInsights as Shared,
  StorageOverview as SharedOverview,
  computeStorageStats,
  CATEGORY_COLORS,
} from '@shared/ui/StorageInsights';

export { computeStorageStats, CATEGORY_COLORS };
export type { TypeStat, StorageApi, StorageInsightsProps } from '@shared/ui/StorageInsights';
export type { FolderStat, StorageFolderInput, StorageOverviewData } from '@shared/ui/StorageOverview/stats';
export { buildStorageOverview } from '@shared/ui/StorageOverview/stats';
export { storageScanTargets, fetchAllFolderFiles } from '@shared/ui/StorageOverview/loader';

export function StorageInsights(props: any) {
  return <Shared {...props} api={api} />;
}

export function StorageOverview(props: any) {
  return <SharedOverview {...props} api={api} />;
}
