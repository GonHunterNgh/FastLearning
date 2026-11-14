import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import {
  getCurrentUser,
  clearAuthSession,
  logout as authLogout,
  syncUserData as authSyncUserData,
  fetchUserData as authFetchUserData,
  clearOfflineSyncQueue,
  getOfflineSyncQueue,
  processOfflineSyncQueue,
} from '../services/auth.js';

/**
 * Pure Coordinator Logic for Auth & Sync
 * Can run standalone in Node or inside React components.
 */
export function createSyncCoordinator(options = {}) {
  let user = options.initialUser !== undefined ? options.initialUser : getCurrentUser();
  let hydrated = options.initialHydrated !== undefined ? Boolean(options.initialHydrated) : false;
  let status = 'idle'; // 'idle' | 'syncing' | 'error' | 'offline'
  const onAuthExpired = options.onAuthExpired || null;
  const listeners = new Set();

  const notify = () => {
    listeners.forEach((fn) => {
      try {
        fn({
          currentUser: user,
          isHydrated: hydrated,
          syncStatus: status,
          pendingQueueCount: getPendingQueueCount(),
        });
      } catch (err) {
        console.error('Sync listener error:', err);
      }
    });
  };

  const getPendingQueueCount = () => {
    try {
      const q = getOfflineSyncQueue();
      if (!q) return 0;
      return Array.isArray(q.sets) ? q.sets.length : 1;
    } catch {
      return 0;
    }
  };

  return {
    getCurrentUser: () => user,
    setCurrentUser: (newUser) => {
      user = newUser;
      notify();
    },
    isHydrated: () => hydrated,
    setIsHydrated: (val) => {
      hydrated = Boolean(val);
      notify();
    },
    getSyncStatus: () => status,
    setSyncStatus: (newStatus) => {
      status = newStatus;
      notify();
    },
    getPendingQueueCount,

    /**
     * Đồng bộ dữ liệu người dùng có delta tombstone
     * BẤT BIẾN HydrationGate: Từ chối ghi khi chưa hydrate
     */
    async syncUserData(sets, folders, syncOptions = {}) {
      if (!hydrated) {
        console.warn('[HydrationGate] Ghi storage bị từ chối: Dữ liệu chưa hydrate hoàn tất.');
        return false;
      }

      if (!user) {
        return false;
      }

      status = 'syncing';
      notify();
      try {
        const res = await authSyncUserData(sets, folders, syncOptions);
        status = 'idle';
        notify();
        return res;
      } catch (err) {
        if (err?.status === 401) {
          status = 'error';
          if (typeof onAuthExpired === 'function') {
            onAuthExpired(err);
          }
        } else if (err?.isNetworkError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          status = 'offline';
        } else {
          status = 'error';
        }
        notify();
        throw err;
      }
    },

    /**
     * Tải lại dữ liệu người dùng từ máy chủ
     */
    async fetchUserData(token) {
      status = 'syncing';
      notify();
      try {
        const data = await authFetchUserData(token);
        status = 'idle';
        notify();
        return data;
      } catch (err) {
        if (err?.status === 401) {
          status = 'error';
          if (typeof onAuthExpired === 'function') {
            onAuthExpired(err);
          }
        } else if (err?.isNetworkError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          status = 'offline';
        } else {
          status = 'error';
        }
        notify();
        throw err;
      }
    },

    /**
     * Đăng xuất an toàn: dọn dẹp hàng đợi offline in-memory của user hiện tại
     */
    async logout(logoutOptions = { redirect: true }) {
      try {
        // Chaos Case 1: Dọn sạch hàng đợi offline in-memory của user cũ
        clearOfflineSyncQueue();
        if (logoutOptions?.redirect !== false) {
          await authLogout().catch((e) => console.error('Logout failed:', e));
        }
      } finally {
        clearAuthSession();
        user = null;
        status = 'idle';
        notify();
      }
    },

    processOfflineSyncQueue,

    subscribe(fn) {
      if (typeof fn === 'function') {
        listeners.add(fn);
        return () => listeners.delete(fn);
      }
      return () => {};
    },
  };
}

export const SyncContext = createContext(null);

export function useSyncContext() {
  const context = useContext(SyncContext);
  if (!context) {
    throw new Error('useSyncContext must be used within a SyncProvider');
  }
  return context;
}

export function SyncProvider({
  children,
  initialUser,
  initialHydrated = false,
  onAuthExpired,
  coordinator,
}) {
  const coordinatorRef = useRef(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = coordinator || createSyncCoordinator({
      initialUser,
      initialHydrated,
      onAuthExpired,
    });
  }
  const inst = coordinatorRef.current;

  const [state, setState] = useState(() => ({
    currentUser: inst.getCurrentUser(),
    isHydrated: inst.isHydrated(),
    syncStatus: inst.getSyncStatus(),
    pendingQueueCount: inst.getPendingQueueCount(),
  }));

  useEffect(() => {
    return inst.subscribe((next) => {
      setState(next);
    });
  }, [inst]);

  const value = {
    ...state,
    setCurrentUser: inst.setCurrentUser,
    setIsHydrated: inst.setIsHydrated,
    setSyncStatus: inst.setSyncStatus,
    syncUserData: inst.syncUserData,
    fetchUserData: inst.fetchUserData,
    logout: inst.logout,
    processOfflineSyncQueue: inst.processOfflineSyncQueue,
  };

  return React.createElement(SyncContext.Provider, { value }, children);
}

export default SyncContext;
