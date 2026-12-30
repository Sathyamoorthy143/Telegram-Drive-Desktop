import { callApi } from '../services/apiBridge';
import { AutoSync as Shared } from '@shared/ui/AutoSync';

export function AutoSync(props: any) {
  const handlePick = async () => {
    const selected = window.prompt('Enter local folder path to sync:');
    if (selected && selected.trim()) {
      const path = selected.trim();
      const name = path.split(/[/\\]/).pop() || path;
      return { name, token: path };
    }
    return null;
  };

  const handleSync = async (token: any, cloudFolderId: number | null, _opts?: any) => {
    await callApi('cmd_upload_folder', { path: token, folderId: cloudFolderId ?? null });
  };

  return <Shared {...props} onPickLocal={handlePick} onSync={handleSync} />;
}
