// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { buildStorageOverview, fetchAllFolderFiles, storageScanTargets } from './index';

describe('buildStorageOverview', () => {
  const folders = [
    { id: 1, name: 'Work', parent_id: null },
    { id: 2, name: 'Reports', parent_id: 1 },
    { id: 3, name: 'Photos', parent_id: null },
  ];
  const files = {
    root: [{ id: 10, name: 'note.txt', size: 100, type: 'file' }],
    '1': [{ id: 11, name: 'plan.pdf', size: 300, type: 'file' }],
    '2': [
      { id: 12, name: 'q1.pdf', size: 500, type: 'file' },
      { id: 13, name: 'q2.pdf', size: 200, type: 'file' },
    ],
    '3': [{ id: 14, name: 'pic.jpg', size: 1000, type: 'file' }],
  };

  it('counts files, folders and subfolders', () => {
    const stats = buildStorageOverview(folders, files);
    expect(stats.totalBytes).toBe(2100);
    expect(stats.fileCount).toBe(5);
    expect(stats.folderCount).toBe(3);
    expect(stats.subfolderCount).toBe(1);
    expect(stats.topLevelFolderCount).toBe(2);
    expect(stats.rootFileCount).toBe(1);
  });

  it('rolls up files per parent folder', () => {
    const stats = buildStorageOverview(folders, files);
    const work = stats.folders.find((f) => f.id === 1)!;
    const reports = stats.folders.find((f) => f.id === 2)!;
    expect(work.directFileCount).toBe(1);
    expect(work.subfolderCount).toBe(1);
    expect(work.recursiveFileCount).toBe(3);
    expect(work.recursiveBytes).toBe(1000);
    expect(reports.directFileCount).toBe(2);
    expect(reports.recursiveBytes).toBe(700);
    expect(stats.root.recursiveFileCount).toBe(5);
    expect(stats.largestFolders[0].id).toBe(1);
    expect(stats.largestFolders.map((f) => f.id)).toContain(3);
  });

  it('treats a missing or cyclic parent as top level', () => {
    const stats = buildStorageOverview(
      [
        { id: 1, name: 'A', parent_id: 2 },
        { id: 2, name: 'B', parent_id: 1 },
        { id: 3, name: 'Orphan', parent_id: 99 },
      ],
      {},
    );
    expect(stats.folderCount).toBe(3);
    expect(stats.topLevelFolderCount).toBe(3);
    expect(stats.subfolderCount).toBe(0);
  });
});

describe('scan loader', () => {
  it('builds root plus every folder as scan targets', () => {
    const targets = storageScanTargets([{ id: 1, name: 'A' }, { id: 1, name: 'dup' }, { id: 2, name: 'B' }]);
    expect(targets.map((t) => t.key)).toEqual(['root', '1', '2']);
  });

  it('pages through results until a short page', async () => {
    const getFiles = vi
      .fn()
      .mockResolvedValueOnce(Array.from({ length: 2000 }, (_, i) => ({ id: i, name: `f${i}`, type: 'file' })))
      .mockResolvedValueOnce([{ id: 2000, name: 'last', type: 'file' }]);
    const rows = await fetchAllFolderFiles({ getFiles }, 5);
    expect(rows).toHaveLength(2001);
    expect(getFiles).toHaveBeenLastCalledWith(5, { limit: 2000, offset: 2000 });
  });

  it('stops when the backend repeats the same rows', async () => {
    const page = Array.from({ length: 2000 }, (_, i) => ({ id: i, name: `f${i}`, type: 'file' }));
    const getFiles = vi.fn().mockResolvedValue(page);
    const rows = await fetchAllFolderFiles({ getFiles }, undefined);
    expect(rows).toHaveLength(2000);
    expect(getFiles).toHaveBeenCalledTimes(2);
  });
});
