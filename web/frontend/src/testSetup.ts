// Shared jsdom shims for component tests (vitest setup file).

// Node >= 22 exposes a global `localStorage` accessor that resolves to
// `undefined` unless the process was started with `--localstorage-file`.
// In jsdom environments that accessor shadows the jsdom implementation, so
// tests see `undefined`. Install a small in-memory Storage shim when missing.
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear() { data.clear(); },
    getItem(key: string) { return data.has(key) ? data.get(key)! : null; },
    key(index: number) { return Array.from(data.keys())[index] ?? null; },
    removeItem(key: string) { data.delete(key); },
    setItem(key: string, value: string) { data.set(String(key), String(value)); },
  };
}

if (typeof window !== 'undefined') {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    let available = false;
    try { available = !!window[key]; } catch { available = false; }
    if (!available) {
      try {
        Object.defineProperty(globalThis, key, {
          value: memoryStorage(),
          configurable: true,
          writable: true,
        });
      } catch { /* ignore read-only globals */ }
    }
  }
}

if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
