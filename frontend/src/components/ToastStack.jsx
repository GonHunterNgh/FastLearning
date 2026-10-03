import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { subscribeToToasts, dismissToast } from '../services/toast';

const ICONS = { success: CheckCircle2, error: AlertTriangle, info: Info };

export default function ToastStack() {
  const [toasts, setToasts] = useState([]);
  useEffect(() => subscribeToToasts(setToasts), []);

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => {
        const Icon = ICONS[t.type] || Info;
        return (
          <div key={t.id} className={`toast-item toast-${t.type}`}>
            <Icon size={18} className="toast-type-icon" aria-hidden="true" />
            <span className="toast-message">{t.message}</span>
            {t.action && (
              <button
                type="button"
                className="toast-action-btn"
                onClick={() => { dismissToast(t.id); t.action.onClick(); }}
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              className="toast-close-btn"
              aria-label="Đóng thông báo"
              onClick={() => dismissToast(t.id)}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
