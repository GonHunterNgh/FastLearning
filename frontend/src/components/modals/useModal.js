import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { STARTUP_MODAL_PRIORITIES } from './modalRegistry.js';
import historyAdapter from '../../navigation/historyAdapter.js';

/**
 * @typedef {Object} ModalItem
 * @property {string} id - Định danh duy nhất của modal
 * @property {Object} [props] - Các props bổ sung truyền vào modal
 * @property {number} [priority] - Độ ưu tiên hiển thị (dành cho startup queue)
 */

/**
 * Logic thuần tuý quản lý danh sách modal dạng Stack (LIFO) & Hàng đợi ưu tiên Startup.
 * Phục vụ cả môi trường React và unit test độc lập.
 */
export function createModalStack(initialModals = [], options = {}) {
  let activeModals = [...initialModals];
  let startupQueue = [];
  const listeners = new Set();

  const notify = () => {
    listeners.forEach((fn) => {
      try {
        fn([...activeModals]);
      } catch (e) {
        console.error('Modal listener error:', e);
      }
    });
  };

  return {
    /**
     * Mở modal và đẩy lên đỉnh stack. Nếu modal đã mở thì cập nhật props và đưa lên đỉnh.
     */
    open(id, props = {}) {
      if (!id) return;
      const existingIdx = activeModals.findIndex((m) => m.id === id);
      if (existingIdx >= 0) {
        const existing = activeModals[existingIdx];
        activeModals.splice(existingIdx, 1);
        activeModals.push({
          id,
          props: { ...existing.props, ...props },
          priority: existing.priority,
        });
      } else {
        activeModals.push({ id, props });
      }
      notify();
    },

    /**
     * Đóng modal cụ thể theo ID.
     */
    close(id) {
      if (!id) return;
      const prevLen = activeModals.length;
      activeModals = activeModals.filter((m) => m.id !== id);
      if (activeModals.length !== prevLen) {
        notify();
      }
    },

    /**
     * Đóng modal trên cùng của stack (tiêu thụ phím ESC hoặc thao tác Back vật lý).
     * @returns {boolean} True nếu có modal được đóng, False nếu stack rỗng.
     */
    closeTop() {
      if (activeModals.length === 0) return false;
      activeModals.pop();
      notify();
      return true;
    },

    /**
     * Kiểm tra có modal nào đang mở không.
     */
    hasOpenModal() {
      return activeModals.length > 0;
    },

    /**
     * Kiểm tra có thể nuốt sự kiện Back (Sentinel protocol) không.
     */
    canConsumeBack() {
      return activeModals.length > 0;
    },

    /**
     * Trả về danh sách bản sao các modal đang mở.
     */
    getActiveModals() {
      return [...activeModals];
    },

    /**
     * Đẩy một modal vào hàng đợi startup theo độ ưu tiên.
     */
    enqueueStartup(id, { priority, props = {} } = {}) {
      const p = priority !== undefined ? priority : (STARTUP_MODAL_PRIORITIES[id] || 0);
      startupQueue.push({ id, priority: p, props });
      startupQueue.sort((a, b) => b.priority - a.priority);
    },

    /**
     * Rút modal startup có độ ưu tiên cao nhất tiếp theo.
     */
    popNextStartup() {
      if (startupQueue.length === 0) return null;
      return startupQueue.shift();
    },

    /**
     * Đăng ký lắng nghe thay đổi của stack.
     */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const ModalContext = createContext(null);

/**
 * Hook quản lý Modal Stack trong React Component.
 */
export function useModalStack(initialModals = []) {
  const [activeModals, setActiveModals] = useState(initialModals);
  const stackRef = useRef(null);

  if (!stackRef.current) {
    stackRef.current = createModalStack(initialModals);
    stackRef.current.subscribe((next) => {
      setActiveModals(next);
    });
  }

  const openModal = useCallback((id, props = {}) => {
    stackRef.current.open(id, props);
    historyAdapter.pushModalSentinel(id);
  }, []);

  const closeModal = useCallback((id) => {
    stackRef.current.close(id);
    historyAdapter.consumeModalSentinel();
  }, []);

  const closeTopModal = useCallback(() => {
    const closed = stackRef.current.closeTop();
    if (closed) {
      historyAdapter.consumeModalSentinel();
    }
    return closed;
  }, []);

  const hasOpenModal = useCallback(() => {
    return stackRef.current.hasOpenModal();
  }, []);

  const canConsumeBack = useCallback(() => {
    return stackRef.current.canConsumeBack();
  }, []);

  const isModalOpen = useCallback(
    (id) => {
      return activeModals.some((m) => m.id === id);
    },
    [activeModals]
  );

  return {
    activeModals,
    openModal,
    closeModal,
    closeTopModal,
    hasOpenModal,
    canConsumeBack,
    isModalOpen,
  };
}

/**
 * Provider bọc ứng dụng để cung cấp ModalContext.
 */
export function ModalProvider({ children, initialModals = [] }) {
  const modalState = useModalStack(initialModals);
  return React.createElement(ModalContext.Provider, { value: modalState }, children);
}

/**
 * Hook cho các component con gọi để thao tác với Modal Manager.
 */
export function useModal() {
  const context = useContext(ModalContext);
  if (!context) {
    throw new Error('useModal must be used within a ModalProvider or passed directly');
  }
  return context;
}
