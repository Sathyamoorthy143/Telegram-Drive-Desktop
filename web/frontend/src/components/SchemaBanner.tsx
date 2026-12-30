import * as api from '../api';
import { SchemaBanner as Shared } from '@shared/ui/SchemaBanner';

export function SchemaBanner() {
  return <Shared api={api} />;
}