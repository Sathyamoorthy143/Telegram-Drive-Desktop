import { SchemaBanner as Shared } from '@shared/ui/SchemaBanner';
import { schemaApi } from '../services/sharedApi';

export function SchemaBanner() {
  return <Shared api={schemaApi} />;
}