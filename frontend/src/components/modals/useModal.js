import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { STARTUP_MODAL_PRIORITIES } from './modalRegistry.js';
import historyAdapter from '../../navigation/historyAdapter.js';

/**
 * @typedef {Object} ModalItem
 * @property {string} id - Định danh duy nhất của modal
 * @property {Object} [props] - Các props bổ sung truyền vào modal
 * @property {number} [priority] - Độ ưu tiên hiển thị (dành cho startup queue)
 */

let modalLifecycleResolver = null;

/**
 * Đăng ký bộ giải quyết lifecycle closer toàn cục từ DialogStack
 * @param {(modalId: string) => (() => void) | null} resolver
 */
export function registerModalLifecycleResolver(resolver) {
  modalLifecycleResolver = resolver;
}

/**
 * Truy xuất callback onClose từ lifecycle registry hoặc modal props
 */
export function resolveModalLifecycleCallback(modalId, activeModals = []) {
  if (typeof modalLifecycleResolver === 'function') {
    const cb = modalLifecycleResolver(modalId);
    if (typeof cb === 'function') return cb;
  }
  const modal = activeModals.find((m) => m.id === modalId);
  return modal?.props?.onClose || null;
}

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
     * @returns {'opened' | 'reordered' | false}
     */
    open(id, props = {}) {
      if (!id) return false;
      const existingIdx = activeModals.findIndex((m) => m.id === id);
      if (existingIdx >= 0) {
        const existing = activeModals[existingIdx];
        activeModals.splice(existingIdx, 1);
        activeModals.push({
          id,
          props: { ...existing.props, ...props },
          priority: existing.priority,
        });
        notify();
        return 'reordered';
      } else {
        activeModals.push({ id, props });
        notify();
        return 'opened';
      }
    },

    /**
     * Đóng modal cụ thể theo ID.
     * @returns {'top' | true | false} 'top' nếu là modal trên cùng, true nếu đóng được, false nếu không tìm thấy
     */
    close(id) {
      if (!id) return false;
      const prevLen = activeModals.length;
      const isTop = activeModals.length > 0 && activeModals[activeModals.length - 1].id === id;
      activeModals = activeModals.filter((m) => m.id !== id);
      if (activeModals.length !== prevLen) {
        notify();
        return isTop ? 'top' : true;
      }
      return false;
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

  // Kết nối historyAdapter để lắng nghe sự kiện Back vật lý của trình duyệt
  useEffect(() => {
    historyAdapter.setModalHandler((modalId) => {
      const modals = stackRef.current.getActiveModals();
      if (modals.length === 0) return;

      const targetId = modalId || modals[modals.length - 1].id;
      const targetModal = modals.find((m) => m.id === targetId) || modals[modals.length - 1];

      const lifecycleCallback = resolveModalLifecycleCallback(targetModal.id, modals);
      if (typeof lifecycleCallback === 'function') {
        try {
          lifecycleCallback();
        } catch (e) {
          console.error('[useModal] Error in modal onClose during physical Back:', e);
        }
      }

      // Đảm bảo modal được đóng khỏi active stack nếu lifecycle callback chưa tự close
      stackRef.current.close(targetModal.id);
    });

    return () => {
      historyAdapter.setModalHandler(null);
    };
  }, []);

  const openModal = useCallback((id, props = {}) => {
    const res = stackRef.current.open(id, props);
    if (res === 'opened') {
      historyAdapter.pushModalSentinel(id);
    } else if (res === 'reordered') {
      historyAdapter.reorderModalSentinel(id);
    }
  }, []);

  const closeModal = useCallback((id) => {
    const res = stackRef.current.close(id);
    if (res === 'top') {
      historyAdapter.consumeModalSentinel(id);
    } else if (res === true) {
      historyAdapter.removeNonTopSentinel(id);
    }
  }, []);

  const closeTopModal = useCallback(() => {
    const modals = stackRef.current.getActiveModals();
    if (modals.length === 0) return false;
    const topModal = modals[modals.length - 1];
    const closed = stackRef.current.closeTop();
    if (closed) {
      historyAdapter.consumeModalSentinel(topModal.id);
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
