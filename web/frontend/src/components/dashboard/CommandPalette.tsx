import * as api from '../../api';
import { CommandPalette as Shared } from '@shared/ui/CommandPalette';
import type { CommandPaletteProps } from '@shared/ui/CommandPalette';

export function CommandPalette(props: CommandPaletteProps & { searchFiles?: (q: string) => Promise<any[]> }) {
  return <Shared {...props} searchFiles={props.searchFiles ?? api.searchFiles} />;
}