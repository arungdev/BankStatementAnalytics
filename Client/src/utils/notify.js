// Lightweight app-wide toast notification bus (replaces blocking window.alert dialogs).
const listeners = new Set();
let nextId = 1;

export function notify(message, tone = 'error') {
  const text = typeof message === 'string'
    ? message
    : message?.message || message?.error || 'Something went wrong. Please try again.';
  if (!text) return;
  const item = { id: nextId++, text: String(text), tone };
  listeners.forEach(fn => fn(item));
}

export function subscribeNotices(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
