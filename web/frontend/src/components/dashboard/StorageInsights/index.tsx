import * as api from '../../../api';
import { StorageInsights as Shared } from '@shared/ui/StorageInsights';

export { computeStorageStats, CATEGORY_COLORS } from '@shared/ui/StorageInsights';
export type { TypeStat, StorageApi } from '@shared/ui/StorageInsights';

export function StorageInsights(props: any) {
  return <Shared {...props} api={api} />;
}