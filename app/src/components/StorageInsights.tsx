import { StorageInsights as Shared, StorageOverview as SharedOverview } from '@shared/ui/StorageInsights';
import { storageApi } from '../services/sharedApi';

export function StorageInsights(props: any) {
  return <Shared {...props} api={storageApi} />;
}

export function StorageOverview(props: any) {
  return <SharedOverview {...props} api={storageApi} />;
}
