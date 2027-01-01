// @vitest-environment jsdom
// DevicesPanel: list sessions, revoke one, sign out all others. Uses the
// real react-query cache so the ['devices'] key (refreshed by the
// session.revoked SSE event) is exercised end to end.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), loading: vi.fn(() => 't'), dismiss: vi.fn() },
}));

vi.mock('../../api', async (importOriginal) => {
  const mod: any = await importOriginal();
  return {
    ...mod,
    getDevices: vi.fn(),
    revokeDevice: vi.fn(),
    logoutAllDevices: vi.fn(),
  };
});

import { toast } from 'sonner';
import * as api from '../../api';
import { DevicesPanel, formatLastSeen } from './DevicesPanel';

const getDevices = () => api.getDevices as unknown as ReturnType<typeof vi.fn>;
const revokeDevice = () => api.revokeDevice as unknown as ReturnType<typeof vi.fn>;
const logoutAllDevices = () => api.logoutAllDevices as unknown as ReturnType<typeof vi.fn>;

const DEVICES = [
  { id: 'd1', scope: 'master', subject_type: 'user', subject_id: 'u1', role: 'owner', username: 'me',
    device_name: 'This Browser', platform: 'web', created_at: null, last_seen_at: new Date().toISOString(),
    expires_at: null, revoked: false, current: true },
  { id: 'd2', scope: 'master', subject_type: 'user', subject_id: 'u1', role: 'owner', username: 'me',
    device_name: 'Pixel 7', platform: 'android', created_at: null, last_seen_at: null,
    expires_at: null, revoked: false, current: false },
  { id: 'd3', scope: 'master', subject_type: 'user', subject_id: 'u1', role: 'owner', username: 'me',
    device_name: 'Old Laptop', platform: 'linux', created_at: null, last_seen_at: null,
    expires_at: null, revoked: true, current: false },
];

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DevicesPanel />
    </QueryClientProvider>
  );
}

describe('DevicesPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDevices().mockResolvedValue(DEVICES);
  });

  it('lists devices with current/revoked badges and skips revoking current/revoked rows', async () => {
    renderPanel();
    expect(await screen.findByText('Pixel 7')).toBeTruthy();
    expect(screen.getByText('This device')).toBeTruthy();
    expect(screen.getByText('Revoked')).toBeTruthy();
    // Revoke button only for the active non-current row.
    const revokeButtons = screen.getAllByRole('button', { name: /Revoke/ });
    expect(revokeButtons).toHaveLength(1);
    expect(screen.queryByText('Old Laptop')).toBeTruthy();
  });

  it('revokes a device and refreshes the list', async () => {
    revokeDevice().mockResolvedValue({ ok: true, device_id: 'd2' });
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /Revoke/ }));
    await waitFor(() => expect(revokeDevice()).toHaveBeenCalledWith('d2'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    // After refresh the mock still returns d2, but a second fetch proves the
    // invalidation round-trip happened.
    await waitFor(() => expect(getDevices().mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it('signs out all other devices (keep_current=true) and reports the count', async () => {
    logoutAllDevices().mockResolvedValue({ ok: true, revoked: 1 });
    renderPanel();
    // Wait for the device list to load — while loading, `others` is empty
    // and the button is correctly disabled.
    await screen.findByText('Pixel 7');
    const btn = await screen.findByRole('button', { name: /Sign out all other devices/ });
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(logoutAllDevices()).toHaveBeenCalledWith(true));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Signed out 1 other device'));
  });

  it('surfaces load failures without crashing', async () => {
    getDevices().mockRejectedValue(new Error('boom'));
    renderPanel();
    expect(await screen.findByText(/Couldn’t load devices: boom/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Sign out all other devices/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('formatLastSeen handles null/invalid/recent timestamps', () => {
    expect(formatLastSeen(null)).toBe('never');
    expect(formatLastSeen('not-a-date')).toBe('never');
    expect(formatLastSeen(new Date(Date.now() - 5_000).toISOString())).toBe('just now');
    expect(formatLastSeen(new Date(Date.now() - 120_000).toISOString())).toBe('2m ago');
    expect(formatLastSeen(new Date(Date.now() - 7_200_000).toISOString())).toBe('2h ago');
    expect(formatLastSeen(new Date(Date.now() - 3 * 86_400_000).toISOString())).toBe('3d ago');
  });
});
