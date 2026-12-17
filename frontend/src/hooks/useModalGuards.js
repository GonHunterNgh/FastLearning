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

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ');

/**
 * Lấy danh sách phần tử có thể focus (đang hiển thị) bên trong container dialog.
 */
export function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  const nodes = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (!el) return false;
    if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
    if (el.disabled) return false;
    if (typeof el.getClientRects === 'function') {
      return el.getClientRects().length > 0;
    }
    return true;
  });
}

/**
 * Giữ vòng Tab / Shift+Tab nằm gọn bên trong modal container.
 */
export function trapFocusKeyDown(e, container) {
  if (!e || e.key !== 'Tab' || !container) return false;
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    e.preventDefault();
    if (typeof container.focus === 'function') {
      container.focus();
    }
    return true;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const isInside = Boolean(active && typeof container.contains === 'function' && container.contains(active));

  if (e.shiftKey) {
    if (!isInside || active === first || active === container) {
      e.preventDefault();
      last.focus?.();
      return true;
    }
  } else if (!isInside || active === last) {
    e.preventDefault();
    first.focus?.();
    return true;
  }
  return false;
}

/**
 * Focus Trap + Focus Restoration cho modal/dialog đang hoạt động trên đỉnh stack.
 */
export function useFocusTrap(containerRef, isActive) {
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!isActive || typeof document === 'undefined') return undefined;

    previousFocusRef.current = document.activeElement || null;

    const focusInitialElement = () => {
      const container = containerRef?.current;
      if (!container) return;
      const active = document.activeElement;
      if (active && active !== container && container.contains?.(active)) {
        return;
      }
      const autoEl = container.querySelector?.('[autofocus]');
      if (autoEl && typeof autoEl.focus === 'function') {
        autoEl.focus();
        return;
      }
      const focusables = getFocusableElements(container);
      if (focusables.length > 0 && typeof focusables[0].focus === 'function') {
        focusables[0].focus();
      } else if (typeof container.focus === 'function') {
        container.focus();
      }
    };

    const rafId =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(focusInitialElement)
        : setTimeout(focusInitialElement, 0);

    const onKeyDown = (e) => {
      if (e.key !== 'Tab') return;
      if (hasStandaloneGuard() && !containerRef?.current?.querySelector?.('.confirm-dialog-overlay, [role="alertdialog"]')) {
        return;
      }
      trapFocusKeyDown(e, containerRef?.current);
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      else clearTimeout(rafId);
      window.removeEventListener('keydown', onKeyDown, true);

      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === 'function' && prev.isConnected !== false) {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          try { prev.focus(); } catch {}
        }
      }
    };
  }, [containerRef, isActive]);
}

/**
 * Guard cho modal: Esc đóng modal trên cùng + body scroll-lock (refcount) + optional focus trap.
 * BẮT BUỘC gọi trước mọi early-return `if (!isOpen) return null`.
 */
export function useModalGuards(isOpen, onClose, options = {}) {
  const { closeOnEsc = true, isStandalone = false, containerRef = null } = options;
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

  useFocusTrap(containerRef, Boolean(isOpen && containerRef));
}

// Chỉ xuất cho test unit (node --test) — không dùng ngoài hook.
export { pushGuard, popGuard, acquireScrollLock, releaseScrollLock, escStack };
