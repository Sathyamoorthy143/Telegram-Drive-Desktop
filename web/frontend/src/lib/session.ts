/**
 * Per-device session token store (web / desktop / mobile).
 *
 * Every signed-in device receives its own opaque token from the backend
 * (`POST /api/admin/master-unlock` or `POST /api/org/{id}/login`). It is sent
 * as `Authorization: Bearer <token>` (master) or `X-Org-Token` (org members).
 *
 * Storage:
 *  - web: `localStorage` (key `td_device_token`)
 *  - future shells: an OS keychain adapter can be injected via
 *    `setTokenStorage()`; the API surface stays the same.
 *
 * The token is the *only* credential the client keeps: no password and no
 * Telegram session data is ever stored in the browser.
 */

const DEVICE_TOKEN_KEY = 'td_device_token';

export interface TokenStorage {
  get(): string | null;
  set(token: string | null): void;
}

const localTokenStorage: TokenStorage = {
  get() {
    try { return localStorage.getItem(DEVICE_TOKEN_KEY); } catch { return null; }
  },
  set(token) {
    try {
      if (token) localStorage.setItem(DEVICE_TOKEN_KEY, token);
      else localStorage.removeItem(DEVICE_TOKEN_KEY);
    } catch { /* storage unavailable (private mode) */ }
  },
};

let tokenStorage: TokenStorage = localTokenStorage;

/** Swap the backing store (desktop/mobile OS keychain adapters). */
export function setTokenStorage(storage: TokenStorage): void {
  tokenStorage = storage;
}

export function getDeviceToken(): string | null {
  return tokenStorage.get();
}

export function setDeviceToken(token: string | null): void {
  tokenStorage.set(token);
}

export function clearDeviceToken(): void {
  tokenStorage.set(null);
}

export type DevicePlatform = 'web' | 'desktop' | 'mobile';

/** Best-effort platform label sent as `X-Device-Platform`. */
export function devicePlatform(): DevicePlatform {
  if (typeof window === 'undefined') return 'web';
  const w = window as unknown as Record<string, unknown>;
  if (w.__TAURI__ || w.__TAURI_INTERNALS__) {
    // Tauri mobile webviews report Android/iOS user agents.
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod/i.test(ua)) return 'mobile';
    return 'desktop';
  }
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return 'mobile';
  return 'web';
}

/** Human-friendly device name shown in the "Devices" panel. */
export function deviceName(): string {
  try {
    const platform = devicePlatform();
    const ua = navigator.userAgent || '';
    let os = 'Browser';
    if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Linux/i.test(ua)) os = 'Linux';
    const label = platform === 'desktop' ? 'Desktop' : platform === 'mobile' ? 'Mobile' : 'Web';
    return `${label} · ${os}`;
  } catch {
    return 'Unknown device';
  }
}

export interface DeviceSessionInfo {
  authenticated: boolean;
  kind?: 'master' | 'org_member';
  scope?: string;
  role?: string;
  username?: string;
  member_id?: string;
  device_id?: string;
  device_name?: string;
  platform?: string;
  error?: string;
}

export interface DeviceRow {
  id: string;
  scope: string;
  subject_type: string;
  subject_id: string;
  role: string;
  username: string;
  device_name: string;
  platform: string;
  created_at: string | null;
  last_seen_at: string | null;
  expires_at: string | null;
  revoked: boolean;
  current: boolean;
}

/** Custom event fired when the backend rejects this device's session. */
export const SESSION_REVOKED_EVENT = 'td:session-revoked';

export function notifySessionRevoked(kind: 'master' | 'org' | 'unknown'): void {
  try {
    window.dispatchEvent(new CustomEvent(SESSION_REVOKED_EVENT, { detail: { kind } }));
  } catch { /* non-browser */ }
}
