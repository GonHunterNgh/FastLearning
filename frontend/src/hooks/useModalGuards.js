import { useEffect, useRef } from 'react';

const escStack = [];
let escListenerAttached = false;

function handleGlobalKeyDown(e) {
  if (e.key !== 'Escape') return;
  const top = escStack[escStack.length - 1];
  if (top) top.onClose();
}

function pushGuard(guard) {
  escStack.push(guard);
  if (!escListenerAttached) {
    window.addEventListener('keydown', handleGlobalKeyDown);
    escListenerAttached = true;
  }
}

function popGuard(guard) {
  const i = escStack.indexOf(guard);
  if (i >= 0) escStack.splice(i, 1);
  if (escStack.length === 0 && escListenerAttached) {
    window.removeEventListener('keydown', handleGlobalKeyDown);
    escListenerAttached = false;
  }
}

let scrollLockCount = 0;
function acquireScrollLock() {
  if (scrollLockCount === 0 && typeof document !== 'undefined') {
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function releaseScrollLock() {
  if (typeof document === 'undefined') return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = '';
  }
}

/**
 * Guard cho modal: Esc đóng modal trên cùng + body scroll-lock (refcount).
 * BẮT BUỘC gọi trước mọi early-return `if (!isOpen) return null`.
 */
export function useModalGuards(isOpen, onClose, options = {}) {
  const { closeOnEsc = true, lockScroll = true } = options;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;
    const guard = { onClose: () => onCloseRef.current() };
    if (closeOnEsc) pushGuard(guard);
    if (lockScroll) acquireScrollLock();
    return () => {
      if (closeOnEsc) popGuard(guard);
      if (lockScroll) releaseScrollLock();
    };
  }, [isOpen, closeOnEsc, lockScroll]);
}

// Chỉ xuất cho test unit (node --test) — không dùng ngoài hook.
export { pushGuard, popGuard, acquireScrollLock, releaseScrollLock };
