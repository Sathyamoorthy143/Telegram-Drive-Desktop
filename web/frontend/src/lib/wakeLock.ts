/**
 * Keep the screen awake while uploads are running (works in Chrome, the
 * Android WebView and installed PWAs). Does nothing when the API is missing.
 */
let lock: { release: () => Promise<void>; addEventListener?: (type: string, cb: () => void) => void } | null = null;

export async function setUploadKeepAwake(active: boolean): Promise<void> {
  try {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: string) => Promise<typeof lock> };
    };
    if (!nav.wakeLock) return;
    if (active && !lock) {
      const sentinel = await nav.wakeLock.request('screen');
      if (sentinel) {
        lock = sentinel;
        sentinel.addEventListener?.('release', () => {
          lock = null;
        });
      }
    } else if (!active && lock) {
      const current = lock;
      lock = null;
      await current.release();
    }
  } catch {
    // Not allowed or not visible: uploads continue as before.
  }
}
