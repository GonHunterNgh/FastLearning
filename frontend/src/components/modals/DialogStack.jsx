import React, { Suspense, useEffect, useRef, useState } from 'react';
import ErrorBoundary from '../ErrorBoundary.jsx';
import { MODAL_IDS, MODAL_COMPONENTS } from './modalRegistry.js';
import { registerModalLifecycleResolver, resolveModalLifecycleCallback } from './useModal.js';
import { hasStandaloneGuard, useFocusTrap } from '../../hooks/useModalGuards.js';

const HelpModal = MODAL_COMPONENTS[MODAL_IDS.HELP];

/**
 * DialogTrapShell — Tập trung ARIA dialog semantics, Tab focus trap & focus restoration
 * cho toàn bộ modal trong stack (tránh lặp ở 13+ modal component con).
 */
function DialogTrapShell({ modalId, isTop, children }) {
  const shellRef = useRef(null);
  const [hasInnerDialog, setHasInnerDialog] = useState(false);

  useFocusTrap(shellRef, isTop);

  useEffect(() => {
    const el = shellRef.current;
    if (!el || typeof el.querySelector !== 'function') return undefined;
    const syncRole = () => {
      const inner = el.querySelector('[role="dialog"], [role="alertdialog"]');
      setHasInnerDialog(Boolean(inner));
    };
    syncRole();
    if (typeof MutationObserver === 'function') {
      const obs = new MutationObserver(syncRole);
      obs.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['role'] });
      return () => obs.disconnect();
    }
    return undefined;
  }, [modalId]);

  return (
    <div
      ref={shellRef}
      className="dialog-stack-layer"
      data-modal-id={modalId}
      role={hasInnerDialog ? undefined : 'dialog'}
      aria-modal={hasInnerDialog ? undefined : 'true'}
      tabIndex={-1}
    >
      {children}
    </div>
  );
}

/**
 * DialogStack - Quản lý tập trung toàn bộ modal/dialog trong ứng dụng.
 * 
 * Tính năng chính:
 * 1. Stack mảng: Hỗ trợ modal lồng nhau (nested modals, LIFO).
 * 2. ESC Guard: ESC chỉ đóng modal trên cùng của stack bằng capture listener.
 * 3. Sentinel Protocol: Đồng bộ lifecycle X, ESC và browser Back qua một closer duy nhất.
 * 4. Tách biệt hoàn toàn ~15 boolean state khỏi App.jsx.
 */
export default function DialogStack({
  activeModals = [],
  closeModal,
  closeTopModal,
  modalProps = {},
}) {
  const modalPropsRef = useRef(modalProps);
  modalPropsRef.current = modalProps;
  const activeModalsRef = useRef(activeModals);
  activeModalsRef.current = activeModals;

  // Đăng ký lifecycle resolver đồng bộ giữa DialogStack, modalProps và useModal
  useEffect(() => {
    registerModalLifecycleResolver((modalId) => {
      const modal = activeModalsRef.current.find((m) => m.id === modalId);
      const baseProps = modalPropsRef.current?.[modalId] || {};
      return modal?.props?.onClose || baseProps.onClose || null;
    });

    return () => {
      registerModalLifecycleResolver(null);
    };
  }, []);

  // ESC Key Listener ở cấp độ Stack: capture listener on window
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && activeModals.length > 0) {
        // Nested confirm outside stack must retain topmost semantics
        if (hasStandaloneGuard()) {
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();

        const topModal = activeModals[activeModals.length - 1];
        const baseProps = modalProps[topModal.id] || {};
        const lifecycleOnClose =
          resolveModalLifecycleCallback(topModal.id, activeModals) ||
          topModal.props?.onClose ||
          baseProps.onClose;

        if (typeof lifecycleOnClose === 'function') {
          lifecycleOnClose();
        } else if (closeTopModal) {
          closeTopModal();
        } else if (closeModal) {
          closeModal(topModal.id);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [activeModals, closeModal, closeTopModal, modalProps]);

  if (!activeModals || activeModals.length === 0) {
    return null;
  }

  return (
    <ErrorBoundary>
      {activeModals.map((modal, index) => {
        const modalId = modal.id;
        const Component = MODAL_COMPONENTS[modalId];
        if (!Component) return null;

        const isTop = index === activeModals.length - 1;
        const baseProps = modalProps[modalId] || {};
        const lifecycleOnClose = modal.props?.onClose || baseProps.onClose;
        const handleModalClose = () => {
          if (typeof lifecycleOnClose === 'function') {
            lifecycleOnClose();
          } else {
            closeModal(modalId);
          }
        };

        const mergedProps = {
          ...baseProps,
          ...modal.props,
          isOpen: true,
          onClose: handleModalClose,
        };

        // Render từng modal theo ID với fallback Suspense + focus trap / ARIA dialog shell
        switch (modalId) {
          case MODAL_IDS.HELP:
            return (
              <DialogTrapShell key={modalId} modalId={modalId} isTop={isTop}>
                <Suspense fallback={null}>
                  <HelpModal
                    {...mergedProps}
                    onSelectMode={mergedProps.onSelectMode}
                  />
                </Suspense>
              </DialogTrapShell>
            );

          case MODAL_IDS.REMINDER_ONBOARDING:
            return (
              <DialogTrapShell key={modalId} modalId={modalId} isTop={isTop}>
                <Suspense fallback={null}>
                  <Component
                    {...mergedProps}
                    onDone={mergedProps.onDone || mergedProps.onClose}
                  />
                </Suspense>
              </DialogTrapShell>
            );

          default:
            return (
              <DialogTrapShell key={modalId} modalId={modalId} isTop={isTop}>
                <Suspense fallback={null}>
                  <Component {...mergedProps} />
                </Suspense>
              </DialogTrapShell>
            );
        }
      })}
    </ErrorBoundary>
  );
}
