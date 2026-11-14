import { useSyncContext } from '../context/SyncContext.js';

/**
 * useSyncCoordinator
 * Exposes auth and sync state and actions from SyncContext.
 */
export function useSyncCoordinator() {
  return useSyncContext();
}

export default useSyncCoordinator;
