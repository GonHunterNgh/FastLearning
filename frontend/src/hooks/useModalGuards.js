import { useEffect, useRef } from 'react';

const escStack = [];
let escListenerAttached = false;

function handleGlobalKeyDown(e) {
  if (e.key !== 'Escape') return;
  const top = escStack[escStack.length - 1];
  if (top && typeof top.onClose === 'function') top.onClose();
}

function pushGuard(guard) {
  escStack.push(guard);
  if (!escListenerAttached && typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('keydown', handleGlobalKeyDown);
    escListenerAttached = true;
  }
}

function popGuard(guard) {
  const i = escStack.indexOf(guard);
  if (i >= 0) escStack.splice(i, 1);
  if (escStack.length === 0 && escListenerAttached && typeof window !== 'undefined' && window.removeEventListener) {
    window.removeEventListener('keydown', handleGlobalKeyDown);
    escListenerAttached = false;
  }
}

let scrollLockCount = 0;
function acquireScrollLock() {
  if (scrollLockCount === 0 && typeof document !== 'undefined' && document.body) {
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function releaseScrollLock() {
  if (typeof document === 'undefined' || !document.body) return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = '';
  }
}

/**
 * Kiểm tra xem có dialog độc lập ngoài stack (như ConfirmDialog) đang mở không
 */
export function hasStandaloneGuard() {
  const hasInDom = typeof document !== 'undefined' && typeof document.querySelector === 'function' && Boolean(
    document.querySelector('.confirm-dialog-overlay, [role="alertdialog"]')
  );
  const hasStandaloneInStack = escStack.some((g) => g && g.isStandalone);
  return hasInDom || hasStandaloneInStack;
}

/**
 * Guard cho modal: Esc đóng modal trên cùng + body scroll-lock (refcount).
 * BẮT BUỘC gọi trước mọi early-return `if (!isOpen) return null`.
 */
export function useModalGuards(isOpen, onClose, options = {}) {
  const { closeOnEsc = true, isStandalone = false } = options;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;
    const guard = { onClose: () => onCloseRef.current(), isStandalone };
    if (closeOnEsc) pushGuard(guard);
    acquireScrollLock();
    return () => {
      if (closeOnEsc) popGuard(guard);
      releaseScrollLock();
    };
  }, [isOpen, closeOnEsc, isStandalone]);
}

// Chỉ xuất cho test unit (node --test) — không dùng ngoài hook.
export { pushGuard, popGuard, acquireScrollLock, releaseScrollLock, escStack };
