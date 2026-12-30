import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { AutoSync as Shared } from '@shared/ui/AutoSync';

export function AutoSync(props: any) {
  const handlePick = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (selected && typeof selected === 'string') {
        const name = selected.split(/[/\\]/).pop() || selected;
        return { name, token: selected };
      }
      return null;
    } catch {
      return null;
    }
  };

  const handleSync = async (token: any, cloudFolderId: number | null, _opts?: any) => {
    await invoke('cmd_upload_folder', { path: token, folderId: cloudFolderId ?? null });
  };

  return <Shared {...props} onPickLocal={handlePick} onSync={handleSync} />;
}
