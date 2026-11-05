/**
 * storageAdapter.js
 * 
 * Tầng chuyển đổi lưu trữ (Storage Adapter) cho QuizFast.
 * Cung cấp giao diện bất đồng bộ (Promise-based Async Interface) chuẩn bị cho IndexedDB (Phase 2),
 * đồng thời giữ cầu nối đồng bộ (Synchronous Bridge) tương thích ngược với localStorage.
 */

import {
  getSets,
  saveSets,
  scheduleSaveSets,
  getFolders,
  saveFolders,
  getActiveSetId,
  setActiveSetId,
  getAppSettings,
  saveAppSettings,
  updateCardSRS,
} from './storage.js';

let isInitialized = false;

/**
 * Khởi tạo Storage Adapter (Phase 1: LocalStorage backend)
 * @returns {Promise<{ isReady: boolean, source: string }>}
 */
export async function initStorageAdapter() {
  isInitialized = true;
  return { isReady: true, source: 'localStorage' };
}

/**
 * Lấy danh sách bộ từ bất đồng bộ
 * @returns {Promise<Array>}
 */
export async function getSetsAsync() {
  return getSets();
}

/**
 * Lưu danh sách bộ từ bất đồng bộ
 * @param {Array} sets
 * @returns {Promise<boolean>}
 */
export async function saveSetsAsync(sets) {
  return saveSets(sets);
}

/**
 * Lên lịch lưu bộ từ có debounce bất đồng bộ
 * @param {Array} sets
 * @param {number} [delayMs=500]
 * @returns {Promise<boolean>}
 */
export async function scheduleSaveSetsAsync(sets, delayMs = 500) {
  scheduleSaveSets(sets, delayMs);
  return true;
}

/**
 * Cập nhật SRS của thẻ bất đồng bộ
 * @param {Array} sets
 * @param {string} setId
 * @param {string} cardId
 * @param {Object} srsData
 * @returns {Promise<Array>}
 */
export async function updateCardSRSAsync(sets, setId, cardId, srsData) {
  return updateCardSRS(sets, setId, cardId, srsData);
}

/**
 * Lấy danh sách thư mục bất đồng bộ
 * @param {Array} [sets]
 * @returns {Promise<Array>}
 */
export async function getFoldersAsync(sets) {
  return getFolders();
}

/**
 * Lưu danh sách thư mục bất đồng bộ
 * @param {Array} folders
 * @returns {Promise<boolean>}
 */
export async function saveFoldersAsync(folders) {
  return saveFolders(folders);
}

/**
 * Lấy ID bộ từ đang học bất đồng bộ
 * @param {Array} [sets]
 * @returns {Promise<string>}
 */
export async function getActiveSetIdAsync(sets) {
  return getActiveSetId(sets);
}

/**
 * Lưu ID bộ từ đang học bất đồng bộ
 * @param {string} id
 * @returns {Promise<boolean>}
 */
export async function setActiveSetIdAsync(id) {
  return setActiveSetId(id);
}

/**
 * Lấy cấu hình ứng dụng bất đồng bộ
 * @returns {Promise<Object>}
 */
export async function getAppSettingsAsync() {
  return getAppSettings();
}

/**
 * Lưu cấu hình ứng dụng bất đồng bộ
 * @param {Object} settings
 * @returns {Promise<boolean>}
 */
export async function saveAppSettingsAsync(settings) {
  return saveAppSettings(settings);
}

// Cầu nối đồng bộ tương thích ngược (Synchronous Backwards-Compatible Helpers)
export const getSetsSync = getSets;
export const saveSetsSync = saveSets;
export const getFoldersSync = getFolders;
export const saveFoldersSync = saveFolders;
export { scheduleSaveSets, updateCardSRS };

const storageAdapter = {
  initStorageAdapter,
  getSetsAsync,
  saveSetsAsync,
  scheduleSaveSetsAsync,
  updateCardSRSAsync,
  getFoldersAsync,
  saveFoldersAsync,
  getActiveSetIdAsync,
  setActiveSetIdAsync,
  getAppSettingsAsync,
  saveAppSettingsAsync,
  getSetsSync,
  saveSetsSync,
  getFoldersSync,
  saveFoldersSync,
  scheduleSaveSets,
  updateCardSRS,
};

export default storageAdapter;
