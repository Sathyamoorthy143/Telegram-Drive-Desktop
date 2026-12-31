/**
 * Hooks for the Android Capacitor shell.
 * The native MainActivity calls `window.__tdHandleBack()` on the hardware or
 * gesture Back button, and fires a `td:share` window event when another app
 * shares text or a file into Telegram Drive.
 */
export function installAndroidShellHooks(): void {
  if (typeof window === 'undefined') return;

  (window as unknown as Record<string, unknown>).__tdHandleBack = () => {
    // 1. Close the top-most modal dialog (click its backdrop or press Escape).
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'));
    if (dialogs.length > 0) {
      const dlg = dialogs[dialogs.length - 1];
      const backdrop = dlg.parentElement;
      if (backdrop && backdrop !== document.body && typeof backdrop.className === 'string' && backdrop.className.includes('fixed')) {
        backdrop.click();
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return true;
    }

    // 2. Close the mobile sidebar drawer.
    const drawerBackdrop = Array.from(document.querySelectorAll<HTMLElement>('div.fixed.inset-0')).find(
      (el) => typeof el.className === 'string' && el.className.includes('md:hidden') && el.className.includes('z-40'),
    );
    if (drawerBackdrop) {
      drawerBackdrop.click();
      return true;
    }

    // 3. Close an open context menu / popover overlay.
    const overlay = Array.from(document.querySelectorAll<HTMLElement>('div.fixed.inset-0')).find(
      (el) => typeof el.className === 'string' && el.childElementCount === 0 && !el.className.includes('md:hidden'),
    );
    if (overlay) {
      overlay.click();
      return true;
    }

    return false;
  };
}
