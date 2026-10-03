import React, { useEffect, useState } from 'react';
import { useModalGuards } from '../hooks/useModalGuards';

export default function ConfirmDialog({ request, onSettle }) {
  const [value, setValue] = useState('');
  const isPrompt = request?.mode === 'prompt';

  useModalGuards(Boolean(request), () => {
    if (request) onSettle(request.id, isPrompt ? null : false);
  });

  useEffect(() => {
    setValue(request?.input?.defaultValue || '');
  }, [request?.id]);

  if (!request) return null;

  const handleConfirm = () => {
    if (isPrompt) {
      onSettle(request.id, value);
    } else {
      onSettle(request.id, true);
    }
  };

  return (
    <div
      className="modal-overlay confirm-dialog-overlay"
      onClick={() => onSettle(request.id, isPrompt ? null : false)}
    >
      <div
        className="modal-dialog confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={request.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title" style={{ fontSize: 16 }}>{request.title}</h2>
        </div>
        <div className="modal-body" style={{ gap: 12 }}>
          <p className="confirm-dialog-message">{request.message}</p>
          {isPrompt && (
            <input
              className="form-input confirm-dialog-input"
              type={request.input.type}
              placeholder={request.input.placeholder}
              value={value}
              autoFocus
              aria-label={request.title}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleConfirm(); }}
            />
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={() => onSettle(request.id, isPrompt ? null : false)}>
            {request.cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${request.danger ? 'btn-danger' : 'btn-primary'} confirm-dialog-confirm`}
            onClick={handleConfirm}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
