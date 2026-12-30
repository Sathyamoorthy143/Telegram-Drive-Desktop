import { DuplicateFinder as Shared } from '@shared/ui/DuplicateFinder';
import { duplicateApi } from '../services/sharedApi';

export function DuplicateFinder(props: any) {
  return <Shared {...props} api={duplicateApi} />;
}