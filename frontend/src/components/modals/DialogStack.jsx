import React, { Suspense, useEffect } from 'react';
import ErrorBoundary from '../ErrorBoundary.jsx';
import { MODAL_IDS, MODAL_COMPONENTS } from './modalRegistry.js';

const HelpModal = MODAL_COMPONENTS[MODAL_IDS.HELP];

/**
 * DialogStack - Quản lý tập trung toàn bộ modal/dialog trong ứng dụng.
 * 
 * Tính năng chính:
 * 1. Stack mảng: Hỗ trợ modal lồng nhau (nested modals, LIFO).
 * 2. ESC Guard: ESC chỉ đóng modal trên cùng của stack.
 * 3. Sentinel Protocol: Sẵn sàng kết nối với navigation popstate ở Phase 6.
 * 4. Tách biệt hoàn toàn ~15 boolean state khỏi App.jsx.
 */
export default function DialogStack({
  activeModals = [],
  closeModal,
  closeTopModal,
  modalProps = {},
}) {
  // ESC Key Listener ở cấp độ Stack: Luôn ưu tiên đóng modal trên cùng
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && activeModals.length > 0) {
        if (closeTopModal) {
          closeTopModal();
        } else if (closeModal) {
          closeModal(activeModals[activeModals.length - 1].id);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeModals, closeModal, closeTopModal]);

  if (!activeModals || activeModals.length === 0) {
    return null;
  }

  return (
    <ErrorBoundary>
      {activeModals.map((modal) => {
        const modalId = modal.id;
        const Component = MODAL_COMPONENTS[modalId];
        if (!Component) return null;

        const baseProps = modalProps[modalId] || {};
        const mergedProps = {
          ...baseProps,
          ...modal.props,
          isOpen: true,
          onClose: () => closeModal(modalId),
        };

        // Render từng modal theo ID với fallback Suspense
        switch (modalId) {
          case MODAL_IDS.HELP:
            return (
              <HelpModal
                key={modalId}
                {...mergedProps}
                onSelectMode={mergedProps.onSelectMode}
              />
            );

          case MODAL_IDS.REMINDER_ONBOARDING:
            return (
              <Suspense key={modalId} fallback={null}>
                <Component
                  {...mergedProps}
                  onDone={mergedProps.onDone || mergedProps.onClose}
                />
              </Suspense>
            );

          default:
            return (
              <Suspense key={modalId} fallback={null}>
                <Component {...mergedProps} />
              </Suspense>
            );
        }
      })}
    </ErrorBoundary>
  );
}
