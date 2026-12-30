import { AutoSync as Shared } from '@shared/ui/AutoSync';
import * as api from '../../../api';

export function AutoSync(props: any) {
  const handlePick = async () => {
    try {
      const h = await (window as any).showDirectoryPicker();
      return { name: h.name, token: h };
    } catch {
      return null;
    }
  };

  const allowed = (name: string, size: number, opts: any) => {
    const exts = (opts?.exts || '').split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean);
    if (exts.length > 0 && !exts.some((e: string) => name.toLowerCase().endsWith(e))) return false;
    if (opts?.minSize && size < opts.minSize * 1024 * 1024) return false;
    return true;
  };

  const walk = async (dirHandle: any, cloudId: number | null, opts: any) => {
    const cloudFiles = await api.getFiles(cloudId ?? undefined);
    const byName = new Map((cloudFiles || []).map((f: any) => [f.name, f]));
    const entries: any[] = [];
    for await (const [name, h] of dirHandle.entries()) entries.push({ name, h });

    for (const e of entries) {
      if (e.h.kind === 'file') {
        const file = await e.h.getFile();
        if (!allowed(e.name, file.size, opts)) continue;
        const existing = byName.get(e.name);
        const conflict = existing && existing.size !== file.size ? 'diff' : existing ? 'same' : 'none';
        if (existing && existing.size === file.size) continue; // skip identical
        if (existing && opts?.conflictMode === 'skip') continue;
        let targetName = e.name;
        if (existing && opts?.conflictMode === 'rename') {
          const dot = e.name.lastIndexOf('.');
          const base = dot > 0 ? e.name.slice(0, dot) : e.name;
          const ext = dot > 0 ? e.name.slice(dot) : '';
          targetName = `${base} (copy)${ext}`;
        }
        const uploadFile = new File([await file.arrayBuffer()], targetName, { type: file.type });
        await api.uploadFile(uploadFile, cloudId ?? undefined);
      }
    }
    for (const e of entries) {
      if (e.h.kind === 'directory') {
        const cloudSub = (cloudFiles || []).find((f: any) => f.type === 'folder' && f.name === e.name);
        let subId = cloudSub?.id;
        if (subId == null) {
          const created: any = await api.createFolder(e.name, cloudId ?? undefined);
          subId = created?.id;
        }
        if (subId != null) await walk(e.h, subId, opts);
      }
    }
  };

  const handleSync = async (token: any, cloudFolderId: number | null, opts?: any) => {
    await walk(token, cloudFolderId, opts || {});
  };

  return <Shared {...props} onPickLocal={handlePick} onSync={handleSync} />;
}
