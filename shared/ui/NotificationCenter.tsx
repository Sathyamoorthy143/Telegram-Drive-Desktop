import { useEffect, useState } from 'react';
import { Bell, X, CheckCheck, Trash2 } from 'lucide-react';
import { getNotifications, markAllRead, clearNotifications, pushNotification, type AppNotification } from './notifications';

export interface NotificationCenterProps {
  /** Optional class for the trigger button. */
  className?: string;
}

export function NotificationCenter({ className }: NotificationCenterProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>(() => getNotifications());

  useEffect(() => {
    const refresh = () => setItems(getNotifications());
    window.addEventListener('td:notify', refresh);
    return () => window.removeEventListener('td:notify', refresh);
  }, []);

  const unread = items.filter((i) => !i.read).length;

  const toggle = () => {
    if (!open) markAllRead();
    setOpen((v) => !v);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggle}
        className={className || 'inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-telegram-hover text-telegram-subtext relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 transition-colors'}
        title="Notifications"
        aria-label="Notifications"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Bell className="w-4 h-4" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[190]" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-2 w-80 max-h-96 overflow-y-auto custom-scrollbar bg-telegram-surface border border-telegram-border rounded-xl shadow-2xl z-[200]">
            <div className="flex items-center justify-between px-3 py-2.5 border-b border-telegram-border">
              <span className="text-sm font-semibold text-telegram-text">Notifications</span>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => { markAllRead(); setItems(getNotifications()); }} className="p-1.5 rounded-lg hover:bg-telegram-hover text-telegram-subtext focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60" title="Mark all read" aria-label="Mark all notifications as read">
                  <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => { clearNotifications(); setItems([]); }} className="p-1.5 rounded-lg hover:bg-telegram-hover text-telegram-subtext focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60" title="Clear" aria-label="Clear all notifications">
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-telegram-hover text-telegram-subtext focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60" title="Close" aria-label="Close notifications">
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
            {items.length === 0 ? (
              <p className="px-3 py-6 text-sm text-telegram-subtext text-center">No notifications yet.</p>
            ) : (
              <ul className="py-1">
                {items.map((n) => (
                  <li key={n.id} className="px-3 py-2 border-b border-telegram-border/40 last:border-b-0">
                    <div className="flex items-start gap-2">
                      <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        n.type === 'success' ? 'bg-green-500' :
                        n.type === 'error' ? 'bg-red-500' :
                        n.type === 'warning' ? 'bg-yellow-500' : 'bg-blue-500'
                      }`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-telegram-text font-medium truncate">{n.title}</p>
                        {n.body && <p className="text-xs text-telegram-subtext truncate">{n.body}</p>}
                        <p className="text-[10px] text-telegram-subtext/70 mt-0.5">{new Date(n.ts).toLocaleTimeString()}</p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// Re-export push for convenience
export { pushNotification };
