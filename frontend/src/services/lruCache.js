/**
 * Map có giới hạn dung lượng theo LRU: key nào cũ nhất (không được get/set)
 * thì bị loại trước khi chèn key mới.
 *
 * Dùng cho audioBlobCache (revoke object URL) và audioBufferCache (giải phóng RAM).
 */
export function createLruCache(maxSize, onEvict) {
  const map = new Map();

  const evict = (value, key) => {
    if (onEvict && value !== undefined) onEvict(value, key);
  };

  return {
    has(key) {
      return map.has(key);
    },
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) {
        const old = map.get(key);
        map.delete(key);
        if (old !== value) evict(old, key);
      } else if (map.size >= maxSize) {
        const oldestKey = map.keys().next().value;
        evict(map.get(oldestKey), oldestKey);
        map.delete(oldestKey);
      }
      map.set(key, value);
    },
    delete(key) {
      return map.delete(key);
    },
    clear() {
      if (onEvict) {
        for (const [key, value] of map.entries()) {
          evict(value, key);
        }
      }
      map.clear();
    },
    get size() {
      return map.size;
    },
  };
}
