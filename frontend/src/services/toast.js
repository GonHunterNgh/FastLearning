let items = [];
const listeners = new Set();
let seq = 0;
const MAX_TOASTS = 4;

function emit() {
  const snapshot = items;
  listeners.forEach((fn) => fn(snapshot));
}

export function subscribeToToasts(fn) {
  listeners.add(fn);
  if (items.length) fn(items);
  return () => listeners.delete(fn);
}

export function dismissToast(id) {
  const item = items.find((t) => t.id === id);
  if (!item) return;
  clearTimeout(item.timer);
  items = items.filter((t) => t.id !== id);
  emit();
}

export function toast(message, options = {}) {
  const { type = 'info', key = null, duration, action = null } = options;
  if (key && items.some((t) => t.key === key)) return null;
  const ms = duration ?? (type === 'error' ? 8000 : 4000);
  const id = ++seq;
  const timer = setTimeout(() => dismissToast(id), ms);
  if (typeof timer?.unref === 'function') timer.unref();
  const item = { id, message, type, key, action, timer };
  items = [...items, item];
  while (items.length > MAX_TOASTS) {
    const oldest = items[0];
    clearTimeout(oldest.timer);
    items = items.slice(1);
  }
  emit();
  return id;
}
