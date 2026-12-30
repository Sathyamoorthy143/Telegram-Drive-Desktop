import { StorageInsights as Shared } from '@shared/ui/StorageInsights';
import { storageApi } from '../services/sharedApi';

export function StorageInsights(props: any) {
  return <Shared {...props} api={storageApi} />;
}