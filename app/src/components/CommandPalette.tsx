import type { CommandPaletteProps } from '@shared/ui/CommandPalette';
import { CommandPalette as Shared } from '@shared/ui/CommandPalette';

export function CommandPalette(props: CommandPaletteProps) {
  return <Shared {...props} />;
}