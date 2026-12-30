import * as api from '../../../api';
import { DuplicateFinder as Shared, findDuplicateGroups } from '@shared/ui/DuplicateFinder';

export { findDuplicateGroups } from '@shared/ui/DuplicateFinder';
export type { DuplicateGroup, DuplicateApi } from '@shared/ui/DuplicateFinder';

export function DuplicateFinder(props: any) {
  return <Shared {...props} api={api} />;
}