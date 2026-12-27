import { useEffect, useState } from 'react';
import { FiAlertCircle, FiCheckCircle, FiInfo, FiX } from 'react-icons/fi';
import { subscribeNotices } from '../utils/notify';

export default function NoticeHost() {
  const [items, setItems] = useState([]);

  useEffect(() => subscribeNotices(item => {
    setItems(prev => [...prev.slice(-3), item]);
    setTimeout(() => {
      setItems(prev => prev.filter(x => x.id !== item.id));
    }, 5500);
  }), []);

  if (items.length === 0) return null;

  return (
    <div className="notice-host" aria-live="polite" aria-atomic="false">
      {items.map(item => {
        const Icon = item.tone === 'success' ? FiCheckCircle : item.tone === 'info' ? FiInfo : FiAlertCircle;
        return (
          <div key={item.id} className={`notice-toast notice-toast--${item.tone}`} role={item.tone === 'error' ? 'alert' : 'status'}>
            <Icon size={16} style={{ flexShrink: 0 }} />
            <span className="notice-toast-text">{item.text}</span>
            <button
              type="button"
              className="ui-notice-close"
              onClick={() => setItems(prev => prev.filter(x => x.id !== item.id))}
              aria-label="Dismiss notification"
            >
              <FiX size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
