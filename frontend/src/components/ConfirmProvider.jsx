import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const resolverRef = useRef(null);
  const idRef = useRef(0);

  const confirmDialog = useCallback((options = {}) => new Promise((resolve) => {
    idRef.current += 1;
    resolverRef.current = resolve;
    setRequest({
      id: idRef.current,
      mode: 'confirm',
      title: options.title || 'Xác nhận',
      message: options.message || '',
      confirmLabel: options.confirmLabel || 'Xác nhận',
      cancelLabel: options.cancelLabel || 'Hủy',
      danger: options.danger !== false,
      input: null,
    });
  }), []);

  const promptDialog = useCallback((options = {}) => new Promise((resolve) => {
    idRef.current += 1;
    resolverRef.current = resolve;
    setRequest({
      id: idRef.current,
      mode: 'prompt',
      title: options.title || 'Nhập thông tin',
      message: options.message || '',
      confirmLabel: options.confirmLabel || 'Xác nhận',
      cancelLabel: options.cancelLabel || 'Hủy',
      danger: false,
      input: {
        type: options.inputType || 'text',
        placeholder: options.placeholder || '',
        defaultValue: options.defaultValue || '',
      },
    });
  }), []);

  const settle = useCallback((id, result) => {
    if (!request || id !== request.id) return;
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    if (resolve) resolve(result);
  }, [request]);

  return (
    <ConfirmContext.Provider value={{ confirmDialog, promptDialog }}>
      {children}
      <ConfirmDialog request={request} onSettle={settle} />
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm phải được dùng bên trong <ConfirmProvider>');
  return ctx;
}
