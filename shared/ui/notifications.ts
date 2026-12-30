export interface AppNotification {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  body?: string;
  ts: number;
  read: boolean;
}

const KEY = 'td_notifications';
const EVT = 'td:notify';

export function getNotifications(): AppNotification[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
}

export function pushNotification(n: { type?: AppNotification['type']; title: string; body?: string }) {
  const item: AppNotification = {
    id: Math.random().toString(36).slice(2),
    type: n.type || 'info',
    title: n.title,
    body: n.body,
    ts: Date.now(),
    read: false,
  };
  const list = getNotifications();
  list.unshift(item);
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 100))); } catch {}
  try { window.dispatchEvent(new CustomEvent(EVT, { detail: item })); } catch {}
  return item;
}

export function markAllRead() {
  const list = getNotifications().map((x) => ({ ...x, read: true }));
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
  try { window.dispatchEvent(new Event(EVT)); } catch {}
}

export function clearNotifications() {
  try { localStorage.setItem(KEY, '[]'); } catch {}
  try { window.dispatchEvent(new Event(EVT)); } catch {}
}
