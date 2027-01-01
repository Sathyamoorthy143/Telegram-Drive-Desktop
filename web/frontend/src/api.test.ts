// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  setOrgContext, setOrgToken, getOrgToken, setOrgSlug, getOrgSlug,
  moveFiles, copyFiles, searchFiles, getTrash, starFile,
  getSettings, createShare, searchFilesAdvanced, isOrgAuthError,
  getFavorites, getRecent, getTags, setTags, touchRecent,
  getActivity, clearActivity, logActivity, renameFolder,
} from './api';

describe('org-context guards', () => {
  it('master wrappers work without org context (deferred rejection only)', () => {
    setOrgContext(null);
    // These return promises; only assert they don't throw synchronously.
    // Swallow the inevitable network rejection (no backend in tests).
    expect(() => moveFiles([], []).catch(() => {})).not.toThrow();
    expect(() => searchFiles('x').catch(() => {})).not.toThrow();
  });

  it('keeps per-org token slots isolated', () => {
    setOrgContext(null);
    setOrgToken('tok-a', 'org-a');
    setOrgToken('tok-b', 'org-b');
    try {
      expect(getOrgToken('org-a')).toBe('tok-a');
      expect(getOrgToken('org-b')).toBe('tok-b');
      setOrgContext('org-a');
      expect(getOrgToken()).toBe('tok-a');
      // Clearing one org keeps the other signed in.
      setOrgToken(null, 'org-a');
      expect(getOrgToken('org-a')).toBeNull();
      expect(getOrgToken('org-b')).toBe('tok-b');
    } finally {
      setOrgToken(null, 'org-b');
      setOrgContext(null);
    }
  });

  it('tracks the org slug hint alongside context', () => {
    setOrgContext('org-a');
    setOrgSlug('acme');
    try {
      expect(getOrgSlug()).toBe('acme');
      setOrgContext(null);
      expect(getOrgSlug()).toBeNull();
    } finally {
      setOrgContext(null);
    }
  });

  it('detects org auth failures from status or message', () => {
    expect(isOrgAuthError({ status: 401, message: 'nope' })).toBe(true);
    expect(isOrgAuthError({ status: 403, message: 'Forbidden' })).toBe(false);
    expect(isOrgAuthError(new Error('Authentication required (org login or master admin)'))).toBe(true);
    expect(isOrgAuthError(new Error('Unauthorized'))).toBe(true);
    expect(isOrgAuthError(new Error('folder access denied'))).toBe(false);
  });

  it('namespace-sensitive wrappers refuse under org context', () => {
    setOrgContext('org-1');
    try {
      // Still master-only (no org equivalent by design).
      expect(() => getTrash()).toThrow(/organization context/);
      expect(() => getSettings()).toThrow(/organization context/);
      // Move/copy/search/rename gained org endpoints — no longer refused.
      expect(() => moveFiles([], []).catch(() => {})).not.toThrow();
      expect(() => searchFiles('x').catch(() => {})).not.toThrow();
      expect(() => searchFilesAdvanced('x').catch(() => {})).not.toThrow();
    } finally {
      setOrgContext(null);
    }
  });
});

describe('org-context routing (meta/share/activity parity)', () => {
  const okRes = (body: string) => ({
    ok: true,
    status: 200,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => body,
  });
  const urlOf = (i: number) => String(vi.mocked(fetch).mock.calls[i][0]);

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => okRes('[]')));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setOrgContext(null);
  });

  it('meta wrappers hit /api/org/{id}/meta/* under org context', async () => {
    setOrgContext('org-1');
    await getFavorites();
    expect(urlOf(0)).toContain('/api/org/org-1/meta/favorites');
    await getRecent();
    expect(urlOf(1)).toContain('/api/org/org-1/meta/recent');
    await starFile(1, 2, true);
    expect(urlOf(2)).toContain('/api/org/org-1/meta/star');
    await setTags(1, ['a'], 2);
    expect(urlOf(3)).toContain('/api/org/org-1/meta/tags');
    await touchRecent(1, 2, 'f.pdf', 10);
    expect(urlOf(4)).toContain('/api/org/org-1/meta/touch');
    // getTags unwraps the {tags} envelope to the bare array consumers need.
    expect(await getTags(1)).toEqual([]);
  });

  it('share and activity wrappers hit org endpoints under org context', async () => {
    setOrgContext('org-1');
    await createShare(1, 2);
    expect(urlOf(0)).toContain('/api/org/org-1/share');
    await getActivity();
    expect(urlOf(1)).toContain('/api/org/org-1/activity');
    await logActivity('star', 'd', 'n');
    expect(urlOf(2)).toContain('/api/org/org-1/activity');
    await clearActivity();
    expect(urlOf(3)).toContain('/api/org/org-1/activity/clear');
  });

  it('master wrappers stay on /api/* without org context', async () => {
    setOrgContext(null);
    await getFavorites();
    expect(urlOf(0)).toContain('/api/meta/favorites');
    expect(urlOf(0)).not.toContain('/api/org/');
    await starFile(1, 2, true);
    expect(urlOf(1)).toContain('/api/meta/star');
    await createShare(1, 2);
    expect(urlOf(2)).toContain('/api/share');
    expect(urlOf(2)).not.toContain('/api/org/');
    await getActivity();
    expect(urlOf(3)).toContain('/api/activity');
    // Master getTags still unwraps the {tags} envelope.
    expect(await getTags(1)).toEqual([]);
  });

  it('move/copy/search/rename hit /api/org/{id}/* under org context', async () => {
    setOrgContext('org-1');
    await moveFiles([1], [], 2, 3);
    expect(urlOf(0)).toContain('/api/org/org-1/files/move');
    await copyFiles([1], [], 2, 3);
    expect(urlOf(1)).toContain('/api/org/org-1/files/copy');
    await searchFiles('report');
    expect(urlOf(2)).toContain('/api/org/org-1/files/search?query=report');
    await searchFilesAdvanced('report', { file_type: 'pdf' });
    expect(urlOf(3)).toContain('/api/org/org-1/files/search?query=report');
    expect(urlOf(3)).toContain('file_type=pdf');
    await renameFolder(7, 'New Name');
    expect(urlOf(4)).toContain('/api/org/org-1/folders/7/rename');
    // None of them touched a master endpoint.
    for (let i = 0; i < 5; i++) expect(urlOf(i)).not.toMatch(/\/api\/files\/|\/api\/folders\//);
  });

  it('move/copy/search/rename stay on master endpoints without org context', async () => {
    setOrgContext(null);
    await moveFiles([1], [], 2, 3);
    expect(urlOf(0)).toContain('/api/files/move');
    await copyFiles([1], [], 2, 3);
    expect(urlOf(1)).toContain('/api/files/copy');
    await searchFiles('report');
    expect(urlOf(2)).toContain('/api/files/search?query=report');
    await renameFolder(7, 'New Name');
    expect(urlOf(3)).toContain('/api/folders/7/rename');
    for (let i = 0; i < 4; i++) expect(urlOf(i)).not.toContain('/api/org/');
  });
});
